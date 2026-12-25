// 2D geometry helpers + THREE geometry builders for the 3D viewer.
// Layout space: metres, y-up (math). THREE space: x = x, z = -y, y = up.
import * as THREE from 'three';
import ClipperLib from 'clipper-lib';

export const S = 100; // clipper scale (cm)

// ---------------------------------------------------------------- rng
export function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
export function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

// ---------------------------------------------------------------- 2D basics
export const signedArea = r => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return a / 2; };
export const ringArea = r => Math.abs(signedArea(r));
export const polyArea = p => ringArea(p.outer) - (p.holes || []).reduce((s, h) => s + ringArea(h), 0);
export const ccw = r => (signedArea(r) < 0 ? r.slice().reverse() : r);
export const cw = r => (signedArea(r) > 0 ? r.slice().reverse() : r);
export function centroid(r) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const f = r[j][0] * r[i][1] - r[i][0] * r[j][1];
    a += f; cx += (r[j][0] + r[i][0]) * f; cy += (r[j][1] + r[i][1]) * f;
  }
  if (Math.abs(a) < 1e-9) { const n = r.length; return [r.reduce((s, p) => s + p[0], 0) / n, r.reduce((s, p) => s + p[1], 0) / n]; }
  return [cx / (3 * a), cy / (3 * a)];
}
export function bbox(r) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of r) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}
export function inRing(pt, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
export const inPoly = (pt, p) => inRing(pt, p.outer) && !(p.holes || []).some(h => inRing(pt, h));
export function distToSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
export function distToPoly(p, poly) {
  let d = Infinity;
  for (const r of [poly.outer, ...(poly.holes || [])]) for (let i = 0; i < r.length; i++) d = Math.min(d, distToSeg(p, r[i], r[(i + 1) % r.length]));
  return d;
}
export function hull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  lo.pop(); up.pop(); return lo.concat(up);
}
// minimum-area oriented bounding box. Returns {c:[x,y], u:[ux,uy] (long axis), v:[vx,vy], a, b (half extents along u / v, a>=b), ang}
export function obb(ring) {
  const h = hull(ring); let best = null;
  for (let i = 0; i < h.length; i++) {
    const p = h[i], q = h[(i + 1) % h.length]; const l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l < 1e-6) continue;
    const ux = (q[0] - p[0]) / l, uy = (q[1] - p[1]) / l, vx = -uy, vy = ux;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const r of h) { const du = r[0] * ux + r[1] * uy, dv = r[0] * vx + r[1] * vy; u0 = Math.min(u0, du); u1 = Math.max(u1, du); v0 = Math.min(v0, dv); v1 = Math.max(v1, dv); }
    const ar = (u1 - u0) * (v1 - v0);
    if (!best || ar < best.ar) best = { ar, ux, uy, vx, vy, u0, u1, v0, v1 };
  }
  if (!best) { const c = centroid(ring); return { c, u: [1, 0], v: [0, 1], a: 1, b: 1, ang: 0 }; }
  let { ux, uy, vx, vy, u0, u1, v0, v1 } = best;
  let a = (u1 - u0) / 2, b = (v1 - v0) / 2;
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
  const c = [ux * cu + vx * cv, uy * cu + vy * cv];
  if (b > a) { [ux, uy, vx, vy] = [vx, vy, -ux, -uy]; [a, b] = [b, a]; }
  return { c, u: [ux, uy], v: [vx, vy], a, b, ang: Math.atan2(uy, ux) };
}
// shrink a centred oriented rectangle until its corners lie in poly
export function fitRect(poly, c, u, v, a, b) {
  const v2 = [-u[1], u[0]];
  for (let k = 0; k < 14; k++) {
    const pts = [[a, b], [-a, b], [a, -b], [-a, -b], [a, 0], [-a, 0], [0, b], [0, -b]].map(([s, t]) => [c[0] + u[0] * s + v2[0] * t, c[1] + u[1] * s + v2[1] * t]);
    if (pts.every(p => inPoly(p, poly))) return [a, b];
    a *= 0.92; b *= 0.92;
  }
  return [a, b];
}

/** The largest rectangle (as {c,u,v,a,b,ang}, a >= b) that fits in a polygon with `gap` metres to its edges; for bent, tapering and L-shaped pieces of land. */
export function innerRect(poly, gap = 0) {
  const ring = poly.outer, xs = ring.map(p => p[0]), ys = ring.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const edges = ring.map((p, i) => { const q = ring[(i + 1) % ring.length]; return { l: Math.hypot(q[0] - p[0], q[1] - p[1]), t: Math.atan2(q[1] - p[1], q[0] - p[0]) }; }).sort((p, q) => q.l - p.l);
  const angs = [obb(ring).ang]; for (const e of edges) { if (angs.length >= 7) break; if (angs.every(t => Math.abs(Math.sin(2 * (t - e.t))) > 0.07)) angs.push(e.t); }
  const spots = []; for (let i = 0; i <= 22; i++) for (let j = 0; j <= 22; j++) { const p = [x0 + (x1 - x0) * i / 22, y0 + (y1 - y0) * j / 22]; if (inPoly(p, poly)) spots.push([p, distToPoly(p, poly)]); }
  spots.sort((p, q) => q[1] - p[1]); const corners = [ring, ...(poly.holes || [])].flat(); let best = null;
  for (const [c] of spots.slice(0, 40)) for (const t of angs) {
    const ux = Math.cos(t), uy = Math.sin(t), local = corners.map(p => [Math.abs((p[0] - c[0]) * ux + (p[1] - c[1]) * uy), Math.abs(-(p[0] - c[0]) * uy + (p[1] - c[1]) * ux)]);
    const fits = (a, b) => !local.some(q => q[0] < a - 1e-6 && q[1] < b - 1e-6) && [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1], [0.5, 1], [0.5, -1], [-0.5, 1], [-0.5, -1]].every(([s, w]) => inPoly([c[0] + ux * s * a - uy * w * b, c[1] + uy * s * a + ux * w * b], poly));
    for (const k of [1, 1.4, 2, 2.8, 4]) for (const flip of k === 1 ? [0] : [0, 1]) {
      let lo = 0, hi = 60; for (let n = 0; n < 9; n++) { const m = (lo + hi) / 2; if (fits(flip ? m : m * k, flip ? m * k : m)) lo = m; else hi = m; }
      const s = lo - gap, l = lo * k - gap, mark = s * l * Math.min(1, s / 4); // a very thin strip is worth less than a squarer piece
      if (s > 0.5 && (!best || mark > best.mark)) best = { mark, c, a: l, b: s, ang: flip ? t + Math.PI / 2 : t };
    }
  }
  if (!best) return null;
  const u = [Math.cos(best.ang), Math.sin(best.ang)]; return { c: best.c, u, v: [-u[1], u[0]], a: best.a, b: best.b, ang: best.ang };
}

// ---------------------------------------------------------------- clipper helpers
const toPath = r => r.map(([x, y]) => ({ X: Math.round(x * S), Y: Math.round(y * S) }));
const fromPath = p => p.map(q => [q.X / S, q.Y / S]);
function polyPaths(poly) { return [toPath(ccw(poly.outer)), ...(poly.holes || []).map(h => toPath(cw(h)))]; }
export function treeToPolys(tree) {
  const out = [];
  const walk = (node) => {
    for (const ch of node.Childs()) {
      if (!ch.IsHole()) {
        const poly = { outer: fromPath(ch.Contour()), holes: [] };
        for (const hn of ch.Childs()) { poly.holes.push(fromPath(hn.Contour())); walk(hn); }
        out.push(poly);
      }
    }
  };
  walk(tree); return out;
}
export function offsetPoly(poly, delta) {
  const co = new ClipperLib.ClipperOffset(2, 0.25 * S);
  co.AddPaths(polyPaths(poly), ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon);
  const tree = new ClipperLib.PolyTree(); co.Execute(tree, delta * S);
  return treeToPolys(tree).filter(p => polyArea(p) > 0.5);
}
export function diffPolys(subj, clip) {
  const c = new ClipperLib.Clipper();
  for (const p of subj) c.AddPaths(polyPaths(p), ClipperLib.PolyType.ptSubject, true);
  for (const p of clip) c.AddPaths(polyPaths(p), ClipperLib.PolyType.ptClip, true);
  const tree = new ClipperLib.PolyTree();
  c.Execute(ClipperLib.ClipType.ctDifference, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return treeToPolys(tree).filter(p => polyArea(p) > 0.2);
}
export function unionPolys(polys) {
  const c = new ClipperLib.Clipper();
  for (const p of polys) c.AddPaths(polyPaths(p), ClipperLib.PolyType.ptSubject, true);
  const tree = new ClipperLib.PolyTree();
  c.Execute(ClipperLib.ClipType.ctUnion, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return treeToPolys(tree);
}

// ---------------------------------------------------------------- THREE builders
const v2 = pts => pts.map(([x, y]) => new THREE.Vector2(x, y));
export function shapeOf(poly) {
  const s = new THREE.Shape(v2(ccw(poly.outer)));
  s.holes = (poly.holes || []).map(h => new THREE.Path(v2(cw(h))));
  return s;
}
// The triangulation can fail on the outlines a polygon difference leaves behind: a hole that touches the outer ring, or a ring that pinches
// itself. It then fills far too much (a footpath piece covered the entire road). When the triangles do not add up to the polygon's area, the
// polygon is pulled 2 cm inwards, which separates the touching edges, and is triangulated again.
function trianglesMatch(poly) {
  const pts = [ccw(poly.outer), ...(poly.holes || []).map(cw)].map(v2), all = pts.flat();
  const t = THREE.ShapeUtils.triangulateShape(pts[0].slice(), pts.slice(1).map(h => h.slice()));
  let area = 0; for (const [i, j, k] of t) area += Math.abs((all[j].x - all[i].x) * (all[k].y - all[i].y) - (all[k].x - all[i].x) * (all[j].y - all[i].y)) / 2;
  return Math.abs(area - polyArea(poly)) <= Math.max(1, polyArea(poly) * 0.01);
}
export function shapesOf(poly) {
  if (trianglesMatch(poly)) return [shapeOf(poly)];
  return offsetPoly(poly, -0.02).map(shapeOf);
}
// extruded slab from y0 .. y0+h (THREE y-up). Non-indexed; attributes position/normal/uv.
export function slabGeo(poly, h, y0 = 0) {
  const g = new THREE.ExtrudeGeometry(shapesOf(poly), { depth: h, bevelEnabled: false, curveSegments: 1 });
  g.rotateX(-Math.PI / 2); if (y0) g.translate(0, y0, 0);
  return g;
}
export function flatGeo(poly, y) {
  const g = new THREE.ShapeGeometry(shapesOf(poly), 1).toNonIndexed(); g.rotateX(-Math.PI / 2); g.translate(0, y, 0); return g;
}
// thin ribbon around closed rings, y level, width w, offset: 0 centred / + outward? (kept centred). Returns BufferGeometry (non-indexed, up normals)
export function ribbonGeo(rings, w, y) {
  const pos = [], hw = w / 2;
  for (const ring of rings) {
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      if (l < 0.01) continue;
      const ux = dx / l, uy = dy / l, nx = -uy * hw, ny = ux * hw, ex = ux * hw, ey = uy * hw;
      const A = [a[0] - ex + nx, a[1] - ey + ny], B = [a[0] - ex - nx, a[1] - ey - ny], C = [b[0] + ex - nx, b[1] + ey - ny], D = [b[0] + ex + nx, b[1] + ey + ny];
      for (const k of [A, B, C, A, C, D]) pos.push(k[0], y, -k[1]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const nrm = new Float32Array(pos.length); for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  return g;
}
// merge geometries, return {geometry, counts:[triangle counts per input]}
export function mergeTracked(geos, mergeFn) {
  const counts = geos.map(g => (g.index ? g.index.count : g.attributes.position.count) / 3);
  return { geometry: geos.length ? mergeFn(geos, false) : null, counts };
}
