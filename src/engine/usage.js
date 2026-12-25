// Usage heatmap, engine core: how many people pass each stretch of road in each hour (day, week, month, year), how full each facility is, what the gates and car parks
// carry, which stretches are busy or quiet, and how stable that answer is when the assumed rates are wrong.
// Pure and deterministic: no random numbers, no Date, no AI. The same layout and the same inputs always give the same answer (plan: docs/usage.md, worked example and
// every formula: docs/usage.md). The layout is never changed.
//
// Every default rate comes from usageProfiles.js and is class ASSUMPTION; the geometry (routes, stretches, lengths) is DERIVED from the layout. The result is a MODEL ESTIMATE,
// not a traffic count: the ORDER of busy and quiet stretches follows the geometry, the absolute persons per hour follows the assumed rates.
//
// Linear structure (plan section 5 step 8): the SPATIAL part (who walks which stretch to which facility, per unit rate) is computed once; hours, months and the sensitivity
// runs only re-weight it, so they cost a few thousand multiplications.
import { roadGrid, dijkstra, routeCells, gateSources, polySources, attach, cellXY, frontPoint } from './walk.js';
import { inter } from './geometry.js';
import { ACTIVITIES, ARCHETYPES, GATE_TRIPS, SEASONS, THRESHOLDS, HOURS, DAY_TYPES, CLASS, archetypeOfKind, listAssumptions } from './usageProfiles.js';

export const USAGE_DEFAULTS = Object.freeze({ persons: 4.5, snap: 15, stretchM: 20, cell: 0, minGardenM2: 100, gravityPower: 0.5, personsPerVehicle: 1.3, occupantsPerVehicle: 2.5, sensitivity: true });
export const USAGE_LABEL = 'Model estimate, not a traffic count';
export const MONTH_DAYS = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const ZONE_ACTIONS = {
  High: 'Stronger base and footpath, lighting, seating; keep it free of parked cars; the right place for a bus stop, crossing or median gap.',
  Normal: null,
  Low: 'A plain minimum-width road is enough; little parking; a good place for planting or play streets.',
};

const val = x => (x && typeof x === 'object' && 'v' in x ? x.v : x);
const lo = x => (x && typeof x === 'object' && 'lo' in x ? x.lo : val(x));
const hi = x => (x && typeof x === 'object' && 'hi' in x ? x.hi : val(x));
const sum = (a, f = x => x) => a.reduce((t, x) => t + f(x), 0);
const R = (x, n = 2) => +x.toFixed(n);
const shifted = (sh, k) => (k ? Array.from(sh, (_, h) => sh[(h - k + HOURS * 4) % HOURS]) : sh);

/** Splits every road polygon into stretches of about `stretchM` metres along its longest edge. Returns { sOf: Int32Array cell -> stretch (-1 off road), stretches: [{ id, roadId, road, k, len, xy }] }. */
function buildStretches(g, roads, stretchM) {
  const N = g.W * g.H, sOf = new Int32Array(N).fill(-1), stretches = [], axis = [];
  roads.forEach((r, ri) => {
    const ring = r.polygon.outer; let best = 0, u = [1, 0];
    for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > best) { best = l; u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; } }
    const p = ring.map(q => q[0] * u[0] + q[1] * u[1]), lo_ = Math.min(...p), hi_ = Math.max(...p), ext = Math.max(hi_ - lo_, 1e-6), n = Math.max(1, Math.round(ext / stretchM));
    axis[ri] = { u, lo: lo_, ext, n, first: stretches.length };
    // the drawable piece of each stretch: the road polygon cut by a band across the road at its place along the long edge (the screen colours these)
    const nv = [-u[1], u[0]], q = ring.map(c => c[0] * nv[0] + c[1] * nv[1]), v0 = Math.min(...q) - 1, v1 = Math.max(...q) + 1, step = ext / n;
    for (let k = 0; k < n; k++) {
      const a0 = lo_ + k * step - (k === 0 ? 1 : 0), a1 = lo_ + (k + 1) * step + (k === n - 1 ? 1 : 0), pt = (a, b) => [a * u[0] + b * nv[0], a * u[1] + b * nv[1]];
      const polys = inter([r.polygon], [{ outer: [pt(a0, v0), pt(a1, v0), pt(a1, v1), pt(a0, v1)], holes: [] }]).map(p => ({ outer: p.outer.map(c => [R(c[0]), R(c[1])]), holes: (p.holes || []).map(h => h.map(c => [R(c[0]), R(c[1])])) }));
      stretches.push({ id: `${r.id ?? ri}:${k}`, roadId: ri, road: r.id ?? ri, k, len: ext / n, cx: 0, cy: 0, cells: 0, polygons: polys });
    }
  });
  for (let c = 0; c < N; c++) {
    const ri = g.roadId[c]; if (ri < 0 || !g.road[c]) continue;
    const a = axis[ri], xy = cellXY(g, c), pr = xy[0] * a.u[0] + xy[1] * a.u[1], k = Math.min(a.n - 1, Math.max(0, Math.floor((pr - a.lo) / (a.ext / a.n)))), s = a.first + k;
    sOf[c] = s; const st = stretches[s]; st.cx += xy[0]; st.cy += xy[1]; st.cells++;
  }
  stretches.forEach(s => { s.xy = s.cells ? [R(s.cx / s.cells, 1), R(s.cy / s.cells, 1)] : null; delete s.cx; delete s.cy; });
  return { sOf, stretches };
}

/** Facilities of the layout, each with the activity it serves, its polygon and its places (people at once). An amenity may list its own `facilities` ([{ activity, units }]); otherwise its kind decides. */
function listFacilities(L, acts, o) {
  const out = [], notModelled = [];
  const add = (a, activity, units, areaM2, poly, label) => {
    const act = acts[activity]; if (!act) return;
    const cap = act.capacity; let places = 0;
    if (cap && cap.perUnit) places = cap.perUnit * (units ?? cap.units ?? 1); else if (cap && cap.areaPerUser) places = areaM2 / cap.areaPerUser;
    out.push({ id: a.id + (label ? ':' + activity : ''), amenityId: a.id, name: a.name || a.id, activity, poly, areaM2, places: R(places, 1), stayH: val(act.stayH) ?? 1 });
  };
  for (const a of L.amenities || []) {
    if (a.kind === 'plaza' || a.entrance) continue; // the entrance court and visitor parking are not a destination for walks
    if (Array.isArray(a.facilities) && a.facilities.length) { a.facilities.forEach(f => add(a, f.activity, f.units, a.area, a.polygon, true)); continue; }
    const arch = archetypeOfKind(a.kind), key = arch && ARCHETYPES[arch].activity;
    if (!key) { if (!arch) notModelled.push(a.id); continue; } // a service kind (A8) has no visitors: neither a destination nor "not modelled"
    add(a, key, undefined, a.area, a.polygon, false);
  }
  for (const gr of L.greens || []) { // accessible planted greens of garden size count as gardens, as in the walking score
    if (gr.accessible === false || ['buffer', 'leftover', 'strip'].includes(gr.kind) || gr.merged || gr.area < o.minGardenM2) continue;
    add({ id: gr.id, name: gr.name || gr.id }, 'garden', undefined, gr.area, gr.polygon, false);
  }
  return { facilities: out, notModelled };
}

/**
 * computeUsage(L, opts) -> { ok, label, stretches[], roads[], hours{weekday,weekend,meanDay,meanWeek,meanYear}, months[], amenities[], gates[], parking[], zones[], sensitivity, missing[],
 *                            unserved{}, notModelled[], assumptions[], unknowns[] }
 * opts: { persons (per dwelling), activities, gateTrips, thresholds, snap (m: a facility is entered from a road within this distance of its edge), stretchM, cell, sensitivity (default true) }.
 * Flow of a stretch = persons per hour that pass it (a trip is counted once per stretch it crosses; a visit counts twice, there and back, unless the activity says passes: 1).
 */
export function computeUsage(L, opts = {}) {
  const o = { ...USAGE_DEFAULTS, ...opts }, acts = opts.activities || ACTIVITIES, gt = opts.gateTrips || GATE_TRIPS, th = { ...THRESHOLDS, ...(opts.thresholds || {}) }, seasons = opts.seasons || SEASONS;
  const res = { ok: false, label: USAGE_LABEL, stretches: [], roads: [], hours: {}, months: [], amenities: [], gates: [], parking: [], zones: [], sensitivity: null, notModelled: [], missing: [], unserved: {}, assumptions: [], unknowns: [] }, unserved = res.unserved;
  const g = L.roads && L.roads.length ? roadGrid(L.roads, o.cell) : null;
  if (!g || !L.plots || !L.plots.length) return res;
  const { sOf, stretches } = buildStretches(g, L.roads, o.stretchM), S = stretches.length, lens = stretches.map(s => s.len), totalLen = sum(lens);
  const origins = L.plots.map(p => ({ id: p.id, fp: frontPoint(p), people: o.persons * (p.dwellings || 1), dwellings: p.dwellings || 1 }));
  const routeStretches = (field, cell) => { const set = new Set(); for (const c of routeCells(g, field, cell)) { const s = sOf[c]; if (s >= 0) set.add(s); } return [...set]; };
  const dayRate = (a, dt) => dt === 'weekday' ? val(a.weekdayShare) / 5 : (1 - val(a.weekdayShare)) / 2; // share of the week's visits that fall on one such day

  // ---- SPATIAL BASE (once): base[dt][activity][stretch] = persons per day crossing the stretch, no season, no hourly shape ----
  const base = { weekday: {}, weekend: {} }, arrivalsBase = {};
  const { facilities, notModelled } = listFacilities(L, acts, o); res.notModelled = notModelled;
  const byAct = {}; facilities.forEach(f => (byAct[f.activity] ||= []).push(f));
  for (const [key, list] of Object.entries(byAct)) {
    const a = acts[key], fields = list.map(f => { const src = polySources(g, f.poly, 0, o.snap); return src.length ? dijkstra(g, src, { pred: true }) : null; });
    for (const dt of DAY_TYPES) base[dt][key] = new Float64Array(S);
    const passes = a.passes ?? 2, decay = a.decayM, totalPeople = sum(origins, x => x.people);
    // visits of one origin per week: share of residents x visits each; an event hall has no per-person rate: its resident guests per week (events a year x guests x the share who live here) are spread over the homes by people
    const weekly = og => a.eventsPerYear ? val(a.eventsPerYear) / 52.18 * val(a.guestsPerEvent) * (1 - (a.outsideShare ?? 0.7)) * og.people / totalPeople : og.people * val(a.users) * val(a.visitsPerWeek), users = a.eventsPerYear ? 1 : val(a.users);
    list.forEach(f => { arrivalsBase[f.id] = { weekday: 0, weekend: 0 }; });
    for (const og of origins) {
      const dj = fields.map(f => { if (!f) return null; const at = attach(g, f, og.fp); return at.route === Infinity ? null : at; });
      const ws = dj.map((at, j) => at ? Math.pow(Math.max(list[j].areaM2, 1), o.gravityPower) * (decay ? Math.exp(-at.route / decay) : 1) : 0), wsum = sum(ws);
      if (!(wsum > 0)) { if (users > 0) unserved[key] = (unserved[key] || 0) + 1; continue; } // no facility of this kind within reach of this plot: counted, never silently dropped
      dj.forEach((at, j) => {
        if (!at || !ws[j]) return; const share = ws[j] / wsum, st = routeStretches(fields[j], at.cell);
        for (const dt of DAY_TYPES) {
          const visits = weekly(og) * dayRate(a, dt) * share; // visits of this origin to this facility on one such day
          arrivalsBase[list[j].id][dt] += visits;
          for (const s of st) base[dt][key][s] += visits * passes;
        }
      });
    }
  }
  res.missing = Object.keys(acts).filter(k => !byAct[k] && val(acts[k].users) > 0 && acts[k].archetype !== 'A9'); // activities people would do but the layout has no facility for

  // trips that leave by a gate and come back (work, school, city) and outside visitors: one route per origin to the nearest gate
  const gates = (L.site && L.site.gates) || [], gsrc = gateSources(g, gates, o.snap), gfield = gsrc.length ? dijkstra(g, gsrc, { pred: true }) : null;
  const gateBase = { weekday: new Float64Array(S), weekend: new Float64Array(S) }, gateTrips = { weekday: {}, weekend: {} }, visitorVeh = { weekday: {}, weekend: {} };
  const vis = acts.visitors, visRate = vis ? val(vis.vehicleVisitsPerDwellingDay) : 0;
  if (gfield) for (const og of origins) {
    const at = attach(g, gfield, og.fp); if (at.route === Infinity) { unserved.gate = (unserved.gate || 0) + 1; continue; }
    const st = routeStretches(gfield, at.cell);
    for (const dt of DAY_TYPES) {
      const trips = og.people * (dt === 'weekday' ? val(gt.share) : val(gt.weekendPerPerson));
      for (const s of st) gateBase[dt][s] += trips;
      gateTrips[dt][at.lab] = (gateTrips[dt][at.lab] || 0) + trips;
      if (vis) { const perDay = visRate * 7 * (dt === 'weekday' ? val(vis.weekdayShare) / 5 : (1 - val(vis.weekdayShare)) / 2) * og.dwellings; visitorVeh[dt][at.lab] = (visitorVeh[dt][at.lab] || 0) + perDay; }
    }
  }
  const gshape = { weekday: { leave: gt.leave, back: gt.back }, weekend: { leave: gt.weekend, back: gt.weekend } };

  // ---- ASSEMBLY: hourly flow of every stretch for one scenario { rate: {activity: x}, gate: x, shift: hours, month: 1..12 | null } ----
  const k_ = (a, m) => (m && seasons[a.season] ? seasons[a.season][m - 1] : 1);
  const assemble = (sc = {}) => {
    const flow = {};
    for (const dt of DAY_TYPES) {
      flow[dt] = stretches.map(() => new Float64Array(HOURS));
      for (const [key, arr] of Object.entries(base[dt])) {
        const mult = (sc.rate?.[key] ?? 1) * k_(acts[key], sc.month), sh = shifted(acts[key].hourly[dt], sc.shift || 0);
        for (let s = 0; s < S; s++) { const v = arr[s] * mult; if (v) for (let h = 0; h < HOURS; h++) flow[dt][s][h] += v * sh[h]; }
      }
      const gm = sc.gate ?? 1, shL = shifted(gshape[dt].leave, sc.shift || 0), shB = shifted(gshape[dt].back, sc.shift || 0);
      for (let s = 0; s < S; s++) { const t = gateBase[dt][s] * gm; if (t) for (let h = 0; h < HOURS; h++) flow[dt][s][h] += t * (shL[h] + shB[h]); }
    }
    return flow;
  };
  const wmean = f => { let t = 0; for (let i = 0; i < S; i++) t += f(i) * lens[i]; return t / totalLen; };
  const idx = (x, m) => (m > 0 ? x / m : 0);
  const dayTot = (flow, dt, i) => flow[dt][i].reduce((t, x) => t + x, 0);

  // ---- ANALYSIS of one assembled scenario: hourly means, busy hours, peak index, week index, zone class ----
  const analyse = flow => {
    const hrs = {}, active = {};
    for (const dt of DAY_TYPES) hrs[dt] = Array.from({ length: HOURS }, (_, h) => ({ h, mean: wmean(i => flow[dt][i][h]), max: Math.max(...flow[dt].map(f => f[h])) }));
    // a quiet hour (colony mean flow under THRESHOLDS.activeShare of that day's busiest hour) is left out of the peak index: two players at 06:00 would make every stretch they use look "hot"
    for (const dt of DAY_TYPES) { const top = Math.max(...hrs[dt].map(x => x.mean)); active[dt] = hrs[dt].map(x => top > 0 && x.mean >= th.activeShare * top); }
    const weekTot = i => 5 * dayTot(flow, 'weekday', i) + 2 * dayTot(flow, 'weekend', i), meanWeek = wmean(weekTot);
    const st = stretches.map((s, i) => {
      let peak = 0, peakAt = null;
      for (const dt of DAY_TYPES) for (let h = 0; h < HOURS; h++) { if (!active[dt][h]) continue; const ix = idx(flow[dt][i][h], hrs[dt][h].mean); if (ix > peak) { peak = ix; peakAt = { dayType: dt, hour: h, flow: flow[dt][i][h] }; } }
      const wk = idx(weekTot(i), meanWeek);
      return { peak, peakAt, wk, tot: weekTot(i), zone: peak > th.highPeak || wk > th.highMean ? 'High' : peak < th.lowPeak ? 'Low' : 'Normal' };
    });
    return { hrs, active, st, meanWeek, weekTot };
  };

  const flow0 = assemble(), A = analyse(flow0);
  const meanDay = { weekday: wmean(i => dayTot(flow0, 'weekday', i)), weekend: wmean(i => dayTot(flow0, 'weekend', i)) };

  // ---- MONTH and YEAR: only the seasonal factors change, so the day totals are re-weighted (hourly shapes sum to 1) ----
  const monthTot = []; // monthTot[m][i] = persons crossing stretch i in month m+1
  for (let m = 1; m <= 12; m++) {
    const tot = new Float64Array(S), weeks = MONTH_DAYS[m - 1] / 7;
    for (const dt of DAY_TYPES) {
      const days = dt === 'weekday' ? 5 : 2;
      for (const [key, arr] of Object.entries(base[dt])) { const k = k_(acts[key], m); for (let s = 0; s < S; s++) tot[s] += weeks * days * arr[s] * k; }
      for (let s = 0; s < S; s++) tot[s] += weeks * days * gateBase[dt][s] * 2; // leave + back
    }
    monthTot.push(tot);
  }
  const yearTot = new Float64Array(S); monthTot.forEach(t => t.forEach((v, s) => { yearTot[s] += v; }));
  const meanYear = wmean(s => yearTot[s]);
  res.months = monthTot.map((t, m) => ({ month: m + 1, days: MONTH_DAYS[m], mean: R(wmean(s => t[s]), 1) }));

  res.stretches = stretches.map((s, i) => {
    const a = A.st[i], months = monthTot.map(t => t[i]), bm = months.indexOf(Math.max(...months)) + 1;
    return { id: s.id, road: s.road, roadId: s.roadId, k: s.k, len: R(s.len, 1), xy: s.xy, polygons: s.polygons, weekday: R(dayTot(flow0, 'weekday', i), 1), weekend: R(dayTot(flow0, 'weekend', i), 1), week: R(a.tot, 1),
      indexWeek: R(a.wk, 3), peakIndex: R(a.peak, 3), peakAt: a.peakAt && { ...a.peakAt, flow: R(a.peakAt.flow, 1) }, zone: a.zone, year: R(yearTot[i], 0), indexYear: R(idx(yearTot[i], meanYear), 3), busiestMonth: bm,
      monthTotals: months.map(v => R(v, 0)), flowHour: { weekday: Array.from(flow0.weekday[i], x => R(x, 3)), weekend: Array.from(flow0.weekend[i], x => R(x, 3)) } };
  });
  const roadIds = [...new Set(stretches.map(s => s.roadId))];
  res.roads = roadIds.map(ri => {
    const ix = stretches.map((s, i) => s.roadId === ri ? i : -1).filter(i => i >= 0), len = sum(ix, i => lens[i]), mean = f => sum(ix, i => f(i) * lens[i]) / len;
    const hourIdx = dt => Array.from({ length: HOURS }, (_, h) => R(idx(mean(i => flow0[dt][i][h]), A.hrs[dt][h].mean), 3));
    return { id: L.roads[ri].id ?? ri, len: R(len, 1), weekday: R(mean(i => dayTot(flow0, 'weekday', i)), 1), weekend: R(mean(i => dayTot(flow0, 'weekend', i)), 1), week: R(mean(A.weekTot), 1),
      year: R(mean(i => yearTot[i]), 0), indexWeek: R(idx(mean(A.weekTot), A.meanWeek), 3), indexYear: R(idx(mean(i => yearTot[i]), meanYear), 3),
      indexWeekday: R(idx(mean(i => dayTot(flow0, 'weekday', i)), meanDay.weekday), 3), indexWeekend: R(idx(mean(i => dayTot(flow0, 'weekend', i)), meanDay.weekend), 3),
      flowHour: { weekday: Array.from({ length: HOURS }, (_, h) => R(mean(i => flow0.weekday[i][h]), 2)), weekend: Array.from({ length: HOURS }, (_, h) => R(mean(i => flow0.weekend[i][h]), 2)) },
      indexHour: { weekday: hourIdx('weekday'), weekend: hourIdx('weekend') } };
  });
  res.hours = { weekday: A.hrs.weekday.map(x => ({ h: x.h, mean: R(x.mean, 3), max: R(x.max, 2), active: A.active.weekday[x.h] })), weekend: A.hrs.weekend.map(x => ({ h: x.h, mean: R(x.mean, 3), max: R(x.max, 2), active: A.active.weekend[x.h] })),
    meanDay: { weekday: R(meanDay.weekday, 2), weekend: R(meanDay.weekend, 2) }, meanWeek: R(A.meanWeek, 2), meanYear: R(meanYear, 0) };

  // ---- FACILITIES: arrivals per hour, how full (day view), the worst month, and parking ----
  const vehOf = a => (a.mode && a.mode.veh) || 0;
  res.amenities = facilities.map(f => {
    const a = acts[f.activity], load = {}, arr = {}, season = seasons[a.season] || [1], kmax = Math.max(...season), kmaxM = season.indexOf(kmax) + 1;
    for (const dt of DAY_TYPES) { const sh = a.hourly[dt]; arr[dt] = Array.from(sh, x => R(arrivalsBase[f.id][dt] * x, 3)); load[dt] = f.places > 0 ? arr[dt].map(x => R(100 * x * f.stayH / f.places, 1)) : null; }
    const peakBase = Math.max(0, ...(load.weekday || []), ...(load.weekend || [])), peak = peakBase * kmax;
    const meanLoad = load.weekday ? sum(Array.from({ length: 16 }, (_, j) => (5 * load.weekday[6 + j] + 2 * load.weekend[6 + j]) / 7)) / 16 : null;
    const peakArr = Math.max(...arr.weekday, ...arr.weekend) * kmax;
    const parkingPeak = a.guestsPerEvent ? Math.ceil(val(a.guestsPerEvent) * vehOf(a) / (a.perVehicle || o.occupantsPerVehicle)) : Math.ceil(peakArr * vehOf(a) / (a.perVehicle || o.occupantsPerVehicle) * Math.min(f.stayH, 1));
    return { id: f.id, amenityId: f.amenityId, name: f.name, activity: f.activity, places: f.places, stayH: f.stayH, arrivals: arr, loadPct: load, peakLoadPct: R(peak, 1), peakMonth: kmax > 1 ? kmaxM : null,
      meanLoadPct: meanLoad == null ? null : R(meanLoad, 1), parkingPeak, flag: f.places <= 0 ? 'capacity unknown' : peak > th.busyPct ? 'busy' : peak < th.underPct ? 'under-used' : 'ok' };
  });
  res.parking = [
    ...res.amenities.filter(a => a.parkingPeak > 0).map(a => ({ id: a.id, name: a.name, vehiclesAtPeak: a.parkingPeak, basis: acts[a.activity].guestsPerEvent ? 'event day: guests x vehicle share / persons per vehicle (all guests present)' : 'peak-hour arrivals x vehicle share / persons per vehicle', class: CLASS.ASSUMPTION })),
    { id: 'homes', name: 'Parking at homes', vehiclesAtPeak: null, basis: 'MP Rule 84 / Appendix I-1 not read: shown UNKNOWN, never as zero', class: CLASS.UNKNOWN },
  ];

  // ---- GATES: persons per hour out and in, outside vehicles, peak ----
  const vehShare = (gt.mode?.twoWheeler || 0) + (gt.mode?.car || 0), totWeekdayTrips = sum(Object.values(gateTrips.weekday));
  res.gates = gates.map((gate, gi) => {
    const out = {}, inn = {}, trips = {}; let peak = { persons: 0 };
    for (const dt of DAY_TYPES) {
      trips[dt] = R(gateTrips[dt][gi] || 0, 1);
      out[dt] = Array.from(gshape[dt].leave, x => R((gateTrips[dt][gi] || 0) * x, 3)); inn[dt] = Array.from(gshape[dt].back, x => R((gateTrips[dt][gi] || 0) * x, 3));
      for (let h = 0; h < HOURS; h++) { if (out[dt][h] > peak.persons) peak = { persons: out[dt][h], dayType: dt, hour: h, direction: 'out' }; if (inn[dt][h] > peak.persons) peak = { persons: inn[dt][h], dayType: dt, hour: h, direction: 'in' }; }
    }
    const visPeak = vis ? Math.max(...DAY_TYPES.map(dt => Math.max(...Array.from(vis.hourly[dt], x => (visitorVeh[dt][gi] || 0) * x)))) : 0;
    return { index: gi, role: gate.primary ? 'main' : 'side', tripsPerDay: trips, shareOfTrips: R(totWeekdayTrips > 0 ? (gateTrips.weekday[gi] || 0) / totWeekdayTrips : 0, 3),
      peak: { ...peak, persons: R(peak.persons, 1) }, vehiclesPeakPerHour: R(peak.persons * vehShare / o.personsPerVehicle, 1), outsideVehiclesPeakPerHour: vis ? R(visPeak, 1) : null, outsideClass: CLASS.UNKNOWN,
      note: 'queue length is not modelled: compare the vehicles per hour with the clear run of this gate road in services.queue', out, in: inn };
  });

  // ---- ZONES: why each High / Low stretch is so, and what to do ----
  const topActs = (i, at) => {
    if (!at) return [];
    const part = [], dt = at.dayType, h = at.hour;
    for (const key of Object.keys(base[dt])) part.push([acts[key].label || key, base[dt][key][i] * acts[key].hourly[dt][h]]);
    part.push(['Trips to and from the gates', gateBase[dt][i] * (gshape[dt].leave[h] + gshape[dt].back[h])]);
    const tot = sum(part, p => p[1]); return tot > 0 ? part.filter(p => p[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 2).map(p => `${p[0]} ${Math.round(100 * p[1] / tot)} %`) : [];
  };
  res.zones = res.stretches.map((s, i) => ({ s, i })).filter(x => x.s.zone !== 'Normal').sort((a, b) => b.s.peakIndex - a.s.peakIndex).map(({ s, i }) => ({ id: s.id, road: s.road, zone: s.zone, peakIndex: s.peakIndex, indexWeek: s.indexWeek, xy: s.xy,
    why: [s.peakAt ? `peak index ${s.peakIndex} on a ${s.peakAt.dayType} at ${String(s.peakAt.hour).padStart(2, '0')}:00 (${s.peakAt.flow} persons/h)` : 'no flow', `week index ${s.indexWeek}`, ...topActs(i, A.st[i].peakAt).map(t => 'main use then: ' + t)], action: ZONE_ACTIONS[s.zone] }));

  // ---- SENSITIVITY: re-weight the same spatial base with every rate at the low and the high end of its range, and the hourly shapes shifted by one hour ----
  if (o.sensitivity) {
    const ratio = (key, f) => { const a = acts[key], b = a.eventsPerYear ? val(a.eventsPerYear) * val(a.guestsPerEvent) : val(a.users) * val(a.visitsPerWeek); return b > 0 ? (a.eventsPerYear ? f(a.eventsPerYear) * f(a.guestsPerEvent) : f(a.users) * f(a.visitsPerWeek)) / b : 1; };
    const rateAll = f => Object.fromEntries(Object.keys(base.weekday).map(k => [k, ratio(k, f)]));
    const gateRatio = f => (val(gt.share) > 0 ? f(gt.share) / val(gt.share) : 1);
    const scen = { low: { rate: rateAll(lo), gate: gateRatio(lo) }, high: { rate: rateAll(hi), gate: gateRatio(hi) }, shiftEarlier: { shift: -1 }, shiftLater: { shift: 1 } };
    const cls = Object.fromEntries(Object.entries(scen).map(([k, sc]) => [k, analyse(assemble(sc)).st.map(x => x.zone)]));
    let unstable = 0; const ids = [];
    res.stretches.forEach((s, i) => { const c = { low: cls.low[i], base: s.zone, high: cls.high[i], shiftEarlier: cls.shiftEarlier[i], shiftLater: cls.shiftLater[i] }, stable = new Set(Object.values(c)).size === 1; s.sensitivity = { classes: c, stable }; if (!stable) { unstable++; ids.push(s.id); } });
    res.sensitivity = { stable: S - unstable, unstable, unstableIds: ids, scenarios: Object.keys(scen), note: 'Every rate at the low and at the high end of its range, and every hourly shape shifted by one hour; a stretch whose zone class changes is unstable.' };
  }
  res.gatesRouted = !!gfield;
  res.ok = true; res.cell = R(g.cs, 2); res.persons = o.persons;
  res.assumptions = [
    ...listAssumptions(acts, seasons, gt).map(x => ({ id: x.id, class: x.class, source: x.source })),
    { id: 'geometry', class: CLASS.DERIVED, source: 'routes, stretches and lengths come from the generated layout (walk.js raster, 20 m stretches along each road\'s longest edge)' },
    { id: 'persons-per-dwelling', class: CLASS.ASSUMPTION, source: 'team decision: 4.5 per dwelling' },
  ];
  res.unknowns = [
    { id: 'outside-traffic', note: 'visitors and deliveries are listed per gate as a separate line with class UNKNOWN; direction of the city and school or work places are not modelled' },
    { id: 'parking-at-homes', note: 'MP Rule 84 / Appendix I-1 not read' },
    { id: 'real-build-out', note: 'built-up area and number of levels are not modelled: capacity is footprint / area per user' },
    { id: 'homes-only-flag', note: 'a Low stretch means low flow; whether it serves homes only is not checked' },
  ];
  return res;
}
