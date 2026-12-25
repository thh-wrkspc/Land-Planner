// Polygon helpers on top of clipper-lib. All public coords in metres; clipper works in integer mm.
import ClipperLib from 'clipper-lib';

const S = 1000;
const { Clipper, ClipperOffset, ClipType, PolyType, PolyFillType, JoinType, EndType, PolyTree, Paths } = ClipperLib;

export const EPS = 1e-9;
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
export const mul = (a, k) => [a[0] * k, a[1] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
export const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
export const len = a => Math.hypot(a[0], a[1]);
export const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export function ringArea(r) { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return a / 2; }
export const polyArea = p => Math.abs(ringArea(p.outer)) - (p.holes || []).reduce((s, h) => s + Math.abs(ringArea(h)), 0);
export const polysArea = ps => ps.reduce((s, p) => s + polyArea(p), 0);
export function ringPerimeter(r) { let s = 0; for (let i = 0; i < r.length; i++) s += dist(r[i], r[(i + 1) % r.length]); return s; }
export function ringCentroid(r) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const f = r[j][0] * r[i][1] - r[i][0] * r[j][1]; a += f; cx += (r[j][0] + r[i][0]) * f; cy += (r[j][1] + r[i][1]) * f; }
  if (Math.abs(a) < 1e-9) return r[0].slice();
  return [cx / (3 * a), cy / (3 * a)];
}
export function bbox(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}
export const polysBBox = ps => bbox(ps.flatMap(p => p.outer));
export function inRing(pt, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
export const inPoly = (pt, p) => inRing(pt, p.outer) && !(p.holes || []).some(h => inRing(pt, h));
export const inPolys = (pt, ps) => ps.some(p => inPoly(pt, p));
export function ensureCCW(r) { return ringArea(r) < 0 ? r.slice().reverse() : r; }
export function ensureCW(r) { return ringArea(r) > 0 ? r.slice().reverse() : r; }
export const normPoly = p => ({ outer: ensureCCW(p.outer), holes: (p.holes || []).map(ensureCW) });

export function rotPt([x, y], ang, c = [0, 0]) {
  const co = Math.cos(ang), si = Math.sin(ang), dx = x - c[0], dy = y - c[1];
  return [c[0] + dx * co - dy * si, c[1] + dx * si + dy * co];
}
export const mapPoly = (p, f) => ({ outer: p.outer.map(f), holes: (p.holes || []).map(h => h.map(f)) });
export const rotPoly = (p, ang, c) => mapPoly(p, q => rotPt(q, ang, c));
export const rect = (x0, y0, x1, y1) => ({ outer: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], holes: [] });

// ---- clipper bridge
const toPath = ring => ring.map(([x, y]) => ({ X: Math.round(x * S), Y: Math.round(y * S) }));
const fromPath = p => p.map(({ X, Y }) => [X / S, Y / S]);
function toPaths(polys) {
  const out = new Paths();
  for (const p of polys) {
    let o = toPath(p.outer); if (!Clipper.Orientation(o)) o.reverse(); out.push(o);
    for (const h of p.holes || []) { let hp = toPath(h); if (Clipper.Orientation(hp)) hp.reverse(); out.push(hp); }
  }
  return out;
}
function treeToPolys(tree) {
  const out = [];
  const visit = node => {
    for (const c of node.Childs()) {
      if (c.IsHole()) { for (const g of c.Childs()) visit1(g); continue; }
      visit1(c);
    }
  };
  const visit1 = c => {
    const poly = { outer: ensureCCW(fromPath(c.Contour())), holes: c.Childs().map(h => ensureCW(fromPath(h.Contour()))) };
    if (poly.outer.length >= 3 && polyArea(poly) > 0.01) out.push(poly);
    for (const h of c.Childs()) for (const g of h.Childs()) visit1(g);
  };
  visit(tree);
  return out;
}
function run(type, subj, clip) {
  const c = new Clipper();
  c.AddPaths(toPaths(subj), PolyType.ptSubject, true);
  if (clip && clip.length) c.AddPaths(toPaths(clip), PolyType.ptClip, true);
  const t = new PolyTree();
  c.Execute(type, t, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
  return treeToPolys(t);
}
export const union = (a, b = []) => run(ClipType.ctUnion, a, b);
// bounding-box prefilter: shapes that cannot touch each other never reach Clipper (most calls in the layout passes are between far-apart shapes)
const bbOf = p => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const q of p.outer) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; } return [x0, y0, x1, y1]; };
const bbAll = bs => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const b of bs) { if (b[0] < x0) x0 = b[0]; if (b[2] > x1) x1 = b[2]; if (b[1] < y0) y0 = b[1]; if (b[3] > y1) y1 = b[3]; } return [x0, y0, x1, y1]; };
const near = (b, f) => b[0] <= f[2] + 1e-6 && b[2] >= f[0] - 1e-6 && b[1] <= f[3] + 1e-6 && b[3] >= f[1] - 1e-6;
export const diff = (a, b) => {
  if (!b || !b.length) return a.map(normPoly);
  const fa = bbAll(a.map(bbOf)), kb = b.filter(p => near(bbOf(p), fa)); // only the parts of b near a can cut it
  return kb.length ? run(ClipType.ctDifference, a, kb) : a.map(normPoly);
};
export const inter = (a, b) => {
  if (!a.length || !b.length) return [];
  const ba = a.map(bbOf), bb = b.map(bbOf), fa = bbAll(ba), fb = bbAll(bb); if (!near(fa, fb)) return [];
  const ka = a.filter((_, i) => near(ba[i], fb)), kb = b.filter((_, i) => near(bb[i], fa)); if (!ka.length || !kb.length) return [];
  return run(ClipType.ctIntersection, ka, kb);
};
export const interArea = (a, b) => polysArea(inter(a, b));

export function offset(polys, delta, join = 'miter') {
  if (!polys.length) return [];
  const co = new ClipperOffset(join === 'miter' ? 3 : 2, 0.2 * S);
  co.AddPaths(toPaths(polys), join === 'miter' ? JoinType.jtMiter : JoinType.jtRound, EndType.etClosedPolygon);
  const t = new PolyTree();
  co.Execute(t, delta * S);
  return treeToPolys(t);
}
/** Thick open polyline -> polygons (butt ends, miter joins). */
export function strip(pts, width, ends = 'butt') {
  const co = new ClipperOffset(3, 0.2 * S);
  co.AddPath(toPath(pts), JoinType.jtMiter, ends === 'square' ? EndType.etOpenSquare : EndType.etOpenButt);
  const t = new PolyTree();
  co.Execute(t, (width / 2) * S);
  return treeToPolys(t);
}
export const intersects = (a, b) => interArea(a, b) > 1e-3;

/** Cut `polys` with an axis half-plane so the part on the low side (axis 0=x,1=y) has area `need`.  returns [part, rest] */
export function splitByArea(polys, need, axis, fromHigh = false) {
  const bb = polysBBox(polys);
  const lo = axis === 0 ? bb[0] : bb[1], hi = axis === 0 ? bb[2] : bb[3];
  const mk = (a, b) => axis === 0 ? [rect(a, bb[1] - 1, b, bb[3] + 1)] : [rect(bb[0] - 1, a, bb[2] + 1, b)];
  let a = lo, b = hi, part = [];
  for (let i = 0; i < 26; i++) {
    const m = (a + b) / 2;
    part = fromHigh ? inter(polys, mk(m, hi + 1)) : inter(polys, mk(lo - 1, m));
    const ar = polysArea(part);
    if (fromHigh ? ar > need : ar < need) { if (fromHigh) a = m; else a = m; } else { b = m; }
    if (Math.abs(ar - need) < 0.5) break;
  }
  const m = (a + b) / 2;
  const cut = fromHigh ? inter(polys, mk(m, hi + 1)) : inter(polys, mk(lo - 1, m));
  const rest = fromHigh ? inter(polys, mk(lo - 1, m)) : inter(polys, mk(m, hi + 1));
  return [cut, rest];
}

export function minAreaRectAngle(ring) {
  // direction of the longest edge weighted by length (simple, robust for architectural plots)
  let best = 0, bl = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], l = dist(a, b);
    if (l > bl) { bl = l; best = Math.atan2(b[1] - a[1], b[0] - a[0]); }
  }
  return best;
}
/** Directions (radians, 0..pi) of the sides that make up most of a boundary: sides within 3 deg count as one, longest total first. */
export function longSideAngles(ring, max = 5) {
  const groups = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], l = dist(a, b); if (l < 8) continue;
    const d = (Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI) % Math.PI;
    const g = groups.find(q => { const x = Math.abs(q.d - d); return Math.min(x, Math.PI - x) < 0.052; });
    if (g) { g.l += l; if (l > g.best) { g.best = l; g.d = d; } } else groups.push({ d, l, best: l });
  }
  return groups.sort((p, q) => q.l - p.l).slice(0, max).map(g => g.d);
}
export function compass(bearingVec) {
  const deg = (90 - Math.atan2(bearingVec[1], bearingVec[0]) * 180 / Math.PI + 360) % 360;
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
}
