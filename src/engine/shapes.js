// Small geometry helpers of the layout engine. Pure, browser + node safe.
import { polyArea, offset, interArea, bbox, union, inPolys, dist } from '../engine/geometry.js';

export const R = (v, n = 2) => +(+v).toFixed(n);
export const roundRing = (r, n = 2) => r.map(([x, y]) => [R(x, n), R(y, n)]);
export const unionAll = (list) => list.reduce((acc, p) => (acc.length ? union(acc, p) : p), []);
export const isPt = (p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(+p[0]) && Number.isFinite(+p[1]);

/** Drop duplicate and (nearly) collinear vertices. tol in metres. */
export function simplifyRing(ring, tol = 0.03) {
  let r = ring.map((p) => [p[0], p[1]]);
  for (let guard = 0; guard < 50; guard++) {
    let changed = false;
    const n = r.length; if (n <= 3) break;
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = r[(i - 1 + n) % n], b = r[i], c = r[(i + 1) % n];
      if (dist(a, b) < tol) { changed = true; continue; }
      const l = dist(a, c);
      const d = l < 1e-9 ? 0 : Math.abs((c[0] - a[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (c[1] - a[1])) / l;
      if (d < tol) { changed = true; continue; }
      out.push(b);
    }
    if (out.length < 3) break;
    r = out; if (!changed) break;
  }
  return r;
}
export const simplifyPoly = (p, tol = 0.03) => ({ outer: simplifyRing(p.outer, tol), holes: (p.holes || []).map((h) => simplifyRing(h, tol)) });

/** Douglas-Peucker for a closed ring (used to keep the AI payload small). */
export function dpRing(ring, tol = 0.4) {
  if (ring.length <= 4) return ring.map((p) => [p[0], p[1]]);
  // split the ring at its two farthest vertices, simplify both halves as open polylines
  let ia = 0, ib = 0, best = -1;
  const step = Math.max(1, Math.floor(ring.length / 60));
  for (let i = 0; i < ring.length; i += step) for (let j = i + 1; j < ring.length; j += step) { const d = dist(ring[i], ring[j]); if (d > best) { best = d; ia = i; ib = j; } }
  const seg = (a, b) => { const out = []; for (let i = a; i !== b; i = (i + 1) % ring.length) out.push(ring[i]); out.push(ring[b]); return out; };
  const dp = (pts) => {
    if (pts.length < 3) return pts;
    const a = pts[0], b = pts[pts.length - 1], l = dist(a, b) || 1e-9;
    let m = -1, mi = 0;
    for (let i = 1; i < pts.length - 1; i++) { const d = Math.abs((b[0] - a[0]) * (a[1] - pts[i][1]) - (a[0] - pts[i][0]) * (b[1] - a[1])) / l; if (d > m) { m = d; mi = i; } }
    if (m <= tol) return [a, b];
    return [...dp(pts.slice(0, mi + 1)).slice(0, -1), ...dp(pts.slice(mi))];
  };
  const h1 = dp(seg(ia, ib)), h2 = dp(seg(ib, ia));
  return [...h1.slice(0, -1), ...h2.slice(0, -1)].map((p) => [p[0], p[1]]);
}

/** Width of the widest circle-ish that fits (same measure compliance uses for the main park): largest t with offset(-t/2) non-empty. */
export function inscribedWidth(poly, max = 60) {
  let w = 0;
  for (let t = 2; t <= max; t += 1) { if (!offset([poly], -t / 2).length) break; w = t; }
  return w;
}

/** Same rule the layout builder uses for pocket gardens: >=150 m2, >=8 m across, touches a road/park, holds an 11 m circle. */
export function classifyGreen(poly, { roadsU = [], parkPolys = [] } = {}) {
  const a = polyArea(poly), bb = bbox(poly.outer), minDim = Math.min(bb[2] - bb[0], bb[3] - bb[1]);
  const reach = interArea(offset([poly], 0.8), roadsU.concat(parkPolys)) > 0.5;
  const wide = offset([poly], -5.5).length > 0;
  const ok = a >= 150 && minDim >= 8 && reach && wide;
  return {
    kind: ok ? 'pocket' : 'leftover', accessible: reach,
    note: ok ? 'Pocket garden: fronts a road, open to all plots' : reach ? 'Left-over strip (too small to be a garden): counted as leftover land, not as open space' : 'Left-over land with no road/park access: not a designed garden',
  };
}
export const inAny = (pt, polys) => inPolys(pt, polys);
