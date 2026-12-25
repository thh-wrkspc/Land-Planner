// Zoned rows: a different STREET CONCEPT built on the rows engine.
// A boulevard (the entrance avenue, straight or bending) splits the site into neighbourhoods. Every neighbourhood is laid out by the normal rows
// generator in its OWN frame (rows square to the boulevard, along it, or along the zone's own longest boundary), so one colony can mix row directions
// without the strips a single rotated grid leaves at a slanted boundary: each frame is fitted to its own zone and its own grid offset.
// The result is the same layout object as buildRows returns (roads, plots, amenities, gates), so compliance, scoring and the viewers work unchanged.
import { polyArea, ringCentroid, ringPerimeter, inter, diff, union, offset, strip, interArea, ensureCCW, dist } from './geometry.js';
import { pickEntry, gateNorth, contextRoads, finalizePlotMeasures, carveEntrances, gateZoneSpec } from './layout.js';
import { reclaimLand, gateKeepClear, utilityClearance } from './reclaim.js';
import { tidyLayout, settleShapes, cleanOutlines, evenOut } from './tidy.js';
import { ownGreens, joinGardens } from './gardens.js';
import { buildRows, addExtraGates } from './rows.js';
import { trimToTarget } from './target.js';
import { scoreLayout } from './score.js';
import { designGate } from './designgate.js';
import { PROFILES } from './norms.js';

const R = (v, n = 2) => +v.toFixed(n);
const largest = (ps) => ps.slice().sort((a, b) => polyArea(b) - polyArea(a))[0];

export const ZONE_CONCEPTS = {
  // frames[i] belongs to the zone on the LEFT (0) / RIGHT (1) of the boulevard when you walk in from the gate; 'perp' rows end square on the boulevard, 'par' rows run along it, 'auto' follows the zone's own longest edge
  avenue: { name: 'Avenue · rows square to the boulevard', short: 'The entrance avenue runs through the colony; every row ends square on it.', logic: 'The main avenue from the gate splits the site into two neighbourhoods. Each is laid out in its own frame, with all rows ending square on the avenue.', frames: ['perp', 'perp'] },
  weave: { name: 'Two neighbourhoods · rows across and along', short: 'Rows run square to the avenue on one side and along it on the other.', logic: 'The main avenue from the gate splits the site. One neighbourhood has its rows square to the avenue, the other along it, so the two halves read as different quarters.', frames: ['perp', 'par'] },
  weave2: { name: 'Two neighbourhoods · rows along and across', short: 'Mirror of the two-neighbourhood plan: rows along the avenue on the first side.', logic: 'As the two-neighbourhood plan, with the row directions swapped between the two sides.', frames: ['par', 'perp'] },
  along: { name: 'Avenue · rows along the boulevard', short: 'Long rows run parallel to the entrance avenue on both sides.', logic: 'The main avenue from the gate has long rows alongside it, so the cross streets are short.', frames: ['par', 'par'] },
  bend: { name: 'Bent avenue · neighbourhoods follow their edges', short: 'The avenue turns once; each neighbourhood is aligned to its own boundary.', logic: 'The entrance avenue runs straight for a stretch and then turns, which splits the site into two neighbourhoods whose rows follow their own boundary edges instead of one common grid.', frames: ['auto', 'auto'], bend: 28 },
  bendP: { name: 'Bent avenue · rows square to the avenue', short: 'The avenue turns once; rows end square on it on both sides.', logic: 'The entrance avenue runs straight and then turns; every row ends square on the avenue, so the grid direction changes where the avenue turns.', frames: ['perp', 'perp'], bend: -28 },
};

// one thick polyline: straight from the gate, then (optionally) a bend
function spinePolys(S0, entry, conceptSpec, params, mainWidth) {
  const [gx, gy] = entry.xy, [nx, ny] = entry.normal, W = params.spineW || mainWidth;
  const bend = (params.bend ?? conceptSpec.bend ?? 0) * Math.PI / 180;
  const reach = Math.max(0, ...S0.outer.map(p => (p[0] - gx) * nx + (p[1] - gy) * ny));
  const at = params.bendAt || reach * (params.bendAtFrac || 0.35);
  const p0 = [gx - nx * 6, gy - ny * 6], p1 = [gx + nx * at, gy + ny * at];
  const pts = [p0];
  if (!bend) pts.push([gx + nx * 1500, gy + ny * 1500]);
  else { const c = Math.cos(bend), s = Math.sin(bend), dx = nx * c - ny * s, dy = nx * s + ny * c; pts.push(p1, [p1[0] + dx * 1500, p1[1] + dy * 1500]); }
  const band = strip(pts, W, 'butt');
  const e = W / 2 - 0.2, cut = inter([S0], band).flatMap(p => { const a = offset([p], -e); return a.length ? offset(a, e) : []; }); // opening: the avenue never pinches out into a wedge where it meets a slanted boundary
  if (!cut.length) return null;
  const main = cut.filter(p => polyArea(p) > 200); // the piece that starts at the gate (a bend can cut the avenue into pieces at a concave boundary: keep the one at the gate)
  const keep = main.filter(p => inPolyNear(p, entry.xy));
  return keep.length ? keep : [largest(main)];
}
const inPolyNear = (p, pt) => { let c = false; const r = p.outer; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c; } return c || p.outer.some(q => dist(q, pt) < 8); };

// the edge of a zone that lies along the boulevard (longest first)
function spineEdge(zone, spineU) {
  const near = offset(spineU, 0.06), far = offset(spineU, -0.06), o = zone.outer; let best = null;
  for (let i = 0; i < o.length; i++) {
    const a = o[i], b = o[(i + 1) % o.length], l = dist(a, b); if (l < 25) continue;
    const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], inN = near.some(p => pointIn(p, m)), inF = far.some(p => pointIn(p, m));
    if (inN && !inF && (!best || l > best.l)) best = { i, l };
  }
  return best;
}
const pointIn = (p, pt) => { let c = false; const r = p.outer; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c; } return c; };

// brief amenities split between two zones: the groups of one kind (kids areas 1-4, substations 1-4) alternate, fixed items go where they belong
function splitAmenities(list, big) {
  const A = [[], []], groups = {}; let seq = 0;
  for (const a of list) {
    if (['kids', 'substation', 'utility', 'ews'].includes(a.kind)) {
      const key = a.name.replace(/ (\d+) \d+$/, ' $1'), g = (groups[a.kind] ||= { keys: [] });
      if (!g.keys.includes(key)) g.keys.push(key);
      const gi = g.keys.indexOf(key);
      // kids: alternate; services: alternate but start on the zone that does NOT hold the temple, so services and temple are far apart
      const side = a.kind === 'kids' ? (gi + big) % 2 : (gi + 1 - big + 2) % 2; // 'big' = index of the zone that holds the temple
      A[side].push(a); continue;
    }
    if (a.kind === 'park') { A[0].push(a); A[1].push({ ...a, id: a.id + 'z' }); continue; }
    if (a.kind === 'temple' || a.kind === 'clubhouse' || a.kind === 'commercial') { A[big].push(a); continue; }
    if (a.kind === 'sports') { A[seq++ % 2 === 0 ? big : 1 - big].push(a); continue; }
    A[big].push(a);
  }
  return A;
}

const wasteOf = (X) => X.amenities.filter(a => /Plantation strip/.test(a.name)).reduce((t, a) => t + a.area, 0) + (X.greens || []).filter(g => g.kind === 'leftover').reduce((t, g) => t + g.area, 0);
const LOCAL_IDS = ['big-leftover', 'big-strip', 'strip-access', 'small-strip', 'service-in-plots', 'plot-oversize', 'service-near-temple', 'temple-access'];

/** Build one zoned layout. Returns null when the concept does not fit this site (no boulevard split, a zone too small ...). */
export function buildZoned(brief, concept = 'avenue', params = {}) {
  const spec = ZONE_CONCEPTS[concept] || ZONE_CONCEPTS.avenue;
  const S0 = { outer: ensureCCW(brief.site.outer), holes: brief.site.holes || [] }, siteArea = polyArea(S0);
  const entry = pickEntry(brief.site, brief.entry, brief.roadSideEdges, gateNorth(brief), contextRoads(brief));
  const sp = spinePolys(S0, entry, spec, params, brief.roads?.main || 12); if (!sp) return null;
  const spineU = union(sp);
  const zones = diff([S0], spineU).filter(z => polyArea(z) > 0.05 * siteArea).sort((a, b) => polyArea(b) - polyArea(a));
  if (zones.length !== 2) return null;
  // left / right of the boulevard as seen from the gate
  const dirV = entry.normal, side = (z) => { const c = ringCentroid(z.outer); return (c[0] - entry.xy[0]) * -dirV[1] + (c[1] - entry.xy[1]) * dirV[0]; };
  zones.sort((a, b) => side(b) - side(a)); // [left, right]
  const bigIdx = polyArea(zones[0]) >= polyArea(zones[1]) ? 0 : 1;
  const split = splitAmenities(brief.amenities, bigIdx);
  const siteGate = { xy: entry.xy, far: Math.max(...S0.outer.map(p => dist(p, entry.xy))) };   // the temple's distance is measured from here, not from the neighbourhood's own street
  const parts = [];
  for (let zi = 0; zi < 2; zi++) {
    const Z = { outer: zones[zi].outer, holes: zones[zi].holes || [] }, se = spineEdge(Z, spineU); if (!se) return null;
    const a = Z.outer[se.i], b = Z.outer[(se.i + 1) % Z.outer.length], phi = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const fr = spec.frames[zi], frameAngle = fr === 'perp' ? phi + Math.PI / 2 : fr === 'par' ? phi : null;
    const sub = { ...brief, site: { outer: Z.outer, holes: Z.holes, context: null }, roadSideEdges: [], amenities: split[zi], targetPlots: null }; // the count is for the whole colony, met after the parts are joined
    const pool = []; let best = null;
    let xr = {}; // extra row options of the current scan stage
    const tryOne = (t, dp, ft) => {
      let X; try { X = buildRows({ ...sub, entry: { edge: se.i, t } }, params.zoneStyle?.[zi] || (zi === bigIdx ? 'centre' : 'split'), { ...(params.rows || {}), ...(params.zoneRows?.[zi] || {}), ...xr, siteGate, frameAngle: frameAngle ?? undefined, phase: dp, fromTop: ft, skipEntrance: true }); } catch (e) { return; }
      if (!X.plots.length) return;
      const g = designGate(X, sub).issues.filter(i => LOCAL_IDS.includes(i.id)), score = X.plots.length - wasteOf(X) / 60 - 40 * g.length;
      const c = { X, score, g: g.length, t, dp, ft, sub: { ...sub, entry: { edge: se.i, t } }, frameAngle };
      pool.push(c); if (!best || score > best.score) best = c;
    };
    // the grid of a neighbourhood is anchored at its entry street (position t along the boulevard) and at the start side / offset of the rows: scan the cheap choices first, the others only while defects remain
    const ts = params.entryT || [0.5, 0.35, 0.65, 0.25, 0.75, 0.15, 0.85];
    for (const [dp, ft] of [[0, false], [0, true]]) for (const t of ts) tryOne(t, dp, ft);
    if (best.g) for (const [dp, ft] of [[5, false], [5, true], [10, false], [10, true], [15, false], [15, true]]) for (const t of ts) { tryOne(t, dp, ft); if (!best.g) break; }
    // still defects: other plot-size band orders change where the remainder of the grid falls
    if (best && best.g) for (const tp of [1, 2, 3]) { xr = { typePerm: tp }; for (const [dp, ft] of [[0, false], [0, true]]) for (const t of ts) { tryOne(t, dp, ft); } if (!best.g) break; }
    xr = {};
    if (!best) return null;
    pool.sort((a, b) => b.score - a.score); const keep = []; for (const c of pool) if (keep.length < 3 && !keep.some(k => k.t === c.t && k.dp === c.dp)) keep.push(c);
    parts.push(keep);
  }
  // ---- merge into one layout (all combinations of the best neighbourhood candidates are merged and the one that passes the design gate best is kept: a substation in one neighbourhood can stand too close to the temple of the other)
  const mergeParts = (pp) => {
  const [P0, P1] = pp, L = P0.X;
  const roads = [], plots = [], amenities = [], greens = [];
  const kinds = {}; const addRoad = (kind, width, polygon) => roads.push({ id: `R-${kind}-${(kinds[kind] = (kinds[kind] || 0) + 1)}`, kind, width, polygon, length: R(polyArea(polygon) / width, 1) });
  for (const p of spineU) addRoad('main', params.spineW || brief.roads?.main || 12, p);
  for (const X of [P0.X, P1.X]) for (const r of X.roads) addRoad(r.kind, r.width, r.polygon);
  pp.forEach((pt, zi) => { const suf = zi ? 'b' : ''; for (const p of pt.X.plots) plots.push({ ...p, block: (zi ? 'z' : '') + p.block }); for (const a of pt.X.amenities) amenities.push({ ...a, id: a.id + suf }); for (const g of pt.X.greens) greens.push({ ...g, id: g.id + suf }); });
  plots.forEach((p, i) => { p.id = 'P-' + String(i + 1).padStart(3, '0'); });
  // the plantation strips / pocket parks of the second zone must not repeat names
  { const seen = {}; for (const a of amenities) { if (a.kind === 'park' && /^(Plantation strip|Garden) \d+$/.test(a.name)) { const k = a.name.replace(/ \d+$/, ''); seen[k] = (seen[k] || 0) + 1; a.name = k + ' ' + seen[k]; } } }
  // groups placed by different neighbourhoods are numbered again as one run (Kids play area 1..n, Electrical substation 1..n)
  for (const kd of ['kids', 'substation']) { const g = amenities.filter(a => a.kind === kd); if (g.length > 1) g.forEach((a, i) => { a.name = a.name.replace(/(\s+\d+)+$/, '') + ' ' + (i + 1); }); }
  const gates = [{ xy: entry.xy.map(v => R(v)), normal: entry.normal.map(v => R(v, 4)), edge: entry.edge, width: params.spineW || brief.roads?.main || 12, linked: true, primary: true, len: 0 }];
  const layout = {
    ...L, id: '', style: 'rows-zone-' + concept, name: spec.name, short: spec.short, logic: spec.logic,
    moves: ['One boulevard from the gate', 'Each neighbourhood has its own row direction', 'Amenities are whole block columns'],
    tradeoff: 'Two grids meet at the boulevard; plots beside it are cut square to it.',
    params: { ...L.params, zoned: true, concept, rawCount: plots.length, zoneFrames: spec.frames, dbgBlocks: undefined, dbgStreets: undefined },
    site: { ...L.site, outer: S0.outer, holes: S0.holes, area: R(siteArea, 1), perimeter: R(ringPerimeter(S0.outer), 1), roadSideEdges: brief.roadSideEdges || [], context: brief.context || brief.site?.context || null, gates, entry: { xy: entry.xy.map(v => R(v)), normal: entry.normal.map(v => R(v, 4)), width: params.spineW || brief.roads?.main || 12 } },
    roads, plots, amenities, greens, deadEnds: [], warnings: [], facts: { medianOpenings: [], templeJunctionDist: null },
  };
    addExtraGates(layout, brief);
    const profile = PROFILES[brief.profile] || PROFILES.SAFE;
    carveEntrances(layout, { minA: profile.minPlotArea, minW: profile.minFrontage });
    reclaimLand(layout, { types: brief.plotTypes, lim: { minA: profile.minPlotArea, minW: profile.minFrontage }, zones: gateKeepClear(layout, gateZoneSpec), profile: brief.profile });
    finalizePlotMeasures(layout, profile.minPlotArea, profile.minFrontage);
    // the finishing eye: beaks cut off, stacked plots evened out, and no land left bare (it goes to a garden, a neighbour, or is planted)
    if (!params.skipEntrance) { tidyLayout(layout, { minA: profile.minPlotArea, minW: profile.minFrontage }, [...gateKeepClear(layout, gateZoneSpec), ...utilityClearance(layout, brief.profile)]); finalizePlotMeasures(layout, profile.minPlotArea, profile.minFrontage);
      settleShapes(layout, { minA: profile.minPlotArea, minW: profile.minFrontage }, [...gateKeepClear(layout, gateZoneSpec), ...utilityClearance(layout, brief.profile)]); cleanOutlines(layout, { minA: profile.minPlotArea, minW: profile.minFrontage }); finalizePlotMeasures(layout, profile.minPlotArea, profile.minFrontage); }
    trimToTarget(layout, brief.targetPlots);
    if (!params.skipEntrance) { for (let turn = 0; turn < 2; turn++) { ownGreens(layout, { minA: profile.minPlotArea, minW: profile.minFrontage }, [...gateKeepClear(layout, gateZoneSpec), ...utilityClearance(layout, brief.profile)], brief.plotTypes, brief.targetPlots); cleanOutlines(layout, { minA: profile.minPlotArea, minW: profile.minFrontage }); finalizePlotMeasures(layout, profile.minPlotArea, profile.minFrontage); } joinGardens(layout); finalizePlotMeasures(layout, profile.minPlotArea, profile.minFrontage); }
    if (!params.skipEntrance && evenOut(layout, brief.plotTypes, { minA: profile.minPlotArea, minW: profile.minFrontage }, brief.targetPlots)) finalizePlotMeasures(layout, profile.minPlotArea, profile.minFrontage);
    return scoreLayout(layout, brief);
  };
  let out = null;
  for (const a of parts[0]) for (const b of parts[1]) {
    const L = mergeParts([a, b]); const gi = designGate(L, brief).issues.length;
    // everything the brief asks for must be placed (a neighbourhood can run out of room for the STP, say) and the open space must reach the legal minimum
    const want = new Set(brief.amenities.filter(x => (x.area || x.pct || x.count)).map(x => x.kind)), miss = [...want].filter(k => { const got = L.amenities.filter(x => x.kind === k), smallest = Math.min(...brief.amenities.filter(x => x.kind === k).map(x => x.area ?? (x.pct != null ? x.pct / 100 * siteArea : 0)).filter(v => v > 0)); return !got.length || (['kids', 'substation', 'utility', 'sports'].includes(k) && got.some(x => x.area < 0.5 * smallest)); }).length, openBad = L.stats.pct.open < (brief.greenMinPct || 10) ? 1 : 0;
    const sc = L.plots.length - wasteOf(L) / 60 - 40 * gi - 400 * miss - 400 * openBad;
    if (!out || sc > out.sc) out = { L, sc, gi, miss, openBad, pp: [a, b] };
  }
  if (out.miss || out.openBad) return null; // this concept does not fit the site without dropping an amenity or the open space
  const layout = out.L; layout._gi = out.gi; const pp = out.pp;
  if (params.keepParts) { layout._parts = pp.map(p => p.X); layout._info = pp.map(p => ({ t: p.t, dp: p.dp, ft: p.ft, sub: p.sub, frameAngle: p.frameAngle })); }
  return layout;
}

/** Concept option sets offered next to the normal row styles. */
export const ZONE_OPTION_SETS = [
  // The bend point follows the site's available depth from its actual entry.
  ['weave2', {}], ['along', {}], ['bend', { bend: 18, bendAtFrac: 0.35 }], ['bend', { bend: -28, bendAtFrac: 0.35 }], ['bend', { bend: -38, bendAtFrac: 0.15 }],
];
