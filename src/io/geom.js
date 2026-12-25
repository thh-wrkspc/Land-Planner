// Small dependency-free geometry helpers for the IO layer (plain Node + browser, no DOM/fs).
// Rings are arrays of [x, y] with NO repeated closing point.

export const M_PER_FT = 0.3048;
export const SQFT_PER_M2 = 10.763910416709722;
export const SQYD_PER_M2 = 1.1959900463010802;
export const ACRE_M2 = 4046.8564224;
export const HECTARE_M2 = 10000;

/** Signed shoelace area (positive for CCW). Computed relative to the first vertex for precision. */
export function signedArea(r) {
  const n = r.length;
  if (n < 3) return 0;
  const ox = r[0][0], oy = r[0][1];
  let a = 0;
  for (let i = 0; i < n; i++) {
    const p = r[i], q = r[(i + 1) % n];
    a += (p[0] - ox) * (q[1] - oy) - (q[0] - ox) * (p[1] - oy);
  }
  return a / 2;
}
export const ringArea = (r) => Math.abs(signedArea(r));

export function ringPerimeter(r, closed = true) {
  let s = 0;
  const n = r.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p = r[i], q = r[(i + 1) % n];
    s += Math.hypot(q[0] - p[0], q[1] - p[1]);
  }
  return s;
}

export function ringCentroid(r) {
  const n = r.length;
  if (!n) return [0, 0];
  const ox = r[0][0], oy = r[0][1];
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < n; i++) {
    const p = r[i], q = r[(i + 1) % n];
    const px = p[0] - ox, py = p[1] - oy, qx = q[0] - ox, qy = q[1] - oy;
    const f = px * qy - qx * py;
    a += f; cx += (px + qx) * f; cy += (py + qy) * f;
  }
  if (Math.abs(a) < 1e-12) {
    let sx = 0, sy = 0;
    for (const p of r) { sx += p[0]; sy += p[1]; }
    return [sx / n, sy / n];
  }
  return [ox + cx / (3 * a), oy + cy / (3 * a)];
}

/** {minX,minY,maxX,maxY,w,h} or null for no points. */
export function bboxOf(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    const x = p[0], y = p[1];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x0 === Infinity) return null;
  return { minX: x0, minY: y0, maxX: x1, maxY: y1, w: x1 - x0, h: y1 - y0 };
}

export const ensureCCW = (r) => (signedArea(r) < 0 ? r.slice().reverse() : r.slice());
export const ensureCW = (r) => (signedArea(r) > 0 ? r.slice().reverse() : r.slice());

export function pointInRing(p, r) {
  let c = false;
  const x = p[0], y = p[1];
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

export function distPointSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function distToRing(p, r) {
  let best = Infinity;
  for (let i = 0; i < r.length; i++) best = Math.min(best, distPointSeg(p, r[i], r[(i + 1) % r.length]));
  return best;
}

/** True if every vertex of `inner` lies inside or on (within tol of) `outer`. */
export function ringInsideRing(inner, outer, tol = 1e-6) {
  for (const p of inner) {
    if (!pointInRing(p, outer) && distToRing(p, outer) > tol) return false;
  }
  return true;
}

/** Remove consecutive duplicates (within tol) and a repeated closing point. */
export function dedupeRing(pts, tol = 1e-9) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > tol) out.push([p[0], p[1]]);
  }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= tol) out.pop();
  return out;
}

/** Remove consecutive duplicates only (open polyline). */
export function dedupePath(pts, tol = 1e-9) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > tol) out.push([p[0], p[1]]);
  }
  return out;
}

export function polylineLength(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return s;
}

/** Accept {outer,holes} | Ring | Polygon[] and return a list of {outer,holes}. */
export function asPolygons(p) {
  if (!p) return [];
  if (Array.isArray(p)) {
    if (p.length && Array.isArray(p[0]) && typeof p[0][0] === 'number') return [{ outer: p, holes: [] }];
    return p.flatMap(asPolygons);
  }
  if (p.outer) return [{ outer: p.outer, holes: p.holes || [] }];
  if (p.polygon) return asPolygons(p.polygon);
  return [];
}

/**
 * Stitch loose segments (arrays of [x,y], >= 2 points) into chains whose endpoints meet within tol.
 * Returns [{pts, closed, gap, length}] ; `closed` means head~tail within tol (pts then has NO repeated last point).
 */
export function stitchChains(segs, tol = 1e-3) {
  const n = segs.length;
  const used = new Uint8Array(n);
  const cell = Math.max(tol * 2, 1e-12);
  const grid = new Map();
  const key = (ix, iy) => ix + ',' + iy;
  const addPt = (p, si, end) => {
    const k = key(Math.floor(p[0] / cell), Math.floor(p[1] / cell));
    let l = grid.get(k);
    if (!l) grid.set(k, (l = []));
    l.push([si, end]);
  };
  for (let i = 0; i < n; i++) {
    const s = segs[i];
    addPt(s[0], i, 0);
    addPt(s[s.length - 1], i, 1);
  }
  const find = (p) => {
    const ix = Math.floor(p[0] / cell), iy = Math.floor(p[1] / cell);
    let best = null, bd = tol;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const l = grid.get(key(ix + dx, iy + dy));
        if (!l) continue;
        for (const [si, end] of l) {
          if (used[si]) continue;
          const s = segs[si], q = end === 0 ? s[0] : s[s.length - 1];
          const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (d <= bd) { bd = d; best = [si, end]; }
        }
      }
    }
    return best;
  };
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const chains = [];
  for (let i = 0; i < n; i++) {
    if (used[i]) continue;
    used[i] = 1;
    let chain = segs[i].map((p) => [p[0], p[1]]);
    let closed = chain.length >= 3 && dist(chain[0], chain[chain.length - 1]) <= tol;
    // grow at tail
    while (!closed) {
      const f = find(chain[chain.length - 1]);
      if (!f) break;
      used[f[0]] = 1;
      const s = segs[f[0]];
      if (f[1] === 0) for (let k = 1; k < s.length; k++) chain.push([s[k][0], s[k][1]]);
      else for (let k = s.length - 2; k >= 0; k--) chain.push([s[k][0], s[k][1]]);
      closed = chain.length >= 3 && dist(chain[0], chain[chain.length - 1]) <= tol;
    }
    // grow at head
    while (!closed) {
      const f = find(chain[0]);
      if (!f) break;
      used[f[0]] = 1;
      const s = segs[f[0]];
      const add = [];
      if (f[1] === 1) for (let k = 0; k < s.length - 1; k++) add.push([s[k][0], s[k][1]]);
      else for (let k = s.length - 1; k >= 1; k--) add.push([s[k][0], s[k][1]]);
      chain = add.concat(chain);
      closed = chain.length >= 3 && dist(chain[0], chain[chain.length - 1]) <= tol;
    }
    const gap = dist(chain[0], chain[chain.length - 1]);
    if (closed) chain.pop();
    chains.push({ pts: chain, closed, gap: closed ? 0 : gap, length: polylineLength(chain) });
  }
  return chains;
}
