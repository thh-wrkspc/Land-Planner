// People, services, amenities and siting. Reads a finished layout and the brief; changes nothing in it.
//
// Honesty rules (docs/rules.md, src/engine/ruleMeta.js): every number carries a class and a source. What this tool cannot know is UNKNOWN (value null), never zero and never a pass.
//   Input defaults (ASSUMPTION, all overridable on the brief):
//     personsPerDwelling  4.5   planning assumption; docs/rules.md
//     dwellingsPerPlot    1     one dwelling per plot. If the rules allow more than one dwelling on a plot the load rises: set it on the brief.
//     waterLpcd           135   scenario default, not a legal figure. Reference figure only (the
//                               MoHUA / CPHEEO-type figure for fully flushed supply; the NBC attribution could not be confirmed, docs/rules.md).
//   Derived: sewage = 80 % of water (CPHEEO sewerage manual para 3.2.4 as quoted in docs/rules.md).
//   STP land = max(150 m2, 1.5 m2 per KLD of sewage): vendor rule of thumb, NOT a standard (docs/rules.md). Same formula as the "Norm" sizing in brief.js.
//   Solid waste and power: docs/rules.md gives no per-person or per-dwelling figure, so the amount is UNKNOWN unless the brief supplies
//     wasteKgPerCapitaDay / powerKvaPerDwelling. The SWM Rules 2016 space duty (above 200 dwellings or 5,000 m2) is read from src/engine/rules.js.
//   Supply side (water source, grid capacity, DISCOM sanction) is UNKNOWN.
import { bbox, dist, inPoly, inPolys } from './geometry.js';
import { orientedDims } from './rulechecks.js';
import { roadGrid } from './walk.js';
import { INDIA_RULES } from './rules.js';

const R = (v, n = 1) => +(+v).toFixed(n);
const num = (v, d, lo, hi) => (Number.isFinite(+v) && v !== null && v !== '' && +v >= lo && +v <= hi ? +v : d);

export const SERVICE_DEFAULTS = Object.freeze({
  personsPerDwelling: 4.5, dwellingsPerPlot: 1, waterLpcd: 135, sewageFraction: 0.8, stpM2PerKld: 1.5, stpMinM2: 150,
  shopRouteM: 150, noisyGapM: 30, stpGapM: 30, queueVehicles: 3, queueVehicleM: 6, snapM: 15,
});
/** Amenity kinds treated as noisy for the 30 m check (ASSUMPTION: both the list and the distance). */
export const NOISY_KINDS = ['sports', 'community', 'clubhouse'];

/** MP Bhumi Vikas Rules 2012, Rule 49(1) Table 6 as read in docs/rules.md (the list is a duty, the land areas are indicative only). unit = population per facility. */
export const TABLE6 = [
  { id: 'primary-school', label: 'Primary school', perPop: 4000, kinds: [], land: (d) => (d <= 250 ? 0.6 : d <= 500 ? 0.5 : 0.4) + ' ha (by density)' },
  { id: 'high-school', label: 'High school', perPop: 16000, kinds: [], land: (d) => (d <= 250 ? 2.0 : 1.8) + ' ha (by density)' },
  { id: 'health-centre', label: 'Health centre', perPop: 16000, kinds: [], land: () => '1.0 ha' },
  { id: 'local-shopping', label: 'Local shopping centre', perPop: 16000, kinds: ['commercial'], land: () => '0.4 ha' },
  { id: 'post-office', label: 'Sub-post office', perPop: 10000, kinds: [], land: () => '100 m2' },
  { id: 'community-hall', label: 'Community hall and library', perPop: 15000, kinds: ['community', 'clubhouse'], land: () => '0.3 ha' },
  { id: 'religious', label: 'Religious building', perPop: 15000, kinds: ['temple'], land: () => '0.8 ha; not on a road intersection, 60 m from junctions' },
  { id: 'convenience-shop', label: 'Convenience shop', perPop: 100, kinds: ['commercial'], land: () => '0.05-0.1 ha', suspect: true },
];
const T6_SRC = 'MP BVR 2012 Rule 49(1) Table 6 and Note (docs/rules.md)';

/* ---------- geometry ---------- */
const segDist = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)); return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]); };
/** Shortest distance between two simple rings (0 when they touch, overlap or one holds the other). */
export function ringGap(A, B) {
  for (const p of A) if (inPoly(p, { outer: B })) return 0;
  for (const p of B) if (inPoly(p, { outer: A })) return 0;
  let m = Infinity;
  for (const p of A) for (let i = 0; i < B.length; i++) m = Math.min(m, segDist(p, B[i], B[(i + 1) % B.length]));
  for (const p of B) for (let i = 0; i < A.length; i++) m = Math.min(m, segDist(p, A[i], A[(i + 1) % A.length]));
  return m;
}
const bgap = (a, b) => Math.max(0, Math.max(a[0] - b[2], b[0] - a[2]), Math.max(a[1] - b[3], b[1] - a[3])); // lower bound of the gap from the two bounding boxes (Chebyshev)
/** Distances from one polygon to many: only rings whose bounding box is within `cap` metres are measured exactly. Returns [{id, gap}] with gap <= cap. */
function nearWithin(ring, items, cap) {
  const bb = bbox(ring), out = [];
  for (const it of items) { if (bgap(bb, it.b) > cap) continue; const g = ringGap(ring, it.ring); if (g <= cap) out.push({ id: it.id, gap: g }); }
  return out;
}
const withBox = (id, ring) => ({ id, ring, b: bbox(ring) });

/* ---------- route on the road surface (gate -> shop) ---------- */
class Heap { constructor() { this.k = []; this.v = []; } get size() { return this.k.length; }
  push(k, v) { const K = this.k, V = this.v; let i = K.length; K.push(k); V.push(v); while (i > 0) { const p = (i - 1) >> 1; if (K[p] <= k) break; K[i] = K[p]; V[i] = V[p]; i = p; } K[i] = k; V[i] = v; }
  pop() { const K = this.k, V = this.v, top = V[0], lk = K.pop(), lv = V.pop(), n = K.length; this.topK = null; if (n) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && K[c + 1] < K[c]) c++; if (K[c] >= lk) break; K[i] = K[c]; V[i] = V[c]; i = c; } K[i] = lk; V[i] = lv; } return top; } }
const STEPS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];

/** Metres along the road surface from `from` (a point near a road) to the edge of each polygon in `targets` ({id, ring}). 8-direction grid on the road raster (within a few % of the true route). */
export function routeFrom(L, from, targets, snap = SERVICE_DEFAULTS.snapM) {
  if (!L.roads?.length || !targets.length) return null;
  const g = roadGrid(L.roads, 3);
  if (!g) return null;
  const { road, W, H, cs } = g, N = W * H, d = new Float64Array(N).fill(Infinity), heap = new Heap();
  const xy = (c) => [g.x0 + ((c % W) + 0.5) * cs, g.y0 + (Math.floor(c / W) + 0.5) * cs];
  const ci = Math.round((from[0] - g.x0) / cs - 0.5), cj = Math.round((from[1] - g.y0) / cs - 0.5), k = Math.ceil(snap / cs);
  for (let j = cj - k; j <= cj + k; j++) for (let i = ci - k; i <= ci + k; i++) { if (i < 0 || j < 0 || i >= W || j >= H) continue; const c = j * W + i; if (!road[c]) continue; const e = dist(xy(c), from); if (e <= snap && e < d[c]) { d[c] = e; heap.push(e, c); } }
  if (!heap.size) return null;
  while (heap.size) {
    const c = heap.pop(), dc = d[c]; // lazy deletion: stale heap entries are re-checked below
    const ci2 = c % W, cj2 = (c - ci2) / W;
    for (const [di, dj, w] of STEPS) { const ni = ci2 + di, nj = cj2 + dj; if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue; const n = nj * W + ni; if (!road[n]) continue; if (di && dj && (!road[cj2 * W + ni] || !road[nj * W + ci2])) continue; const nd = dc + w * cs; if (nd < d[n]) { d[n] = nd; heap.push(nd, n); } }
  }
  return targets.map((t) => {
    const [x0, y0, x1, y1] = t.b || bbox(t.ring); let best = Infinity;
    const i0 = Math.max(0, Math.floor((x0 - snap - g.x0) / cs)), i1 = Math.min(W - 1, Math.ceil((x1 + snap - g.x0) / cs)), j0 = Math.max(0, Math.floor((y0 - snap - g.y0) / cs)), j1 = Math.min(H - 1, Math.ceil((y1 + snap - g.y0) / cs));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const c = j * W + i; if (d[c] === Infinity) continue; const p = xy(c); let e = inPoly(p, { outer: t.ring }) ? 0 : Infinity; if (e) { for (let q = 0; q < t.ring.length; q++) e = Math.min(e, segDist(p, t.ring[q], t.ring[(q + 1) % t.ring.length])); } if (e <= snap && d[c] + e < best) best = d[c] + e; }
    return { id: t.id, route: best === Infinity ? null : R(best, 0) };
  });
}

/* ---------- the three parts ---------- */
const item = (value, unit, cls, source, extra = {}) => ({ value, unit, class: cls, source, ...extra });

function demand(L, brief, profile) {
  const bi = brief || {}, mp = profile === 'MP';
  const ppd = num(bi.personsPerDwelling, SERVICE_DEFAULTS.personsPerDwelling, 0.5, 30), dpp = num(bi.dwellingsPerPlot, SERVICE_DEFAULTS.dwellingsPerPlot, 1, 20), lpcd = num(bi.waterLpcd, SERVICE_DEFAULTS.waterLpcd, 20, 600);
  const supplied = (k) => bi[k] !== undefined && bi[k] !== null && bi[k] !== '';
  const plots = L.plots.length, dwellings = plots * dpp, pop = dwellings * ppd;
  const water = pop * lpcd / 1000, sewage = water * SERVICE_DEFAULTS.sewageFraction;
  const stpNeeded = Math.max(SERVICE_DEFAULTS.stpMinM2, sewage * SERVICE_DEFAULTS.stpM2PerKld);
  const stps = L.amenities.filter((a) => a.kind === 'utility'), stpProvided = stps.reduce((s, a) => s + a.area, 0);
  const subs = L.amenities.filter((a) => a.kind === 'substation');
  const wasteKg = num(bi.wasteKgPerCapitaDay, null, 0.01, 5), kva = num(bi.powerKvaPerDwelling, null, 0.1, 50);
  const SW = INDIA_RULES['swm.wasteSpace'].value;
  const site = L.site.area;
  return {
    inputs: {
      personsPerDwelling: item(ppd, 'persons per dwelling', 'ASSUMPTION', ppd === SERVICE_DEFAULTS.personsPerDwelling ? 'default 4.5: planning assumption; docs/rules.md' : 'set on the brief (the default 4.5 comes from a planning assumption)'),
      dwellingsPerPlot: item(dpp, 'dwellings per plot', 'ASSUMPTION', 'default 1 (one dwelling per plot). If the rules permit more than one dwelling per plot the load rises: set dwellingsPerPlot on the brief'),
      waterLpcd: item(lpcd, 'litres per person per day', 'ASSUMPTION', 'scenario default 135 L/person/day, not a legal figure; reference only (STANDARD-reference, not MP law)', { basis: 'STANDARD-reference' }),
      sewageFraction: item(SERVICE_DEFAULTS.sewageFraction, 'share of water reaching the sewer', 'ASSUMPTION', 'CPHEEO sewerage manual para 3.2.4 (about 80 %), as quoted in docs/rules.md'),
    },
    dwellings: item(dwellings, 'dwellings', 'DERIVED', `plots (${plots}) x dwellings per plot (${dpp}, ASSUMPTION: one dwelling per plot unless set on the brief)`),
    population: item(R(pop, 0), 'persons', 'ASSUMPTION', `dwellings x ${ppd} persons per dwelling x occupancy 1 (ASSUMPTION)`, { from: 'DERIVED from ASSUMPTION inputs' }),
    water: item(R(water, 1), 'KLD', 'ASSUMPTION', `population x ${lpcd} L/person/day / 1000; domestic only, no fire, irrigation, club, shops or losses (add them separately)`, { from: 'DERIVED from ASSUMPTION inputs' }),
    sewage: item(R(sewage, 1), 'KLD', 'DERIVED', `water x ${SERVICE_DEFAULTS.sewageFraction}; peak flow and infiltration are a separate design`),
    stp: { neededM2: item(R(stpNeeded, 0), 'm2', 'ASSUMPTION', `max(${SERVICE_DEFAULTS.stpMinM2} m2, ${SERVICE_DEFAULTS.stpM2PerKld} m2 per KLD of sewage): vendor rule of thumb, not a standard (docs/rules.md)`),
      providedM2: item(R(stpProvided, 0), 'm2', 'DERIVED', `utility / STP amenities in the layout (${stps.length})`), sites: stps.map((a) => a.id), enough: stps.length ? stpProvided + 0.5 >= stpNeeded : false, shortfallM2: R(Math.max(0, stpNeeded - stpProvided), 0) },
    substation: { sites: subs.length, items: subs.map((a) => { const d = orientedDims(a.polygon.outer); return { id: a.id, area: R(a.area, 0), side: R(Math.min(d.boxWid, d.len), 1), meets12x12: a.area >= 144 - 0.5 && Math.min(d.boxWid, d.len) >= 12 - 0.3 }; }),
      neededCount: item(null, 'sites', 'UNKNOWN', 'how many transformer sites the connected load needs is the DISCOM load study; no MP kVA-per-plot figure was found (docs/rules.md)'),
      sizeRule: item('12 m x 12 m', '', profile === 'MP' ? 'LAW' : 'STANDARD', 'MP BVR 2012 Rule 49(1) Table 6 "electric sub-station 12 m x 12 m" (indicative land area)') },
    waste: { quantity: wasteKg === null ? item(null, 'kg per day', 'UNKNOWN', 'no per-capita waste figure in docs/rules.md; supply wasteKgPerCapitaDay on the brief to get an estimate') : item(R(pop * wasteKg, 0), 'kg per day', 'ASSUMPTION', `population x ${wasteKg} kg/person/day (brief input)`),
      spaceDuty: item(dwellings > SW.dwellings || site > SW.area, '', 'STANDARD', 'SWM Rules 2016 (src/engine/rules.js): layouts above 200 dwellings or 5,000 m2 reserve separate space for waste; central law, shown as reference') },
    power: { demand: kva === null ? item(null, 'kVA', 'UNKNOWN', 'no kVA-per-dwelling figure in docs/rules.md; the DISCOM load study decides. Supply powerKvaPerDwelling on the brief to get an estimate') : item(R(dwellings * kva, 0), 'kVA', 'ASSUMPTION', `dwellings x ${kva} kVA per dwelling (brief input), no diversity factor applied`),
      gridCapacity: item(null, '', 'UNKNOWN', 'supply side (grid capacity, sanctioned load, DISCOM approval) is not known to this tool') },
    waterSupply: item(null, '', 'UNKNOWN', 'water source and availability (see the "not assessed" list): borewell yield or municipal supply letter needed'),
  };
}

function table6(L, pop, siteArea, profile) {
  const density = pop / Math.max(siteArea / 10000, 1e-6);
  return TABLE6.map((t) => {
    const need = pop / t.perPop, have = L.amenities.filter((a) => t.kinds.includes(a.kind)), prov = have.length;
    const state = t.suspect ? 'not evaluated (the figure as extracted looks implausible)' : need < 1 ? `not triggered at this population (${R(need, 2)} of one)` : prov >= Math.floor(need) && prov > 0 ? 'provided in the layout' : 'not in the layout';
    return { id: t.id, label: t.label, perPopulation: t.perPop, needed: R(need, 2), provided: prov, providedIds: have.map((a) => a.id), indicativeLand: t.land(density), state,
      short: !t.suspect && need >= 1 && prov < Math.floor(need), class: profile === 'MP' ? 'LAW' : 'STANDARD', source: T6_SRC, note: t.suspect ? 'docs/rules.md records "1 per 100 population"; 20 sites of 0.05-0.1 ha would be 1-2 ha, so it is probably a transcription issue. Not used.' : 'Whether a fractional need triggers a site is the Authority\'s call (UNKNOWN); land areas are indicative.' };
  });
}

function siting(L, profile, brief) {
  const D = SERVICE_DEFAULTS, plots = L.plots.map((p) => withBox(p.id, p.outer)), roadsU = L.roads.map((r) => r.polygon);
  const gates = L.site.gates?.length ? L.site.gates : [{ xy: L.site.entry?.xy || [0, 0], normal: L.site.entry?.normal || [0, 1], width: L.site.entry?.width || 12, primary: true, linked: true }];
  const prim = gates.find((g) => g.primary) || gates[0];
  const out = {};
  // 1. shops within 150 m (route) of the entrance gate
  const shops = L.amenities.filter((a) => a.kind === 'commercial').map((a) => withBox(a.id, a.polygon.outer));
  if (!shops.length) out.shop = { status: 'na', value: 'no commercial site in the layout', limit: D.shopRouteM, shops: [] };
  else {
    const r = routeFrom(L, prim.xy, shops) || [];
    const best = r.filter((x) => x.route != null).sort((a, b) => a.route - b.route)[0];
    out.shop = { status: !best ? 'unknown' : best.route <= D.shopRouteM ? 'pass' : 'warn', limit: D.shopRouteM, nearestM: best ? best.route : null, over: best ? Math.max(0, best.route - D.shopRouteM) : null, shops: r, value: best ? `nearest shop ${best.route} m by road from the primary gate` : 'no road route from the gate to any shop' };
  }
  // 2. noisy uses at least 30 m from plots
  const noisy = L.amenities.filter((a) => NOISY_KINDS.includes(a.kind)).map((a) => {
    const near = nearWithin(a.polygon.outer, plots, D.noisyGapM), min = near.length ? Math.min(...near.map((x) => x.gap)) : null;
    return { id: a.id, kind: a.kind, name: a.name, plotsWithin: near.length, nearestGapM: min == null ? `>${D.noisyGapM}` : R(min, 1), plotIds: near.sort((x, y) => x.gap - y.gap).slice(0, 5).map((x) => x.id) };
  });
  const noisyBad = noisy.filter((n) => n.plotsWithin > 0);
  out.noisy = { status: !noisy.length ? 'na' : noisyBad.length ? 'warn' : 'pass', limit: D.noisyGapM, kinds: NOISY_KINDS, items: noisy, plotsAffected: noisyBad.reduce((s, n) => s + n.plotsWithin, 0), value: !noisy.length ? 'no noisy amenity in the layout' : noisyBad.length ? `${noisyBad.length} of ${noisy.length} noisy amenities have plots within ${D.noisyGapM} m (${noisyBad.reduce((s, n) => s + n.plotsWithin, 0)} plot-amenity pairs)` : `all ${noisy.length} noisy amenities are ${D.noisyGapM} m or more from every plot` };
  // 3. STP at least 30 m from plots and other amenities
  const others = L.amenities.filter((a) => a.kind !== 'utility' && a.kind !== 'substation').map((a) => withBox(a.id, a.polygon.outer));
  const stp = L.amenities.filter((a) => a.kind === 'utility').map((a) => {
    const np = nearWithin(a.polygon.outer, plots, D.stpGapM), na = nearWithin(a.polygon.outer, others, D.stpGapM);
    return { id: a.id, plotsWithin: np.length, amenitiesWithin: na.length, nearestPlotM: np.length ? R(Math.min(...np.map((x) => x.gap)), 1) : `>${D.stpGapM}`, nearestAmenityM: na.length ? R(Math.min(...na.map((x) => x.gap)), 1) : `>${D.stpGapM}`, amenityIds: na.sort((x, y) => x.gap - y.gap).slice(0, 4).map((x) => x.id), plotIds: np.sort((x, y) => x.gap - y.gap).slice(0, 5).map((x) => x.id) };
  });
  const stpBad = stp.filter((s) => s.plotsWithin || s.amenitiesWithin);
  out.stp = { status: !stp.length ? 'na' : stpBad.length ? 'warn' : 'pass', limit: D.stpGapM, items: stp, value: !stp.length ? 'no STP / utility site in the layout' : stpBad.length ? stpBad.map((s) => `${s.id}: ${s.plotsWithin} plots within ${D.stpGapM} m (nearest ${s.nearestPlotM} m), ${s.amenitiesWithin} amenities (nearest ${s.nearestAmenityM} m)`).join('; ') : `${stp.length} STP site${stp.length > 1 ? 's' : ''} clear of every plot and amenity by ${D.stpGapM} m or more` };
  // 4. queue length inside each gate: clear straight run of the gate road before the first side road or the end of the road (ASSUMPTION: a queue of 3 vehicles of 6 m)
  const veh = num(brief?.gateQueueVehicles, D.queueVehicles, 1, 20), need = veh * D.queueVehicleM;
  const q = gates.map((g, gi) => {
    const n = g.normal || [0, 1], w = g.width || 9, side = w / 2 + 2.5; let run = 0;
    for (let s = 1; s <= 80; s += 1) {
      const c = [g.xy[0] + n[0] * s, g.xy[1] + n[1] * s];
      if (!inPolys(c, roadsU)) break;
      const l = [c[0] - n[1] * side, c[1] + n[0] * side], r = [c[0] + n[1] * side, c[1] - n[0] * side];
      if (inPolys(l, roadsU) || inPolys(r, roadsU)) break;
      run = s;
    }
    return { gate: gi + 1, primary: !!g.primary, runM: run, neededM: need, ok: run >= need };
  });
  const qp = q.find((x) => x.primary) || q[0];
  out.queue = { status: qp && qp.ok ? 'pass' : 'warn', vehicles: veh, vehicleM: D.queueVehicleM, neededM: need, gates: q, value: q.map((x) => `gate ${x.gate}${x.primary ? ' (primary)' : ''}: ${x.runM} m clear run`).join('; ') + ` against ${need} m (${veh} vehicles x ${D.queueVehicleM} m, ASSUMPTION)` };
  return out;
}

/**
 * Services summary of one layout. Pure: does not modify L.
 * Returns { profile, ...demand, table6, siting, summary } where summary is the flat set of numbers a UI shows.
 */
export function computeServices(L, brief, profile = 'MP') {
  const d = demand(L, brief, profile), t6 = table6(L, d.population.value, L.site.area, profile), s = siting(L, profile, brief);
  const summary = {
    plots: L.plots.length, dwellings: d.dwellings.value, population: d.population.value, personsPerDwelling: d.inputs.personsPerDwelling.value,
    waterKld: d.water.value, sewageKld: d.sewage.value, stpNeededM2: d.stp.neededM2.value, stpProvidedM2: d.stp.providedM2.value, stpEnough: d.stp.enough,
    substations: d.substation.sites, wasteKgPerDay: d.waste.quantity.value, powerKva: d.power.demand.value,
    density: R(d.population.value / Math.max(L.site.area / 10000, 1e-6), 0),
    sitingFails: ['shop', 'noisy', 'stp', 'queue'].filter((k) => s[k].status === 'warn' || s[k].status === 'fail'),
    unknown: ['water supply source', 'power grid capacity', 'transformer sites needed'].concat(d.waste.quantity.value === null ? ['solid waste quantity'] : [], d.power.demand.value === null ? ['power demand'] : []),
  };
  return { profile, ...d, table6: t6, siting: s, summary };
}
