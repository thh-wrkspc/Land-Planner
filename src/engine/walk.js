// Route-based walk access. Distances follow the ROAD NETWORK, never the straight line.
//
// How it works
//   The layout carries road polygons (no centre-lines), so the walk graph is a raster of the road surface: every cell of `cell` metres whose centre
//   lies on a road polygon is a node; nodes are joined to their 16 nearest neighbours (8 compass moves + 8 knight moves) when every cell the move
//   crosses is road. That is a shortest-path graph whose lengths are within about 3 % of the true route (it is never shorter than the straight line).
//   Plot front points, amenity frontages and gates are attached to the nearest road cells (the metres from the front point to the road cell are added).
//
// ASSUMPTIONS (none of these is a law; each is a number the team may change through `opts`)
//   A1  A footpath runs along every road (including lanes and the gate roads), so walking is allowed anywhere on the road surface. The layout has no
//       footpath geometry; if a road has no pavement in the real design, the route there is optimistic.
//   A2  A garden / play area / clubhouse / shop can be entered from any point of its edge that is within `snap` (15 m) of a road cell. The route ends
//       at that road cell and the metres from the road cell to the amenity edge are added. Fenced gardens with one gate would be longer.
//   A3  "Garden" = amenity of kind park, or an accessible planted green of kind other than buffer / leftover / strip, with at least `minGardenM2`
//       (100 m2, the team's bar) of area. Kids play and sports grounds are counted in `play`, not in `park`.
//   A4  300 m to a garden and 500 m to shops and clubhouse are planning guidelines (configurable), not statutory limits.
//   A5  A class that the layout does not contain at all (no commercial plot, no clubhouse / community hall) is reported as null and left out of the
//       access mean; a layout without any garden scores 0 for gardens. Whether the brief should have asked for it is checked elsewhere.
//   A6  Detour (garden, shops and clubhouse classes; play areas are left out) = sum of route metres / sum of straight-line metres over all (plot, class) pairs where the straight-line distance is at least 30 m
//       (shorter pairs are dominated by the snap distance). Straight line is measured from the plot front point to the edge of the same amenity that
//       the route reaches.
import { inRing, dist, bbox, ringCentroid } from './geometry.js';

const SQ2 = Math.SQRT2, SQ5 = Math.sqrt(5);
const MOVES = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, SQ2], [1, -1, SQ2], [-1, 1, SQ2], [-1, -1, SQ2],
  [2, 1, SQ5, [1, 0], [1, 1]], [2, -1, SQ5, [1, 0], [1, -1]], [-2, 1, SQ5, [-1, 0], [-1, 1]], [-2, -1, SQ5, [-1, 0], [-1, -1]],
  [1, 2, SQ5, [0, 1], [1, 1]], [-1, 2, SQ5, [0, 1], [-1, 1]], [1, -2, SQ5, [0, -1], [1, -1]], [-1, -2, SQ5, [0, -1], [-1, -1]],
];

export const WALK_DEFAULTS = Object.freeze({ parkM: 300, shopM: 500, clubM: 500, playM: 400, snap: 15, minGardenM2: 100, minStraight: 30, cell: 0, fast: false });

/** Distance from point to a polygon: 0 inside, else to the nearest edge. */
function distToPoly(pt, poly) {
  if (inRing(pt, poly.outer) && !(poly.holes || []).some(h => inRing(pt, h))) return 0;
  let best = Infinity;
  for (const ring of [poly.outer, ...(poly.holes || [])]) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j], b = ring[i], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / l2)) : 0;
      const d = Math.hypot(pt[0] - (a[0] + t * dx), pt[1] - (a[1] + t * dy));
      if (d < best) best = d;
    }
  }
  return best;
}

class Heap { // binary min-heap on (key, value)
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v, topK = k[0], topV = v[0], lastK = k.pop(), lastV = v.pop(), n = k.length;
    if (n) {
      let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1] < k[c]) c++; if (k[c] >= lastK) break; k[i] = k[c]; v[i] = v[c]; i = c; }
      k[i] = lastK; v[i] = lastV;
    }
    this.topK = topK; return topV;
  }
}

/** Raster of the road surface: Uint8Array of road cells (1), `roadId` (Int32: index in `roads` of the road that covers the cell, -1 off road; a cell shared by two roads keeps the later one) and the grid frame. */
export function roadGrid(roads, cellOpt = 0) {
  const pts = roads.flatMap(r => r.polygon.outer);
  if (!pts.length) return null;
  const [bx0, by0, bx1, by1] = bbox(pts);
  const cs = cellOpt || Math.max(1.5, Math.sqrt(((bx1 - bx0) * (by1 - by0)) / 70000));
  const x0 = bx0 - cs, y0 = by0 - cs, W = Math.ceil((bx1 - x0) / cs) + 2, H = Math.ceil((by1 - y0) / cs) + 2;
  const road = new Uint8Array(W * H), roadId = new Int32Array(W * H).fill(-1);
  for (const [ri, r] of roads.entries()) {
    const rings = [r.polygon.outer, ...(r.polygon.holes || [])];
    const [, py0, , py1] = bbox(r.polygon.outer);
    const j0 = Math.max(0, Math.floor((py0 - y0) / cs - 0.5)), j1 = Math.min(H - 1, Math.ceil((py1 - y0) / cs - 0.5));
    for (let j = j0; j <= j1; j++) {
      const y = y0 + (j + 0.5) * cs, xs = [];
      for (const ring of rings) for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
        const a = ring[k], b = ring[i];
        if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
      }
      xs.sort((p, q) => p - q);
      for (let m = 0; m + 1 < xs.length; m += 2) {
        const i0 = Math.max(0, Math.ceil((xs[m] - x0) / cs - 0.5)), i1 = Math.min(W - 1, Math.floor((xs[m + 1] - x0) / cs - 0.5));
        for (let i = i0; i <= i1; i++) { road[j * W + i] = 1; roadId[j * W + i] = ri; }
      }
    }
  }
  return { road, roadId, W, H, cs, x0, y0 };
}

export const cellXY = (g, c) => [g.x0 + ((c % g.W) + 0.5) * g.cs, g.y0 + (Math.floor(c / g.W) + 0.5) * g.cs];

/** Multi-source Dijkstra over the road cells. sources: [{cell, cost, id}]. Returns {d, lab}; with `{ pred: true }` also `pred` (Int32: the cell each cell was reached from, -1 at a source or unreached). */
export function dijkstra(g, sources, opt = {}) {
  const { road, W, H } = g, N = W * H, d = new Float64Array(N).fill(Infinity), lab = new Int32Array(N).fill(-1), heap = new Heap(), pred = opt.pred ? new Int32Array(N).fill(-1) : null;
  for (const s of sources) if (s.cost < d[s.cell]) { d[s.cell] = s.cost; lab[s.cell] = s.id; }
  for (const s of sources) if (d[s.cell] === s.cost && lab[s.cell] === s.id) heap.push(s.cost, s.cell);
  while (heap.size) {
    const c = heap.pop(), dc = heap.topK;
    if (dc > d[c]) continue;
    const ci = c % W, cj = (c - ci) / W;
    for (const [di, dj, w, m1, m2] of MOVES) {
      const ni = ci + di, nj = cj + dj;
      if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
      const n = nj * W + ni;
      if (!road[n]) continue;
      if (m1 && (!road[(cj + m1[1]) * W + ci + m1[0]] || !road[(cj + m2[1]) * W + ci + m2[0]])) continue;
      const nd = dc + w * g.cs;
      if (nd < d[n]) { d[n] = nd; lab[n] = lab[c]; if (pred) pred[n] = c; heap.push(nd, n); }
    }
  }
  return pred ? { d, lab, pred } : { d, lab };
}

/** Cells of the route from `startCell` back to its source, in order (start first); empty when the cell was not reached. Needs a field from dijkstra(..., { pred: true }). */
export function routeCells(g, field, startCell) {
  const out = []; if (startCell < 0 || !field.pred || field.d[startCell] === Infinity) return out;
  for (let c = startCell, guard = g.W * g.H; c >= 0 && guard-- > 0; c = field.pred[c]) out.push(c);
  return out;
}

/** Road cells within `snap` metres of each gate point, as Dijkstra sources (id = index of the gate, cost = metres from the gate point). */
export function gateSources(g, gates, snap) {
  const out = [];
  (gates || []).forEach((gt, i) => {
    const ci = Math.round((gt.xy[0] - g.x0) / g.cs - 0.5), cj = Math.round((gt.xy[1] - g.y0) / g.cs - 0.5), k = Math.ceil(snap / g.cs);
    for (let j = cj - k; j <= cj + k; j++) for (let i2 = ci - k; i2 <= ci + k; i2++) {
      if (i2 < 0 || j < 0 || i2 >= g.W || j >= g.H) continue;
      const c = j * g.W + i2; if (!g.road[c]) continue;
      const e = dist(cellXY(g, c), gt.xy); if (e <= snap) out.push({ cell: c, cost: e, id: i });
    }
  });
  return out;
}

/** Road cells within `snap` metres of a polygon, with the metres to its edge, as Dijkstra sources. */
export function polySources(g, poly, id, snap) {
  const [px0, py0, px1, py1] = bbox(poly.outer), out = [];
  const i0 = Math.max(0, Math.floor((px0 - snap - g.x0) / g.cs)), i1 = Math.min(g.W - 1, Math.ceil((px1 + snap - g.x0) / g.cs));
  const j0 = Math.max(0, Math.floor((py0 - snap - g.y0) / g.cs)), j1 = Math.min(g.H - 1, Math.ceil((py1 + snap - g.y0) / g.cs));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const c = j * g.W + i; if (!g.road[c]) continue;
    const dd = distToPoly(cellXY(g, c), poly);
    if (dd <= snap) out.push({ cell: c, cost: dd, id });
  }
  return out;
}

/** Best (route metres, label) from a point through a road cell within a growing radius. */
export function attach(g, field, pt) {
  for (const r of [10, 25]) {
    let best = Infinity, lab = -1, cell = -1;
    const i0 = Math.max(0, Math.floor((pt[0] - r - g.x0) / g.cs)), i1 = Math.min(g.W - 1, Math.ceil((pt[0] + r - g.x0) / g.cs));
    const j0 = Math.max(0, Math.floor((pt[1] - r - g.y0) / g.cs)), j1 = Math.min(g.H - 1, Math.ceil((pt[1] + r - g.y0) / g.cs));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = j * g.W + i, dc = field.d[c]; if (dc === Infinity) continue;
      const xy = cellXY(g, c), e = Math.hypot(xy[0] - pt[0], xy[1] - pt[1]);
      if (e <= r && dc + e < best) { best = dc + e; lab = field.lab[c]; cell = c; }
    }
    if (best < Infinity) return { route: best, lab, cell };
  }
  return { route: Infinity, lab: -1, cell: -1 };
}

export function frontPoint(p) {
  const fe = p.frontEdge;
  if (fe && fe.length >= 2) return [(fe[0][0] + fe[1][0]) / 2, (fe[0][1] + fe[1][1]) / 2];
  return ringCentroid(p.outer);
}

/** Classes of destination found in a layout. */
export function walkTargets(L, o = WALK_DEFAULTS) {
  const gardens = [
    ...L.amenities.filter(a => a.kind === 'park' && a.area >= o.minGardenM2).map(a => ({ id: a.id, poly: a.polygon })),
    ...(L.greens || []).filter(x => x.accessible !== false && !['buffer', 'leftover', 'strip'].includes(x.kind) && !x.merged && x.area >= o.minGardenM2).map(x => ({ id: x.id, poly: x.polygon })),
  ];
  const pick = kinds => L.amenities.filter(a => kinds.includes(a.kind)).map(a => ({ id: a.id, poly: a.polygon }));
  return { park: gardens, play: pick(['kids', 'sports']), club: pick(['clubhouse', 'community']), shop: pick(['commercial']) };
}

/**
 * walkAccess(L, opts) -> { parkPct, playPct, shopPct, clubPct, detour, access, connectedPct, gateAvgM, unreachableAmenities, perPlot, cell, assumptions }
 * Percentages are 0..100 (share of plots whose ROUTE distance is within the limit); null when the layout has no destination of that class.
 */
export function walkAccess(L, opts = {}) {
  const o = { ...WALK_DEFAULTS, ...opts };
  const g = L.roads && L.roads.length ? roadGrid(L.roads, o.cell) : null;
  const targets = walkTargets(L, o), limits = { park: o.parkM, play: o.playM, shop: o.shopM, club: o.clubM };
  const res = { parkPct: 0, playPct: null, shopPct: null, clubPct: null, detour: null, access: 0, connectedPct: 0, gateAvgM: null, unreachableAmenities: [], perPlot: [], cell: g ? +g.cs.toFixed(2) : null, limits };
  const n = L.plots.length;
  if (!g || !n) return res;

  const field = {}, srcLists = {};
  for (const cls of Object.keys(targets)) {
    if (o.fast && cls === 'play') { field[cls] = null; continue; } // fast mode (score hook): skip the play-area class
    const src = [];
    targets[cls].forEach((t, i) => { const s = polySources(g, t.poly, i, o.snap); if (!s.length) res.unreachableAmenities.push(t.id); src.push(...s); });
    srcLists[cls] = src; field[cls] = src.length ? dijkstra(g, src) : null;
  }
  // gates: road cells within snap of the gate point
  const gateSrc = gateSources(g, L.site.gates, o.snap);
  const gateField = gateSrc.length && !o.fast ? dijkstra(g, gateSrc) : null;

  const cnt = { park: 0, play: 0, shop: 0, club: 0 }, sumRoute = { all: 0 }, sumStraight = { all: 0 };
  let conn = 0, gateSum = 0, gateN = 0;
  for (const p of L.plots) {
    const fp = frontPoint(p), row = { id: p.id, front: fp.map(v => +v.toFixed(1)) };
    for (const cls of Object.keys(targets)) {
      if (!field[cls]) { row[cls] = null; continue; }
      const a = attach(g, field[cls], fp);
      row[cls] = a.route === Infinity ? Infinity : +a.route.toFixed(1);
      if (a.route <= limits[cls]) cnt[cls]++;
      if (a.route < Infinity && a.lab >= 0) {
        const sl = distToPoly(fp, targets[cls][a.lab].poly);
        if (cls !== 'play' && sl >= o.minStraight) { sumRoute.all += a.route; sumStraight.all += sl; }
      }
    }
    if (gateField) {
      const a = attach(g, gateField, fp); row.gate = a.route === Infinity ? Infinity : +a.route.toFixed(1);
      if (a.route < Infinity) { conn++; gateSum += a.route; gateN++; }
    }
    res.perPlot.push(row);
  }
  const pct = c => +(c / n * 100).toFixed(1);
  res.parkPct = field.park ? pct(cnt.park) : 0;
  for (const cls of ['play', 'shop', 'club']) res[cls + 'Pct'] = field[cls] ? pct(cnt[cls]) : null;
  res.detour = sumStraight.all > 0 ? +(sumRoute.all / sumStraight.all).toFixed(3) : null;
  res.connectedPct = o.fast || !(L.site.gates || []).length ? null : gateField ? pct(conn) : 0; // gates that touch no road: nobody is connected
  res.gateAvgM = gateN ? +(gateSum / gateN).toFixed(0) : null;
  const shares = [res.parkPct, res.shopPct, res.clubPct].filter(v => v != null).map(v => v / 100);
  res.access = +(shares.reduce((s, v) => s + v, 0) / shares.length).toFixed(3);
  res.assumptions = [
    'Footpaths are assumed along every road (A1).',
    `Gardens, shops and clubhouse are entered from any edge point within ${o.snap} m of a road (A2).`,
    `Garden = park amenity or accessible planted green of at least ${o.minGardenM2} m2 (A3).`,
    `${o.parkM} m to a garden and ${o.shopM} m to shops / clubhouse are guideline targets, not law (A4).`,
    'A class absent from the layout is null and left out of the access mean; no garden scores 0 (A5).',
  ];
  return res;
}

/** The three limits as one worst-case ratio (route / limit) for ranking the badly served plots. */
export function worstPlots(w, count = 10) {
  const lim = w.limits;
  const score = r => Math.max(...['park', 'shop', 'club'].filter(c => r[c] !== null && r[c] !== undefined).map(c => r[c] === Infinity ? 99 : r[c] / lim[c]), 0);
  return w.perPlot.map(r => ({ ...r, ratio: score(r) })).sort((a, b) => b.ratio - a.ratio).slice(0, count);
}
