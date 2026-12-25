// Plots that can be built on. For every plot: the buildable envelope (plot minus front / side / rear setbacks) and a plot register.
//
// Setback values come from docs/rules.md (MP Bhumi Vikas Rules 2012, consolidated to 6-3-2025), section 1.4:
//   M1 front, by width of the street the plot faces (Rule 56(1)(a));  M3 rear, by plot area (Rule 56(2)(a));  M4 side, by building type (Rule 56(3));
//   P1-P3 building type by plot size and frontage (Rule 53(1)(i));  M6 FAR 1.25 (Rule 61 Table 8);  R13 building line >= 3 m from the means of access (Rule 46).
// For a profile other than MP the same table is applied as an ASSUMPTION (no verified setback table for that profile is held here).
//
// What the tool does NOT know (shown as UNKNOWN, never as a pass):
//   - ground coverage: docs/rules.md holds no coverage limit.
//   - building height: the reductions of Rule 56(3) (side 1.5 m / 2.5 m when height is low) need it, so the full 3 m side values are used (the cautious reading).
//   - which side of a semi-detached plot is the party wall, and whether a development plan overrides the state rules (Rule 103).
// ASSUMPTIONS made here, each repeated on the register: (a) a plot side that faces a road takes the front margin of that road (a corner plot has two fronts;
//   Rule 46 gives 3 m as the floor and the front table is never below 3 m); (b) building type is read from size: detached when the area is above 225 m2 or the frontage above
//   12 m, semi-detached from 125 m2 and 8 m frontage, otherwise row (the three bands of Rule 53 overlap, the stricter side setback is chosen); (c) a semi-detached plot has its
//   3 m side margin on its longest side edge.
import { polyArea, inPolys, bbox, dist } from './geometry.js';
import { orientedDims } from './rulechecks.js';
import { MP_VERIFIED_AT } from './ruleMeta.js';

const R = (v, n = 1) => +(+v).toFixed(n);
export const BUILDABLE_ASSUMPTION_MIN_WIDTH = 3.0; // ASSUMPTION: an envelope narrower than this is not shown as usable for a house (no rule gives a minimum house width)

/** Rule 56(1)(a): front open space for a residential building up to 12.5 m high, by width of the street the plot faces. */
export const FRONT_MARGIN = [[9, 3.0], [12, 3.6], [18, 4.5], [Infinity, 6.0]];
/** Rule 56(2)(a): rear open space by plot area. */
export const REAR_MARGIN = [[40, 0], [150, 1.5], [225, 2.5], [Infinity, 3.0]];
/** Rule 56(3): side open space by building type (full values; the lower values need the building height, which is not known). */
export const SIDE_MARGIN = { row: { both: 0 }, semi: { one: 3.0 }, detached: { both: 3.0 } };
export const FAR_LIMIT = 1.25; // Rule 61 Table 8: residential base FAR "unless the development plan says otherwise"; premium FAR up to +25 % may be allowed

const pick = (tab, v) => tab.find(([m]) => v <= m)[1];
export const frontMargin = (streetW) => pick(FRONT_MARGIN, streetW);
export const rearMargin = (area) => pick(REAR_MARGIN, area);
/** Building type from plot size (Rule 53(1)(i) bands overlap: the stricter side margin is taken, see header). */
export const buildingType = (area, frontage) => (area > 225 || frontage > 12 ? 'detached' : area >= 125 && frontage >= 8 ? 'semi' : 'row');

/** The rule set the register used, with class and source, so the UI can show it next to the numbers. */
export function setbackRules(profile = 'MP') {
  const mp = profile === 'MP', cls = mp ? 'LAW' : 'ASSUMPTION', verifiedAt = mp ? MP_VERIFIED_AT : null;
  const src = (s) => (mp ? 'MP BVR 2012 ' + s + ' (docs/rules.md)' : 'MP BVR 2012 ' + s + ' applied as a reference: no verified setback table for profile ' + profile);
  return [
    { id: 'front', label: 'Front margin by street width', table: FRONT_MARGIN.map(([w, v]) => [w === Infinity ? '>18' : '<=' + w, v]), unit: 'm', class: cls, source: src('Rule 56(1)(a)'), verifiedAt },
    { id: 'rear', label: 'Rear margin by plot area', table: REAR_MARGIN.map(([a, v]) => [a === Infinity ? '>225' : '<=' + a, v]), unit: 'm', class: cls, source: src('Rule 56(2)(a)'), verifiedAt },
    { id: 'side', label: 'Side margin by building type (full values, height unknown)', table: [['row', 0], ['semi-detached', '3.0 on one side'], ['detached', '3.0 on both sides']], unit: 'm', class: cls, source: src('Rule 56(3)'), verifiedAt, note: 'The reduced side margins (1.5 m / 2.5 m) need the building height and frontage; height is unknown, so the full values are used.' },
    { id: 'roadside', label: 'Plot side that faces a road (corner plot)', table: [['front margin of that road, never below 3.0', null]], unit: 'm', class: 'ASSUMPTION', source: 'Rule 46 gives a 3 m building line from the means of access [V]; taking the front table for the second street is the planner\'s reading (docs/rules.md: corner plots get both setbacks)', verifiedAt: null },
    { id: 'type', label: 'Building type from the chosen plot size, frontage', table: [['detached', 'area > 225 m2 or frontage > 12 m'], ['semi-detached', 'area >= 125 m2 and frontage >= 8 m'], ['row', 'otherwise'], ['a plot that grew above 225 m2', 'detached']], unit: '', class: 'ASSUMPTION', source: 'Rule 53(1)(i) bands (row 50-225 m2 / 4.5-12 m, semi 125-225 m2 / 8-12 m, detached above 225 m2 / above 12 m) overlap; the stricter reading is used', verifiedAt: null },
    { id: 'far', label: 'Floor area ratio, residential', table: [['base FAR', FAR_LIMIT]], unit: '', class: cls, source: src('Rule 61 Table 8') + '; premium FAR up to +25 % may be allowed, a development plan can override', verifiedAt },
    { id: 'coverage', label: 'Ground coverage limit', table: [['limit', 'UNKNOWN']], unit: '', class: 'UNKNOWN', source: 'docs/rules.md holds no ground-coverage figure; BVR Table 8 coverage was not read', verifiedAt: null },
  ];
}

/* ---------- geometry helpers ---------- */
const area2 = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a; };
const ccw = (r) => (area2(r) < 0 ? r.slice().reverse() : r);
const isConvex = (r) => { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length], c = r[(i + 2) % r.length]; const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]); if (Math.abs(cr) < 1e-9) continue; const sg = cr > 0 ? 1 : -1; if (s && sg !== s) return false; s = sg; } return true; };
/** Keep the part of a ring on the inner side of a line a->b (CCW ring: inside is the left) at distance >= s from it (Sutherland-Hodgman, exact for a convex ring). */
function clipHalf(ring, a, b, s) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l; // inward normal (left of a->b)
  const f = (p) => (p[0] - a[0]) * nx + (p[1] - a[1]) * ny - s;
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length], fp = f(p), fq = f(q);
    if (fp >= 0) out.push(p);
    if ((fp >= 0) !== (fq >= 0)) { const t = fp / (fp - fq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}

/** Roads index: bbox prefilter, so probing 450 plots x 4 edges against ~100 road polygons stays cheap. */
export function roadIndex(roads) {
  const items = (roads || []).map((r) => ({ r, b: bbox(r.polygon.outer) }));
  return { widthAt(pt) { let w = 0; for (const it of items) { const b = it.b; if (pt[0] < b[0] || pt[0] > b[2] || pt[1] < b[1] || pt[1] > b[3]) continue; if (it.r.width > w && inPolys(pt, [it.r.polygon])) w = it.r.width; } return w; } };
}

/**
 * Buildable envelope of one plot. Returns { sides, setback:{front,side,rear,roadSide}, bType, envelope (ring or null), area, len, wid, frontage, roadW }.
 * `idx` = roadIndex(roads). `plot` has outer, area, frontEdge.
 */
export function plotEnvelope(plot, idx, opts = {}) {
  const ring = ccw(plot.outer), n = ring.length, o = Object.assign({ fallbackStreet: 9 }, opts);
  const edges = ring.map((a, i) => { const b = ring[(i + 1) % n], l = dist(a, b), ux = l ? (b[0] - a[0]) / l : 0, uy = l ? (b[1] - a[1]) / l : 0; return { i, a, b, l, ux, uy, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], out: [uy, -ux] }; }); // CCW: outward normal is the right of a->b
  const probe = (e, d) => idx.widthAt([e.mid[0] + e.out[0] * d, e.mid[1] + e.out[1] * d]);
  const roadW = (e) => Math.max(probe(e, 1.0), probe(e, 2.0), probe(e, 3.2));
  // front edge: the polygon edge that carries plot.frontEdge (collinear, closest); else the longest edge with a road in front
  let front = null;
  const fe = plot.frontEdge && plot.frontEdge.length >= 2 ? plot.frontEdge : null;
  if (fe) {
    const fm = [(fe[0][0] + fe[1][0]) / 2, (fe[0][1] + fe[1][1]) / 2], fl = dist(fe[0], fe[1]) || 1, fux = (fe[1][0] - fe[0][0]) / fl, fuy = (fe[1][1] - fe[0][1]) / fl;
    let best = Infinity;
    for (const e of edges) { if (e.l < 0.3) continue; if (Math.abs(e.ux * fux + e.uy * fuy) < 0.95) continue; const dd = Math.abs((fm[0] - e.a[0]) * -e.uy + (fm[1] - e.a[1]) * e.ux); const along = (fm[0] - e.a[0]) * e.ux + (fm[1] - e.a[1]) * e.uy; const pen = along < -0.5 || along > e.l + 0.5 ? 50 : 0; if (dd + pen < best) { best = dd + pen; front = e; } }
    if (best > 1.5) front = null;
  }
  if (!front) front = edges.filter((e) => e.l >= 0.3).map((e) => ({ e, w: roadW(e) })).filter((x) => x.w > 0).sort((a, b) => b.e.l - a.e.l)[0]?.e || edges.slice().sort((a, b) => b.l - a.l)[0];
  const frontW = roadW(front) || o.fallbackStreet, frontKnown = roadW(front) > 0;
  const frontage = front.l;
  // edges that face a road (other than the front) are second fronts
  const roadSide = new Set();
  for (const e of edges) if (e !== front && e.l >= 0.8 && roadW(e) > 0) roadSide.add(e);
  // rear: of the remaining edges, the one most opposite to the front (anti-parallel, farthest)
  let rear = null, bestR = -Infinity;
  for (const e of edges) { if (e === front || roadSide.has(e) || e.l < 0.8) continue; const par = -(e.ux * front.ux + e.uy * front.uy); if (par < 0.7) continue; const dd = Math.abs((e.mid[0] - front.mid[0]) * front.out[0] + (e.mid[1] - front.mid[1]) * front.out[1]); const sc = dd + e.l * 0.01; if (sc > bestR) { bestR = sc; rear = e; } }
  const A = polyArea({ outer: ring });
  // building type follows the type the plot was chosen as (a 20x50 ft plot stretched along its block is still sold as a row house); only a plot above 225 m2 becomes detached (an odd infill plot with a frontage above 12 m but a small area stays as chosen)
  const bType = o.chosenBType ? (A > 225 ? 'detached' : o.chosenBType) : buildingType(A, frontage);
  const sides = edges.filter((e) => e !== front && e !== rear && !roadSide.has(e) && e.l >= 0.8);
  const fm = frontMargin(frontW), rm = rearMargin(A), sideM = SIDE_MARGIN[bType];
  const sideOf = new Map(); // edge -> margin
  if (bType === 'detached') sides.forEach((e) => sideOf.set(e, sideM.both));
  else if (bType === 'semi' && sides.length && !roadSide.size) { // a semi-detached corner plot already has its one open side on the road
 const big = sides.slice().sort((a, b) => b.l - a.l)[0]; sideOf.set(big, sideM.one); }
  const marg = new Map();
  marg.set(front, fm); if (rear) marg.set(rear, rm);
  for (const e of roadSide) marg.set(e, frontMargin(roadW(e)));
  for (const [e, v] of sideOf) marg.set(e, v);
  // envelope
  let env = ring;
  const list = edges.filter((e) => (marg.get(e) || 0) > 0 && e.l >= 0.3);
  if (isConvex(ring)) { for (const e of list) { env = clipHalf(env, e.a, e.b, marg.get(e)); if (env.length < 3) { env = []; break; } } }
  else env = concaveEnvelope(ring, list, marg);
  const envArea = env.length >= 3 ? Math.abs(area2(env)) / 2 : 0;
  let len = 0, wid = 0; if (envArea > 0.01) { const d = orientedDims(env); len = d.len; wid = d.avgWid; }
  const sb = { front: R(fm, 2), rear: R(rm, 2), side: bType === 'row' ? 0 : R(sideM.both ?? sideM.one, 2), sideRule: bType === 'row' ? 'none (row type)' : bType === 'semi' ? 'one side' : 'both sides', roadSide: roadSide.size ? R(Math.max(...[...roadSide].map((e) => frontMargin(roadW(e)))), 2) : 0 };
  return { bType, setback: sb, envelope: env.length >= 3 ? env.map((q) => [R(q[0], 2), R(q[1], 2)]) : null, area: R(envArea, 1), len: R(len, 1), wid: R(wid, 1), frontage: R(frontage, 2), frontRoadW: frontW, frontRoadKnown: frontKnown, roadSides: roadSide.size, hasRear: !!rear };
}

/** Non-convex plot (rare edge shape): subtract a strip along every edge that carries a margin, extended by the margin at both ends. Cautious (never larger than the exact offset). */
function concaveEnvelope(ring, list, marg) {
  let pieces = [ring];
  for (const e of list) {
    const s = marg.get(e), nx = -e.uy, ny = e.ux, x0 = e.a[0] - e.ux * s, y0 = e.a[1] - e.uy * s, x1 = e.b[0] + e.ux * s, y1 = e.b[1] + e.uy * s;
    const strip = [[x0, y0], [x1, y1], [x1 + nx * s, y1 + ny * s], [x0 + nx * s, y0 + ny * s]];
    const next = [];
    for (const pc of pieces) for (const r of clipByStrip(pc, strip)) next.push(r);
    pieces = next; if (!pieces.length) return [];
  }
  return pieces.sort((a, b) => Math.abs(area2(b)) - Math.abs(area2(a)))[0] || [];
}
/** ring minus convex quad `strip` (both CCW), by clipping the ring with the four outer half-planes of the strip's complement; returns the pieces. */
function clipByStrip(ring, strip) {
  // ring \ strip = union over strip edges k of (ring clipped to the outside of edge k, inside of edges 0..k-1): disjoint pieces
  const out = []; let inside = ring;
  for (let k = 0; k < 4 && inside.length >= 3; k++) {
    const a = strip[k], b = strip[(k + 1) % 4];
    const outside = clipHalf(inside, b, a, 0); // flip the line: keeps the side right of a->b
    if (outside.length >= 3 && Math.abs(area2(outside)) / 2 > 1e-6) out.push(outside);
    inside = clipHalf(inside, a, b, 0);
  }
  return out;
}

/* ---------- register ---------- */
const FLAG_TEXT = { irregular: 'irregular plot shaped to the site boundary', edge: 'edge plot, shaped to the boundary or to neighbouring land', infill: 'infill plot', stretched: 'stretched along its block to use the spare length' };

/**
 * Plot register for a layout. Returns { profile, rules, rows, summary }.
 * Row fields: id, type, label, bType, chosen {w,d,area}, actual {w,d,area}, diffPct, reason, flags, belowChosen, exempt, corner, facing, roadW,
 *   setback {front,side,rear,roadSide}, buildableArea, envWid, envLen, thin, farLimit, maxFloorArea, coverage 'UNKNOWN'; envelope (ring) only with opts.envelopes = true (it triples the size of the register).
 */
export function buildRegister(L, brief, profile = 'MP', opts = {}) {
  const idx = roadIndex(L.roads), types = Object.fromEntries((brief?.plotTypes || []).map((t) => [t.id, t]));
  const scale = L.params?.plotScale;
    const rows = L.plots.map((p) => {
    const t = types[p.typeId], flags = p.flags || [];
    const e = plotEnvelope(p, idx, { chosenBType: t ? buildingType(t.w * t.d, Math.min(t.w, t.d)) : null });
    const chosen = t ? { w: R(t.w, 2), d: R(t.d, 2), area: R(t.w * t.d, 1) } : null;
    const actual = { w: R(p.w, 2), d: R(p.d, 2), area: R(p.area, 1) };
    const diffPct = chosen ? R((actual.area - chosen.area) / chosen.area * 100, 1) : null;
    const exempt = flags.includes('edge') || flags.includes('irregular');
    const belowChosen = !!chosen && actual.area < chosen.area * 0.995 - 0.3;
    const why = [];
    if (flags.includes('irregular')) why.push(FLAG_TEXT.irregular); else if (flags.includes('edge')) why.push(FLAG_TEXT.edge);
    if (flags.includes('infill')) why.push(FLAG_TEXT.infill);
    if (flags.includes('stretched')) why.push(FLAG_TEXT.stretched);
    if (scale && Math.abs(scale - 1) > 0.01) why.push(`type sizes were scaled to ${Math.round(scale * 100)} % to reach the plot target`);
    let reason = why.join('; ');
    if (!reason) reason = !chosen ? 'plot type not in the brief' : Math.abs(diffPct) < 0.6 ? 'as chosen' : diffPct > 0 ? 'larger than chosen: spare land shared out' : 'smaller than chosen, no reason recorded';
    const thin = e.area > 0 && e.wid < BUILDABLE_ASSUMPTION_MIN_WIDTH;
    return {
      id: p.id, type: p.typeId, label: p.label, bType: e.bType, chosen, actual, diffPct, reason, flags: flags.slice(), exempt, belowChosen,
      corner: !!p.corner || e.roadSides > 0, facing: p.facing || null, frontage: e.frontage, roadW: e.frontRoadW, roadWKnown: e.frontRoadKnown,
      setback: { front: e.setback.front, side: e.setback.side, rear: e.setback.rear, roadSide: e.setback.roadSide }, buildableArea: e.area, envWid: e.wid, envLen: e.len, thin,
      farLimit: FAR_LIMIT, maxFloorArea: R(FAR_LIMIT * p.area, 1), coverage: 'UNKNOWN', ...(opts.envelopes ? { envelope: e.envelope } : {}),
    };
  });
  const bys = (f) => rows.filter(f).length, ba = rows.map((r) => r.buildableArea).sort((a, b) => a - b), med = ba.length ? ba[Math.floor(ba.length / 2)] : 0;
  const summary = {
    plots: rows.length, byBuildingType: { row: bys((r) => r.bType === 'row'), semi: bys((r) => r.bType === 'semi'), detached: bys((r) => r.bType === 'detached') },
    corner: bys((r) => r.corner), noEnvelope: bys((r) => !(r.buildableArea > 0)), thin: bys((r) => r.thin), belowChosen: bys((r) => r.belowChosen), belowChosenUnexplained: bys((r) => r.belowChosen && !r.exempt),
    buildableMin: ba[0] ?? 0, buildableMedian: med, buildableMax: ba[ba.length - 1] ?? 0, buildableTotal: R(ba.reduce((s, v) => s + v, 0), 0),
    roadWidthUnknown: bys((r) => !r.roadWKnown), coverage: 'UNKNOWN', farLimit: FAR_LIMIT,
  };
  return { profile, rules: setbackRules(profile), rows, summary };
}

/** CSV of the register (units: metres, square metres). */
export function registerCsv(reg) {
  const head = ['id', 'type', 'building_type', 'chosen_w', 'chosen_d', 'chosen_area', 'actual_w', 'actual_d', 'actual_area', 'diff_pct', 'reason', 'front_setback', 'side_setback', 'rear_setback', 'buildable_area', 'far_limit', 'max_floor_area', 'ground_coverage'];
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  return [head.join(','), ...reg.rows.map((r) => [r.id, r.type, r.bType, r.chosen?.w, r.chosen?.d, r.chosen?.area, r.actual.w, r.actual.d, r.actual.area, r.diffPct, q(r.reason), r.setback.front, r.setback.side, r.setback.rear, r.buildableArea, r.farLimit, r.maxFloorArea, r.coverage].join(','))].join('\n');
}
