// Tree planning for the 3D viewer (positions only; the viewer draws them).
//  - plot trees: 1 per 100 m2 of plot (MP Bhumi Vikas Rules Rule 67), in the front strip pair beside the gate first, then the rear corners
//  - avenue trees: one side of the road only (S / W kerb first), one per ~7 m, never inside a junction mouth, in front of a plot gate,
//    in front of a site gate or on top of a lamp post
//  - every tree goes through one overlap grid, so no two crowns overlap; the first classes placed (plot, then avenue, then parks) win
import * as GM from './geom.js';

const { inPoly, distToPoly, distToSeg } = GM;

/** spatial hash of placed trees: tryAdd() refuses a tree whose crown would overlap one that is already there */
export function makeTreeGrid(cell = 8) {
  const map = new Map(), key = (i, j) => i * 100003 + j;
  return {
    tryAdd(x, y, r, k = 0.85) {
      const ci = Math.floor(x / cell), cj = Math.floor(y / cell), reach = Math.ceil((r + 4) / cell);
      for (let i = ci - reach; i <= ci + reach; i++) for (let j = cj - reach; j <= cj + reach; j++) {
        const b = map.get(key(i, j)); if (!b) continue;
        for (const t of b) if (Math.hypot(t[0] - x, t[1] - y) < (t[2] + r) * k) return false;
      }
      const kk = key(ci, cj); let b = map.get(kk); if (!b) map.set(kk, b = []); b.push([x, y, r]);
      return true;
    },
    get count() { let n = 0; for (const b of map.values()) n += b.length; return n; },
  };
}
/** footprint radius of a crown of scale s (what the overlap test uses) */
export const crownR = (s, pine = false) => s * (pine ? 0.8 : 1.05);

/** trees a plot must carry: 1 per 100 m2 (at least 1 for a normal plot) */
export const treesForPlot = (area) => (area >= 50 ? Math.max(1, Math.round(area / 100)) : 0);

/**
 * frames: [{p, U, N, u0, u1, n0, n1, pw, pd, sf, ring, house:{um,nm,W,D}|null}] built by the viewer (U = along the front, N = out through the front edge).
 * Returns [{x, y, s, kind:'plot'}] in layout metres.
 */
export function planPlotTrees(frames, rnd) {
  const out = [];
  for (const f of frames) {
    const p = f.p, want = treesForPlot(p.area || f.pw * f.pd); if (!want) continue;
    const { U, N, u0, n0, n1, pw, sf, ring } = f, polyIn = { outer: ring };
    const at = (du, dn) => [U[0] * du + N[0] * dn, U[1] * du + N[1] * dn];
    const inHouse = (du, dn) => { const h = f.house; if (!h) return false; return Math.abs(du - h.um) < h.W / 2 + 0.7 && Math.abs(dn - h.nm) < h.D / 2 + 0.7; };
    const frontN = n1 - Math.max(1.1, Math.min(sf * 0.55, 2.4)), rearN = n0 + 1.2;
    const side = ((p.id || '').length + Math.round(f.u0 * 3)) % 2 ? 1 : 0; // which side gets the only tree of a 1-tree plot
    const slots = [[0.28, frontN], [0.72, frontN], [0.2, rearN], [0.8, rearN], [0.5, rearN], [0.12, (n0 + n1) / 2], [0.88, (n0 + n1) / 2]];
    if (want === 1 && side) { [slots[0], slots[1]] = [slots[1], slots[0]]; }
    let got = 0;
    for (const [fu, dn] of slots) {
      if (got >= want) break;
      const du = u0 + pw * fu, pt = at(du, dn);
      if (!inPoly(pt, polyIn) || distToPoly(pt, polyIn) < 0.8 || inHouse(du, dn)) continue;
      out.push({ x: pt[0], y: pt[1], s: 1.0 + rnd() * 0.45, kind: 'plot' });
      got++;
    }
  }
  return out;
}

/**
 * Avenue trees along the merged road network (net = [{outer, holes}] after the closed/open clean-up the viewer does for the footpath).
 * opts: {lamps:[[x,y]], plotGates:[[x,y]], siteGates:[{xy,width}], spacing, rnd}
 */
export function planAvenue(net, { lamps = [], plotGates = [], siteGates = [], spacing = 7, rnd }) {
  const out = [];
  // junction mouths = reflex corners of the road outline (the kerb turns away from the road): no trees within 9 m
  const junctions = [];
  for (const poly of net) for (const [ri, ring] of [poly.outer, ...(poly.holes || [])].entries()) {
    const n = ring.length, sgn = Math.sign(GM.signedArea(ring)) * (ri === 0 ? 1 : -1); // +1: the road lies on the left of the walking direction
    for (let i = 0; i < n; i++) {
      const a = ring[(i + n - 1) % n], b = ring[i], c = ring[(i + 1) % n];
      const v1x = b[0] - a[0], v1y = b[1] - a[1], v2x = c[0] - b[0], v2y = c[1] - b[1];
      const cross = v1x * v2y - v1y * v2x, l = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
      if (l < 1e-6 || Math.abs(cross) / l < 0.2) continue; // nearly straight
      if (cross * sgn < 0) junctions.push(b); // reflex corner of the road outline = mouth of a side street / junction
    }
  }
  const near = (list, x, y, r) => { for (const q of list) if (Math.abs(q[0] - x) < r && Math.abs(q[1] - y) < r && Math.hypot(q[0] - x, q[1] - y) < r) return true; return false; };
  for (const poly of net) for (const ring of [poly.outer, ...(poly.holes || [])]) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      if (l < 12) continue;
      const ux = dx / l, uy = dy / l;
      let nx = -uy, ny = ux; // inward = into the carriageway side
      if (!inPoly([a[0] + dx / 2 + nx * 0.4, a[1] + dy / 2 + ny * 0.4], poly)) { nx = -nx; ny = -ny; }
      const ox = -nx, oy = -ny; // outward normal (towards the plots)
      if (ox * 0.8 + oy > -0.05) continue; // one side only: the kerb whose plots lie to the south / west
      const m = Math.max(1, Math.floor((l - 8) / spacing));
      const step = (l - 8) / m;
      for (let k = 0; k <= m; k++) {
        const s0 = 4 + k * step;
        for (const sh of [0, 1.3, -1.3, 2.6, -2.6]) {
          const s = s0 + sh; if (s < 3 || s > l - 3) continue;
          const x = a[0] + ux * s + nx * 0.75, y = a[1] + uy * s + ny * 0.75;
          if (near(junctions, x, y, 9)) break;
          if (near(lamps, x, y, 1.8)) continue;
          if (near(plotGates, x, y, 2.1)) continue;
          if (siteGates.some(g => Math.hypot(g.xy[0] - x, g.xy[1] - y) < Math.max(g.width, 9) / 2 + 6)) break;
          out.push({ x, y, s: 1.6 + rnd() * 0.6, kind: 'avenue' }); break;
        }
      }
    }
  }
  return out;
}

export { distToSeg };
