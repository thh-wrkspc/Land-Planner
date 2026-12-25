// Checks that come straight from the RuleSet (src/engine/rules.js): Madhya Pradesh rules as the primary set, India-wide codes as reference.
// Same output shape as the checks in compliance.js. Rules of confidence 'H', or that apply to a plot/building/paperwork rather than the
// drawing, are reported as 'info' or 'warn', never 'fail'.
import { polyArea, offset, inPolys, bbox, union, interArea } from './geometry.js';
import { MP_RULES, INDIA_RULES } from './rules.js';
import { reqRoadWidth } from './norms.js';

const R = (v, n = 1) => +(+v).toFixed(n);
const unionAll = (l) => l.reduce((a, p) => (a.length ? union(a, p) : p), []);

/** Length and average width of a polygon, from its minimum-area bounding rectangle (so a tilted park is not over-measured). */
export function orientedDims(outer) {
  let best = null; const cx = outer.reduce((s, q) => s + q[0], 0) / outer.length, cy = outer.reduce((s, q) => s + q[1], 0) / outer.length;
  for (let a = 0; a < 90; a += 3) {
    const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180);
    let x0 = 1e18, x1 = -1e18, y0 = 1e18, y1 = -1e18;
    for (const [x, y] of outer) { const u = (x - cx) * c + (y - cy) * s, v = -(x - cx) * s + (y - cy) * c; x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); }
    const w = x1 - x0, h = y1 - y0, ar = w * h;
    if (!best || ar < best.ar) best = { ar, len: Math.max(w, h), wid: Math.min(w, h) };
  }
  const area = polyArea({ outer });
  return { len: best.len, boxWid: best.wid, avgWid: best.len ? area / best.len : 0, area };
}

/** MP BVR Rule 38(6): a subsidiary access way is measured from where it starts to the next WIDER road it meets.
 *  Returns the largest straight-line distance from any point of road `r` to the nearest wider road (the collector counts as wider).
 *  Straight-line is never longer than the road itself, so the road class it needs is read slightly kindly; the planner keeps roads orthogonal so the gap is small. */
export function lenToWiderRoad(L, r) {
  const wider = L.roads.filter((x) => x !== r && (x.kind === 'main' || x.width > r.width + 0.01));
  if (!wider.length) return Infinity;
  const segs = []; for (const x of wider) for (const ring of [x.polygon.outer, ...(x.polygon.holes || [])]) for (let i = 0; i < ring.length; i++) segs.push([ring[i], ring[(i + 1) % ring.length]]);
  const d2 = (p) => { let m = Infinity; for (const [a, b] of segs) { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)); const ex = a[0] + t * dx - p[0], ey = a[1] + t * dy - p[1], v = ex * ex + ey * ey; if (v < m) m = v; } return m; };
  const wU = unionAll(wider.map((x) => [x.polygon]));
  const bb = bbox(r.polygon.outer); let best = 0;
  const pts = [...r.polygon.outer]; for (let x = bb[0]; x <= bb[2]; x += 4) for (let y = bb[1]; y <= bb[3]; y += 4) pts.push([x, y]);
  for (const p of pts) { if (!inPolys(p, [r.polygon])) continue; if (inPolys(p, wU)) continue; best = Math.max(best, Math.sqrt(d2(p))); }
  return best;
}

export function ruleChecks(L, brief, profileName) {
  const out = [];
  const add = (id, group, label, status, value, rule, source, detail = '') => out.push({ id, group, label, status, value, rule, source, detail });
  const mp = profileName === 'MP';
  const site = L.site.area, st = L.stats;
  const roadsU = unionAll(L.roads.map((r) => [r.polygon]));
  const pieces = [...L.amenities.filter((a) => a.kind === 'park' || a.kind === 'kids' || a.kind === 'sports').map((a) => ({ id: a.id, outer: a.polygon.outer, area: a.area })),
    ...L.greens.filter((g) => g.kind !== 'leftover' && g.kind !== 'buffer' && g.kind !== 'strip').map((g) => ({ id: g.id, outer: g.polygon.outer, area: g.area }))];

  /* ---------- generic quality gates (not norms: the things that looked wrong in the drawings) ---------- */
  const left = L.greens.filter((g) => g.kind === 'leftover');
  const leftArea = left.reduce((s, g) => s + g.area, 0), leftPct = leftArea / site * 100;
  add('leftover-area', 'Open space', 'Left-over land is small', leftPct <= 0.5 ? 'pass' : 'warn', `${left.length} patch${left.length === 1 ? '' : 'es'}, ${R(leftArea, 0)} m² (${R(leftPct, 2)} %)`, '≤ 0.5 % of the site; every piece should be a plot, garden or road', 'Design practice [H]');

  if (mp) {
    /* ---------- MP Rule 43: turning space at the end of a dead-end road ---------- */
    const de = L.deadEnds || [], T = MP_RULES['road.culdesac.turn'].value;
    const wOf = (xy) => L.roads.filter((r) => inPolys(xy, offset([r.polygon], 0.5))).reduce((m, r) => Math.max(m, r.width), 0);
    const short = de.filter((d) => !d.head && wOf(d.xy) < T.minDim);
    add('mp-turnspace', 'Roads', `Dead ends have a turning space (≥ ${T.area} m², no side < ${T.minDim} m)`, de.length === 0 ? 'pass' : short.length ? 'warn' : 'pass',
      de.length ? `${de.length - short.length} of ${de.length} dead ends end on a road ≥ ${T.minDim} m wide; ${short.length} need a turning head` : 'no dead ends', `BVR Rule 43: turning space ≥ ${T.area} m², no dimension < ${T.minDim} m (no maximum length stated)`, 'MP BVR Rule 43 [V]', 'Drawn roads of 11 m or more already contain an 11 x 11 m square at the end; narrower ends need a turning head added at drawing stage');
    const longDE = de.filter((d) => d.len > MP_RULES['road.culdesac.maxLen'].value);
    add('mp-deadend-len', 'Roads', 'Dead-end stubs are short (engine practice)', longDE.length ? 'warn' : 'pass', longDE.length ? `${longDE.length} longer than ${MP_RULES['road.culdesac.maxLen'].value} m` : `none above ${MP_RULES['road.culdesac.maxLen'].value} m`, 'MP states no maximum; the planner keeps stubs short', 'Engine practice [H]');

    /* ---------- MP Rule 47(3): open space length <= 2.5 x average width ---------- */
    const maxA = MP_RULES['open.aspect'].value;
    const bad = pieces.filter((p) => p.area >= 100).map((p) => ({ ...p, d: orientedDims(p.outer) })).filter((p) => p.d.len / Math.max(p.d.avgWid, 0.1) > maxA + 1e-6);
    add('mp-open-aspect', 'Open space', `Every garden: length ≤ ${maxA} × average width`, bad.length ? 'warn' : 'pass', bad.length ? `${bad.length} of ${pieces.filter((p) => p.area >= 100).length} open spaces too long (${bad.slice(0, 3).map((p) => p.id).join(', ')})` : `${pieces.filter((p) => p.area >= 100).length} open spaces within ${maxA} : 1`, `BVR Rule 47(3): length shall generally not exceed ${maxA} × average width`, 'MP BVR Rule 47(3) [V]');

    /* ---------- MP Rule 38(4)(a): approach road >= 7.5 m ---------- */
    const narrowest = L.roads.reduce((m, r) => Math.min(m, r.width), 99);
    add('mp-min-road', 'Roads', 'No road narrower than the 7.5 m minimum approach', narrowest + 0.05 >= MP_RULES['road.minApproach'].value ? 'pass' : 'fail', `narrowest ${narrowest} m`, '≥ 7.5 m', 'MP BVR Rule 38(4)(a) [V]');

    /* ---------- CDR 2021 Rule 10: EWS / LIG reservation (promoter decision, reported) ---------- */
    const E = MP_RULES['plot.ews'].value, n = L.plots.length;
    const lig = L.plots.filter((p) => p.area >= E.lig[0] && p.area <= E.lig[1]).length, ews = L.plots.filter((p) => p.area >= E.ews[0] && p.area <= E.ews[1]).length;
    add('mp-ews', 'Process', `EWS / LIG reservation ${E.share} % of plots`, 'info', `need ${Math.ceil(n * E.share / 100)} plots; ${lig} plots in the LIG size band (${E.lig[0]}–${E.lig[1]} m²), ${ews} EWS-size (${E.ews[0]}–${E.ews[1]} m²)`, 'Reserve developed plots, or constructed units, or pay the shelter fee (CDR 2021 Rule 10)', 'MP CDR 2021 Rule 10 [V]', 'Promoter must pick the option; the plan only shows which plots could be designated');

    /* ---------- plot-level duties the drawing cannot show ---------- */
    const T2 = MP_RULES['plot.trees'].value, W = MP_RULES['plot.rwh'].value;
    const trees = L.plots.filter((p) => p.area >= T2.plotMinArea).reduce((s, p) => s + Math.floor(p.area / T2.treesPer), 0);
    const rwh = L.plots.filter((p) => p.area > W.plotMinArea).length;
    add('mp-plot-duties', 'Process', 'Plot-level duties (trees, rainwater harvesting)', 'info', `${trees} trees on plots ≥ ${T2.plotMinArea} m²; ${rwh} plots > ${W.plotMinArea} m² need roof-water harvesting${site >= W.layoutMinHa * 10000 ? '; layout ≥ 2 ha must show harvesting on the drawing' : ''}`, 'One tree per 100 m² (Rule 67); harvesting on plots > 140 m² (Rule 81(4)) and on layouts ≥ 2 ha (Rule 16(5)(h))', 'MP BVR Rules 67, 81(4), 16(5)(h) [V]');
  }

  /* ---------- India-wide reference codes (never fail a state profile) ---------- */
  const open = st.pct.open, nbcOpen = INDIA_RULES['nbc.open.pct'].value, biggest = pieces.reduce((m, p) => (p.area > (m?.area || 0) ? p : m), null);
  add('ref-nbc-open', 'Reference', `NBC Part 3 reference: open space ${nbcOpen} %, one recreation space ≥ ${INDIA_RULES['nbc.open.minArea'].value} m²`, 'info', `open ${open} % (state rule ${mp ? MP_RULES['open.pct'].value : 10} %); largest piece ${biggest ? R(biggest.area, 0) : 0} m²`, `NBC 2016 Part 3 cl. 5.1–5.2 (model code, not binding on ${mp ? 'MP' : 'the state'})`, 'NBC 2016 Part 3 [V]');
  const dwellings = L.plots.length, SW = INDIA_RULES['swm.wasteSpace'].value, hasWaste = L.amenities.some((a) => a.kind === 'utility');
  if (dwellings > SW.dwellings || site > SW.area) add('ref-swm', 'Reference', 'Waste segregation / composting space reserved', hasWaste ? 'pass' : 'warn', hasWaste ? 'utility / STP plot present' : `none (${dwellings} dwellings, ${R(site / 10000, 1)} ha)`, `Layouts above ${SW.dwellings} dwellings or ${SW.area} m² reserve space for waste handling`, 'SWM Rules 2016 [V]');
  const nbcT = INDIA_RULES['nbc.road.table'].value;
  const narrowNbc = L.roads.filter((r) => { const b = bbox(r.polygon.outer), len = Math.min(r.length > 0 ? r.length : 1e9, Math.max(b[2] - b[0], b[3] - b[1])); return r.width + 0.05 < reqRoadWidth(nbcT, len); }).length;
  add('ref-nbc-roads', 'Reference', 'NBC Part 3 Table 1 road widths (reference)', 'info', narrowNbc ? `${narrowNbc} of ${L.roads.length} roads narrower than NBC for their length` : 'all roads meet NBC widths', 'NBC Table 1: 6 / 7.5 / 9 / 12 / 18 / 24 m for 75 / 150 / 250 / 400 / 1000 m', 'NBC 2016 Part 3 Table 1 [V]');
  return out;
}
