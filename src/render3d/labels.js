// Label helpers for the 3D viewer: pole of inaccessibility (visual centre of a polygon), priority classes and
// the greedy "place what fits" pass. Pure functions, no THREE / DOM dependency.

// ---------------------------------------------------------------- pole of inaccessibility (polylabel, after Mapbox)
function segDist(px, py, ax, ay, bx, by) {
  let x = ax, y = ay, dx = bx - x, dy = by - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((px - x) * dx + (py - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) { x = bx; y = by; } else if (t > 0) { x += dx * t; y += dy * t; }
  }
  dx = px - x; dy = py - y;
  return dx * dx + dy * dy;
}
/** signed distance from a point to the polygon outline: > 0 inside, < 0 outside */
function pointDist(x, y, rings) {
  let inside = false, min = Infinity;
  for (const ring of rings) {
    for (let i = 0, n = ring.length, j = n - 1; i < n; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
      min = Math.min(min, segDist(x, y, a[0], a[1], b[0], b[1]));
    }
  }
  return (inside ? 1 : -1) * Math.sqrt(min);
}
function centroidOf(ring) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    a += f; cx += (ring[j][0] + ring[i][0]) * f; cy += (ring[j][1] + ring[i][1]) * f;
  }
  if (Math.abs(a) < 1e-9) return [ring[0][0], ring[0][1]];
  return [cx / (3 * a), cy / (3 * a)];
}
/**
 * Visual centre of a polygon: the point farthest from every edge (the centre of the largest inscribed circle).
 * poly = {outer, holes?}; returns [x, y, radius]. A plain quad returns its centre; L / U / concave shapes get a point that is really inside.
 */
export function poleOfInaccessibility(poly, precision = 0.25) {
  const rings = [poly.outer, ...(poly.holes || [])];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of poly.outer) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const w = x1 - x0, h = y1 - y0, size = Math.min(w, h);
  if (!(size > 0)) return [(x0 + x1) / 2, (y0 + y1) / 2, 0];
  const mk = (x, y, hh) => { const d = pointDist(x, y, rings); return { x, y, h: hh, d, max: d + hh * Math.SQRT2 }; };
  const q = []; // binary max-heap on .max
  const push = (c) => { q.push(c); let i = q.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (q[p].max >= q[i].max) break; [q[p], q[i]] = [q[i], q[p]]; i = p; } };
  const pop = () => { const top = q[0], last = q.pop(); if (q.length) { q[0] = last; let i = 0; for (;;) { let l = 2 * i + 1, r = l + 1, m = i; if (l < q.length && q[l].max > q[m].max) m = l; if (r < q.length && q[r].max > q[m].max) m = r; if (m === i) break; [q[m], q[i]] = [q[i], q[m]]; i = m; } } return top; };
  const half = size / 2;
  for (let x = x0; x < x1; x += size) for (let y = y0; y < y1; y += size) push(mk(x + half, y + half, half));
  const cen = centroidOf(poly.outer);
  let best = mk(cen[0], cen[1], 0);
  const bb = mk(x0 + w / 2, y0 + h / 2, 0); if (bb.d > best.d) best = bb;
  let guard = 0;
  while (q.length && guard++ < 4000) {
    const c = pop();
    if (c.d > best.d) best = c;
    if (c.max - best.d <= precision) continue;
    const hh = c.h / 2;
    push(mk(c.x - hh, c.y - hh, hh)); push(mk(c.x + hh, c.y - hh, hh)); push(mk(c.x - hh, c.y + hh, hh)); push(mk(c.x + hh, c.y + hh, hh));
  }
  return [best.x, best.y, Math.max(0, best.d)];
}

// ---------------------------------------------------------------- priority classes (lower = placed first, never moved)
export const PRI = { gate: 0, amenity: 1, selected: 2, road: 3, plot: 4 };
export const priorityOf = (kind) => (kind === 'gate' ? PRI.gate : kind === 'road-out' ? PRI.road : PRI.amenity);

/** distance tier from the camera distance and the site radius: 'far' (overview), 'mid', 'near' */
export function tierOf(dist, R) { return dist > R * 3.4 ? 'far' : dist > R * 1.7 ? 'mid' : 'near'; }

/** axis-aligned rectangles [x0, y0, x1, y1] that were already placed; a candidate fits if it overlaps none (4 px pad) */
export function makePlacer(pad = 4) {
  const placed = [];
  return {
    fits(r) { for (let i = 0; i < placed.length; i++) { const q = placed[i]; if (r[0] - pad < q[2] && r[2] + pad > q[0] && r[1] - pad < q[3] && r[3] + pad > q[1]) return false; } return true; },
    add(r) { placed.push(r); },
    get count() { return placed.length; },
  };
}
