// Layout candidate builder: one call = one style + params -> one Layout (SPEC schema).
// Frame trick: rotate the site so the entry's inward normal is +y; roads/bands are axis-aligned in that frame.
import {
  rotPt, rotPoly, mapPoly, rect, strip, union, diff, inter, interArea, offset,
  inPoly, polyArea, polysArea, ringArea, ringCentroid, polysBBox, bbox, inPolys, splitByArea, compass, dist, ringPerimeter, ensureCCW, minAreaRectAngle,
} from './geometry.js';
import { scoreLayout } from './score.js';
import { simplifyRing } from './shapes.js';
import { pickCourt } from './courts.js';
import { plotEnvelope, roadIndex } from './buildable.js';
import { plotSides, plotShape } from './plotShape.js';
import { PROFILES, reqRoadWidth } from './norms.js';

export const STYLES = {
  grid: {
    name: 'Gridiron', short: 'Regular grid — collector spine, cross streets, even blocks.',
    logic: 'A 18 m collector enters from the gate and runs through the colony. 12 m cross streets are cut at a fixed pitch and horizontal streets separate double-loaded plot bands. This is the most predictable, easiest-to-approve pattern and gives a high count of regular plots.',
    moves: ['Entry collector straight through the site', 'Cross streets every ~6–7 plot widths', 'Back-to-back plot rows between streets', 'Amenities carved from blocks nearest their anchor'],
    tradeoff: 'Most regular and sellable, but monotonous — little hierarchy of space.',
    Lb: 1.0, hRoad: 'street', vEvery: 1,
  },
  spine: {
    name: 'Long Blocks', short: 'Long plot rows between widely spaced cross streets — like an approved reference plan.',
    logic: 'Plot rows run long (about 1.6 times the standard block) before a cross street interrupts them. Fewer cross streets mean less road area and more saleable plots, while every row still opens onto a street connected to the gate.',
    moves: ['Rows of ~18-20 plots between cross streets', 'Fewer junctions, lower road share', 'Every row opens onto a connected street'],
    tradeoff: 'Higher plot yield and lower road share, but longer walks to the nearest cross street.',
    Lb: 1.6, hRoad: 'street', vEvery: 1,
  },
  ring: {
    name: 'Ring Road', short: 'Perimeter loop road around inner blocks.',
    logic: 'A loop road runs just inside the boundary so every part of the colony is reachable from two directions (good for emergency access and phased development). Plots in the outer band face the loop; inner blocks follow the grid.',
    moves: ['12 m ring road inside the boundary belt', 'Outer plots face the ring', 'Inner blocks on a grid'],
    tradeoff: 'Better access and plot frontage on the edge, but extra road area lowers yield.',
    Lb: 1.3, hRoad: 'street', vEvery: 1,
  },
  hub: {
    name: 'Central Park Hub', short: 'Big central park with a loop road; blocks wrap around it.',
    logic: 'The main park is placed at the heart of the colony with a ring road around it, so many plots look onto green. The collector leads from the gate to the park. Blocks fill the remainder.',
    moves: ['Park at the centre', 'Loop road around the park', 'Collector from the gate to the hub'],
    tradeoff: 'Strong place-making and premium park-facing plots; some plots lost to the loop road.',
    Lb: 1.0, hRoad: 'street', vEvery: 1,
  },
  tight: {
    name: 'Compact Lanes', short: 'All 9 m lanes and long blocks — maximum saleable area.',
    logic: 'Every internal street is a 9 m lane and blocks are long. Road area is minimised and more of the site becomes plots; the collector is kept only as wide as needed.',
    moves: ['9 m lanes everywhere', 'Long blocks, few cross lanes', 'Lowest road economy cost'],
    tradeoff: 'Dense and efficient but tighter streets — check against local fire/utility norms.',
    Lb: 0.85, hRoad: 'lane', vEvery: 1,
  },
  greenspine: {
    name: 'Green Boulevard', short: 'Entry boulevard with a landscaped median running through the colony.',
    logic: 'The entry road becomes a boulevard: two 9 m carriageways with an 8 m green median. It gives the colony an address and a linear green corridor, with grid streets branching from it.',
    moves: ['Landscaped median along the collector', 'Two carriageways', 'Grid streets off the boulevard'],
    tradeoff: 'Strong identity and green, at the cost of extra road width.',
    Lb: 1.0, hRoad: 'street', vEvery: 1,
  },
};

import { reclaimLand, gateKeepClear } from './reclaim.js';
const R = (v, n = 2) => +v.toFixed(n);
const isUT = k => k === 'utility' || k === 'substation'; // STP and electrical substation: fenced compounds, nothing builds against them
const unionAll = list => { const f = list.flat(); return f.length ? union(f) : []; }; // one Clipper call, not a chain of pairwise unions

/** the true bearing of the drawing's up direction, when north is known and Vastu is followed; otherwise null */
export const contextRoads = (brief) => (brief.context || brief.site?.context)?.roads || null;
export const gateNorth = (brief) => (brief.northConfirmed && brief.options?.preferEastFacing !== false ? +brief.northDeg || 0 : null);

/** Vastu order for the main gate: a side facing north first, then north-east to east, then the rest. */
function gateRank(a, b, north) {
  const bearing = ((90 - Math.atan2(-(b[0] - a[0]), b[1] - a[1]) * 180 / Math.PI + north) % 360 + 360) % 360; // of the outward normal (CCW ring)
  return bearing >= 315 || bearing <= 45 ? 0 : bearing <= 112.5 ? 1 : 2;
}

/** Stretches of the boundary that run along one known public road: its width, the edges and their total length. */
function roadFrontages(o, roadSideEdges, roads) {
  const n = o.length, beside = new Array(n).fill(-1);
  const nearest = (p, path) => { let best = { d: Infinity, tx: 0, ty: 0 }; for (let i = 0; i + 1 < path.length; i++) { const a = path[i], b = path[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy; if (l2 < 0.01) continue; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)), d = Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t); if (d < best.d) best = { d, tx: dx / Math.sqrt(l2), ty: dy / Math.sqrt(l2) }; } return best; };
  for (const i of roadSideEdges) {
    if (i < 0 || i >= n) continue;
    const a = o[i], b = o[(i + 1) % n], l = dist(a, b) || 1, mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let bd = Infinity;
    roads.forEach((r, k) => { const m = nearest(mid, r.path); if (m.d <= Math.max(r.width, 15) + 12 && Math.abs(m.tx * (b[0] - a[0]) / l + m.ty * (b[1] - a[1]) / l) >= 0.8 && m.d < bd) { bd = m.d; beside[i] = k; } });
  }
  const start = Math.max(0, beside.findIndex((k, i) => k !== beside[(i + n - 1) % n])), runs = [];
  for (let c = 0; c < n;) {
    const k = beside[(start + c) % n], edges = [];
    while (c < n && beside[(start + c) % n] === k) edges.push((start + c++) % n);
    if (k >= 0) runs.push({ width: +roads[k].width || 0, edges, len: edges.reduce((t, i) => t + dist(o[i], o[(i + 1) % n]), 0) });
  }
  return runs.filter((r) => r.len >= 14);
}

/** The main gate belongs on the main road: among the roads the site touches, the widest ones (within 15 %) count; Vastu decides between
 *  them, then the longer frontage. The gate stands at the middle of that frontage. null when no road width is known. */
function mainRoadEntry(o, roadSideEdges, roads, north) {
  const runs = roadFrontages(o, roadSideEdges, roads); if (!runs.length) return null;
  const widest = Math.max(...runs.map((r) => r.width)), n = o.length;
  const rank = (r) => (north === null ? 0 : gateRank(o[r.edges[0]], o[(r.edges[r.edges.length - 1] + 1) % n], north));
  const best = runs.filter((r) => r.width >= 0.85 * widest).sort((a, b) => rank(a) - rank(b) || b.len - a.len)[0];
  let left = best.len / 2;
  for (const i of best.edges) { const l = dist(o[i], o[(i + 1) % n]); if (left <= l) return { edge: i, t: Math.max(0.05, Math.min(0.95, left / (l || 1))) }; left -= l; }
  return null;
}

export function pickEntry(site, entry, roadSideEdges = [], north = null, roads = null) {
  const o = site.outer, n = o.length;
  let edge, t;
  const onMain = roads?.length ? mainRoadEntry(o, roadSideEdges, roads, north) : null;
  if (entry && Number.isInteger(entry.edge) && entry.edge >= 0 && entry.edge < n) { edge = entry.edge; t = entry.t ?? 0.5; }
  else if (onMain) { edge = onMain.edge; t = onMain.t; }
  else {
    let cand = roadSideEdges.filter(i => i >= 0 && i < n);
    if (!cand.length) cand = o.map((_, i) => i);
    if (north !== null) { // only sides long enough to carry a gate take part; none facing north or east keeps the longest side
      const wide = cand.filter(i => dist(o[i], o[(i + 1) % n]) >= 14).map(i => [i, gateRank(o[i], o[(i + 1) % n], north)]), best = Math.min(2, ...wide.map(w => w[1]));
      if (best < 2) cand = wide.filter(w => w[1] === best).map(w => w[0]);
    }
    edge = cand.reduce((b, i) => dist(o[i], o[(i + 1) % n]) > dist(o[b], o[(b + 1) % n]) ? i : b, cand[0]);
    t = 0.5;
  }
  const a = o[edge], b = o[(edge + 1) % n];
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
  return { edge, t, xy: [a[0] + dx * t, a[1] + dy * t], normal: [-dy / l, dx / l] }; // CCW ring: interior is on the left
}

/** Extra gates (colonies have more than one). User-placed gates win; otherwise gates are spread along the boundary,
 *  preferring sides marked as public road, each as far as possible from the gates already chosen. */
function pickExtraGates(site, D, first, count, roadSideEdges = [], userEntries = [], snap = (v) => v) {
  const o = site.outer, n = o.length, out = [];
  const mk = (edge, t) => { const a = o[edge], b = o[(edge + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return { edge, t, xy: [a[0] + dx * t, a[1] + dy * t], normal: [-dy / l, dx / l], user: false }; };
  for (const e of userEntries) if (out.length < count - 1 && Number.isInteger(e.edge) && e.edge >= 0 && e.edge < n) out.push({ ...mk(e.edge, e.t ?? 0.5), user: true });
  const prefer = roadSideEdges.filter(i => i >= 0 && i < n);
  const taken = () => [first.xy, ...out.map(g => g.xy)];
  while (out.length < count - 1) {
    let best = null;
    for (let i = 0; i < n; i++) {
      const l = dist(o[i], o[(i + 1) % n]); if (l < 18) continue;
      for (let t = 0.12; t <= 0.88; t += Math.min(0.1, 9 / l)) {
        const g = mk(i, t), sd = snap(g.normal), q = [g.xy[0] + sd[0] * 10, g.xy[1] + sd[1] * 10];
        if (sd[0] * g.normal[0] + sd[1] * g.normal[1] < 0.6) continue; // the gate road must run roughly square to the boundary
        if (!inPolys(q, D)) continue;
        const dmin = Math.min(...taken().map(p => dist(p, g.xy)));
        const sc = dmin * (prefer.length ? (prefer.includes(i) ? 1.6 : 0.6) : 1);
        if (dmin > 45 && (!best || sc > best.sc)) best = { sc, g };
      }
    }
    if (!best) break;
    out.push(best.g);
  }
  return out;
}

function pickType(types, placed) {
  const tot = types.reduce((s, t) => s + t.share * t.w * t.d, 0);
  const sum = types.reduce((s, t) => s + (placed[t.id] || 0), 0) || 1;
  let best = types[0], bd = -Infinity;
  for (const t of types) { const d = (t.share * t.w * t.d) / tot - (placed[t.id] || 0) / sum; if (d > bd) { bd = d; best = t; } }
  return best;
}

/** Build y-bands (rows of plots) from y0..y1. */
function buildBands(D, bb, types, sw, opt) {
  const [xmin, ymin, xmax, ymax] = bb;
  const placed = {}, bands = [], streets = [];
  const est = (a, b, t) => { placed[t.id] = (placed[t.id] || 0) + polysArea(inter(D, [rect(xmin, a, xmax, b)])) * 0.85; };
  const dmin = Math.min(...types.map(t => t.d));
  let cur = ymin;
  let t = pickType(types, placed);
  if (opt.startSingle) { bands.push({ y0: cur, y1: cur + t.d, type: t, rows: [{ y0: cur, y1: cur + t.d, face: 1 }] }); est(cur, cur + t.d, t); cur += t.d; }
  else { bands.push({ y0: cur, y1: cur + 2 * t.d, type: t, rows: [{ y0: cur, y1: cur + t.d, face: -1 }, { y0: cur + t.d, y1: cur + 2 * t.d, face: 1 }] }); est(cur, cur + 2 * t.d, t); cur += 2 * t.d; }
  for (let guard = 0; guard < 40; guard++) {
    const rem = ymax - cur;
    const tn = pickType(types, placed);
    if (rem >= sw + 2 * tn.d) {
      streets.push([cur, cur + sw]); cur += sw;
      bands.push({ y0: cur, y1: cur + 2 * tn.d, type: tn, rows: [{ y0: cur, y1: cur + tn.d, face: -1 }, { y0: cur + tn.d, y1: cur + 2 * tn.d, face: 1 }] });
      est(cur, cur + 2 * tn.d, tn); cur += 2 * tn.d;
    } else if (rem >= sw + 0.8 * dmin) {
      const fit = types.filter(x => x.d <= rem - sw + 1e-6).sort((a, b) => b.d - a.d)[0] || types.slice().sort((a, b) => a.d - b.d)[0];
      const dd = Math.min(rem - sw, fit.d * 1.18);
      streets.push([cur, cur + sw]); cur += sw;
      bands.push({ y0: cur, y1: cur + dd, type: fit, rows: [{ y0: cur, y1: cur + dd, face: -1 }] });
      est(cur, cur + dd, fit); cur += dd;
      break;
    } else break;
  }
  { // absorb the remaining slack by deepening plots (<= 18 %)
    const rem = ymax - cur, tot = bands.reduce((a, b) => a + (b.y1 - b.y0), 0);
    if (rem > 0.5 && tot > 0 && !opt.exact) {
      const k = 1 + Math.min(0.18, rem / tot); let c = ymin;
      bands.forEach((b, i) => {
        if (i > 0) { const st = streets[i - 1]; st[0] = c; st[1] = c + sw; c += sw; }
        const dep = (b.y1 - b.y0) * k, n = b.rows.length;
        b.rows = b.rows.map((r, j) => ({ y0: c + j * dep / n, y1: c + (j + 1) * dep / n, face: r.face }));
        b.y0 = c; b.y1 = c + dep; c += dep;
      });
    }
  }
  if (opt.fromTop) { // mirror the whole sequence
    const m = ymin + ymax; const f = (a, b) => [m - b, m - a];
    for (const b of bands) { [b.y0, b.y1] = f(b.y0, b.y1); b.rows = b.rows.map(r => { const [a, c] = f(r.y0, r.y1); return { y0: a, y1: c, face: -r.face }; }); }
    for (const s of streets) { const [a, c] = f(s[0], s[1]); s[0] = a; s[1] = c; }
  }
  return { bands, streets };
}

function carve(free, need, anchor, roads = null, minDim = 6, single = false) {
  // Cut an amenity site out of the free blocks. Every candidate cut (block x axis x side) is scored:
  // it must touch a road (access), keep a minimum width (no slivers) and lie close to the preferred anchor.
  const touches = (ps) => !roads || interArea(offset(ps, 0.8), roads) > 0.5;
  const thick = (ps) => { for (let t = minDim; t >= 2; t -= 1) if (offset(ps, -t / 2).length) return t; return 0; };
  const cut = []; let rest = free.slice(), got = 0;
  need = Math.min(need, polysArea(free) * 0.9);
  for (let g = 0; g < 6 && got < need * 0.97 && rest.length; g++) {
    const rn = need - got;
    const blocks = rest.map((p, i) => ({ p, i, a: polyArea(p), c: ringCentroid(p.outer) })).filter(x => x.a > 4);
    if (!blocks.length) break;
    let best = null;
    for (const bk of blocks) {
      const opts = [];
      if (bk.a <= rn * 1.08) opts.push([[bk.p], []]);
      else for (const axis of [0, 1]) for (const hi of [false, true]) opts.push(splitByArea([bk.p], rn, axis, hi));
      for (const [cp, rp] of opts) {
        const ca = polysArea(cp); if (ca < Math.min(rn, 20) * 0.5) continue;
        const cc = ringCentroid(cp[0].outer);
        const ok = touches(cp), th = thick(cp);
        let sc = dist(cc, anchor) + (ok ? 0 : 1e5) + (th >= minDim ? 0 : (minDim - th) * 80) + Math.abs(ca - rn) * 0.5 + (ca < rn * 0.6 ? 400 : 0);
        if (!best || sc < best.sc) best = { sc, cp, rp, bk, ok, th };
      }
    }
    if (!best) break;
    rest.splice(rest.indexOf(best.bk.p), 1);
    cut.push(...best.cp); got += polysArea(best.cp); rest.push(...best.rp);
    if (!best.ok) cut.noRoad = true;
    if (single) break; // one amenity = one contiguous site (never split across a road)
  }
  return { cut, rest };
}

/** Remove zero-width spikes (out-and-back edges), repeated and collinear points from a ring. Merging thin slivers into a plot used to leave such hairs:
 *  they drew as stray lines in the selection outline and made the plot look "cut". */
function cleanRing(ring, tol = 0.06) {
  let r = ring.map(p => [p[0], p[1]]), guard = 0, changed = true;
  while (changed && r.length > 3 && guard++ < 200) {
    changed = false;
    for (let i = 0; i < r.length && !changed; i++) {
      const n = r.length, a = r[(i + n - 1) % n], b = r[i], c = r[(i + 1) % n];
      if (Math.hypot(b[0] - c[0], b[1] - c[1]) < tol) { r.splice(i, 1); changed = true; continue; }
      const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]], l1 = Math.hypot(...v1), l2 = Math.hypot(...v2);
      if (l1 < tol) { r.splice(i, 1); changed = true; continue; }
      const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (l1 * l2);
      if (cos > 0.9986) { r.splice(i, 1); changed = true; continue; }                      // spike: both edges run the same way (angle < 3 deg)
      if (cos < -0.99999 && Math.abs(v1[0] * v2[1] - v1[1] * v2[0]) / Math.max(l1, l2) < tol) { r.splice(i, 1); changed = true; } // collinear
    }
  }
  return r;
}

/** Final shape pass: every plot / amenity / green ring loses its hairs; a plot that has a thin tail (narrower than the minimum frontage) is cut back to its
 *  usable body, and the cut-off land goes back to the layout as open green. Nothing is left as a needle that is "part of" a plot. */
function sanitizeShapes(L, minW) {
  const R2 = v => +v.toFixed(2);
  const fix = (poly) => { const outer = cleanRing(poly.outer).map(q => [R2(q[0]), R2(q[1])]); return { ...poly, outer: outer.length >= 3 ? outer : poly.outer }; };
  L.amenities.forEach(a => { a.polygon = fix(a.polygon); });
  L.greens.forEach(g => { g.polygon = fix(g.polygon); });
  const rr = Math.max(1, minW / 2 - 0.05), cuts = [];
  const solids = [...L.roads.map(r => r.polygon), ...L.amenities.map(a => a.polygon)].map(q => ({ q, bb: bbox(q.outer) }));
  for (const p of L.plots) {
    const ring = cleanRing(p.outer).map(q => [R2(q[0]), R2(q[1])]);
    let parts = union([{ outer: ring }], []).sort((a, b) => polyArea(b) - polyArea(a));
    if (!parts.length) continue;
    let main = parts[0]; const extra = parts.slice(1);
    { // whatever of the plot lies on a road or an amenity is cut off again (normalising a ring must never grow it over them)
      const b0 = bbox(main.outer), near = solids.filter(o => !(o.bb[0] > b0[2] + 0.5 || o.bb[2] < b0[0] - 0.5 || o.bb[1] > b0[3] + 0.5 || o.bb[3] < b0[1] - 0.5)).map(o => o.q);
      if (near.length && interArea([main], near) > 0.05) { const rest = diff([main], near).sort((a, b) => polyArea(b) - polyArea(a)); if (rest.length) { main = rest[0]; extra.push(...rest.slice(1)); } }
    }
    const thin = diff([main], offset(offset([main], -rr), rr)).filter(q => polyArea(q) >= 1.2);
    if (thin.length) { const rest = diff([main], thin).sort((a, b) => polyArea(b) - polyArea(a)); if (rest.length) { main = rest[0]; extra.push(...rest.slice(1), ...thin); } }
    p.outer = cleanRing(main.outer).map(q => [R2(q[0]), R2(q[1])]);
    p.area = R(polyArea({ outer: p.outer }), 1);
    extra.filter(q => polyArea(q) >= 1.5).forEach(q => cuts.push(q));
    if (extra.length || thin.length) { p.flags = p.flags || []; if (!p.flags.includes('edge')) p.flags.push('edge'); }
  }
  // scraps under 10 m2 are not worth showing as a garden: they stay in the land budget as unshown margin ('buffer'), larger ones are open green
  cuts.forEach((q, i) => L.greens.push({ id: 'G-C' + (i + 1), kind: polyArea(q) < 10 ? 'buffer' : 'leftover', accessible: true, area: R(polyArea(q), 1), polygon: { outer: cleanRing(q.outer).map(v => [R2(v[0]), R2(v[1])]), holes: [] }, note: 'Thin tail cut off a plot (narrower than the minimum frontage)' }));
}

/** Merge a land piece into a plot when the result is still one tidy plot (one solid shape, few corners, no needles, not oversized). Returns the new ring or null. */
function plotPlusPiece(p, frag, extraMax = 2.2) {
  const u = union([{ outer: p.outer }], [frag]); if (u.length !== 1 || (u[0].holes || []).length) return null;
  let ring = cleanRing(u[0].outer, 0.05);
  { const s = simplifyRing(ring, 0.2); if (s.length < ring.length && polysArea(diff([{ outer: s }], [u[0]])) < 0.05) ring = s; } // fewer corners, but never a corner pushed out over a road or the boundary
  if (ring.length > 12) return null;
  const poly = { outer: ring }, A = polyArea(poly);
  if (A > Math.min(450, Math.max(extraMax * (p.planned || p.area), p.area + 25))) return null;
  const open = offset(offset([poly], -0.7), 0.7); if (A - polysArea(open) > Math.max(1.5, 0.04 * A)) return null;
  return ring.map(q => [R(q[0]), R(q[1])]);
}

/** Open space has to look designed, not left over. (1) A garden gives its thin wedges and corners to the plot that touches them, so the plot edge runs
 *  straight along the road and the garden keeps a clean, compact shape (as long as the open-space minimum still holds). (2) A plot or a pair of plots that
 *  sits alone inside a garden is part of the garden. (3) Gardens that touch each other are one garden, not several pieces. */
function tidyOpenSpace(L, needOpen, dropLone = true) {
  const openNow = () => L.amenities.filter(a => a.kind === 'park').reduce((t, a) => t + polyArea(a.polygon), 0) + L.greens.filter(g => g.kind !== 'buffer' && g.accessible !== false).reduce((t, g) => t + polyArea(g.polygon), 0);
  const setPoly = (it, poly) => { it.polygon = { outer: poly.outer.map(q => [R(q[0]), R(q[1])]), holes: [] }; it.area = R(polyArea(poly), 1); };
  const touch = (A, B, d = 0.5) => interArea(offset(A, d), B);
  const asPlotPoly = p => [{ outer: p.outer, holes: [] }];
  // (2) lone plots / pairs inside open space
  for (let pass = 0; pass < (dropLone ? 2 : 0); pass++) { // (not when the brief asks for an exact plot count)
    const n = L.plots.length, adj = L.plots.map(() => []);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const a = L.plots[i], b = L.plots[j]; if (touch(asPlotPoly(a), asPlotPoly(b), 1.6) > 1.2) { adj[i].push(j); adj[j].push(i); } }
    const seen = new Array(n).fill(false), openPolys = [...L.amenities.filter(a => a.kind === 'park').map(a => a.polygon), ...L.greens.filter(g => g.kind !== 'buffer').map(g => g.polygon)];
    const kill = new Set();
    for (let i = 0; i < n; i++) {
      if (seen[i]) continue; const comp = [], st = [i]; seen[i] = true;
      while (st.length) { const k = st.pop(); comp.push(k); adj[k].forEach(m => { if (!seen[m]) { seen[m] = true; st.push(m); } }); }
      if (comp.length > 2) continue;
      const cu = union(comp.map(k => ({ outer: L.plots[k].outer, holes: [] })), []); if (!cu.length) continue;
      const per = cu.reduce((t, q) => t + ringPerimeter(q.outer), 0), gl = touch(cu, openPolys, 0.8) / 0.8;
      if (gl / per >= 0.6) comp.forEach(k => kill.add(k));
    }
    if (!kill.size) break;
    kill.forEach(k => { const p = L.plots[k]; L.greens.push({ id: 'G-L' + (L.greens.length + 1), kind: 'leftover', accessible: true, area: p.area, polygon: { outer: p.outer, holes: [] }, note: 'Land of a plot that stood alone inside open space' }); });
    L.plots = L.plots.filter((_, k) => !kill.has(k));
  }
  // (1) gardens give wedges to the touching plots
  const items = [...L.amenities.filter(a => a.kind === 'park' && a.pocket), ...L.greens.filter(g => g.kind === 'leftover' || g.kind === 'strip')];
  for (const it of items) {
    let poly = it.polygon; if ((poly.holes || []).length) continue;
    for (let rep = 0; rep < 3; rep++) {
      const core = offset(offset([poly], -4), 4); if (!core.length) break;
      const frags = diff([poly], core).filter(f => polyArea(f) >= 3).sort((a, b) => polyArea(b) - polyArea(a));
      let did = false;
      for (const f of frags) {
        if (openNow() - polyArea(f) < needOpen) continue;
        const rest = diff([poly], [f]).filter(q => polyArea(q) > 1); if (rest.length !== 1 || (rest[0].holes || []).length) continue;
        const cands = L.plots.map(p => ({ p, c: touch([f], asPlotPoly(p), 0.4) })).filter(x => x.c > 0.25).sort((a, b) => b.c - a.c);
        for (const { p } of cands) { const ring = plotPlusPiece(p, f); if (!ring) continue; p.outer = ring; p.area = R(polyArea({ outer: ring }), 1); if (!(p.flags || []).includes('edge')) (p.flags = p.flags || []).push('edge'); poly = rest[0]; setPoly(it, poly); did = true; break; }
      }
      if (!did) break;
    }
  }
  // (3) touching gardens become one garden
  for (let guard = 0; guard < 6; guard++) {
    const gs = [...L.amenities.filter(a => a.kind === 'park').map(a => ({ it: a, am: true })), ...L.greens.filter(g => g.kind !== 'buffer').map(g => ({ it: g, am: false }))];
    let merged = false;
    for (let i = 0; i < gs.length && !merged; i++) for (let j = i + 1; j < gs.length && !merged; j++) {
      const a = gs[i], b = gs[j]; if (touch([a.it.polygon], [b.it.polygon], 0.3) < 0.6) continue;
      { const thick = (g) => polysArea(offset(offset([g.polygon], -1.6), 1.6)) >= 0.7 * polyArea(g.polygon); if (!thick(a.it) && !a.am || !thick(b.it) && !b.am) continue; } // a thin strip is not merged into a garden: it would become a tail of it
      const u = union([a.it.polygon], [b.it.polygon]); if (u.length !== 1 || (u[0].holes || []).length) continue;
      const host = a.am ? a : b.am ? b : (polyArea(a.it.polygon) >= polyArea(b.it.polygon) ? a : b), gone = host === a ? b : a;
      setPoly(host.it, u[0]);
      if (host.am) host.it.anchor = ringCentroid(host.it.polygon.outer).map(v => R(v));
      if (gone.am) L.amenities = L.amenities.filter(x => x !== gone.it); else L.greens = L.greens.filter(x => x !== gone.it);
      merged = true;
    }
    if (!merged) break;
  }
  // (3b) no garden has tails: parts thinner than 4 m are cut off; a plot beside them takes them when that stays tidy, otherwise they are unshown margin
  {
    const gs2 = [...L.amenities.filter(a => a.kind === 'park'), ...L.greens.filter(g => g.kind !== 'buffer')];
    for (const it of gs2) {
      if (it.entrance) continue;
      const poly = it.polygon; if ((poly.holes || []).length) continue;
      const core = offset(offset([poly], -2), 2).sort((a, b) => polyArea(b) - polyArea(a));
      if (!core.length) { // the whole piece is a thin strip: it belongs to the plots beside it (largest contact first), never stays as a left-over green
        if (!L.greens.includes(it) || (it.kind !== 'leftover' && it.kind !== 'strip')) continue;
        if (!offset([poly], -0.6).length) { it.kind = 'buffer'; continue; } // a hair-line gap (under 1.2 m wide) between a row and its road is survey slack, not a garden
        const cands = L.plots.map(p => ({ p, c: touch([poly], asPlotPoly(p), 0.4) })).filter(x => x.c > 0.25).sort((a, b) => b.c - a.c);
        for (const { p } of cands) { const ring = plotPlusPiece(p, poly, 3.5); if (!ring) continue; p.outer = ring; p.area = R(polyArea({ outer: ring }), 1); if (!(p.flags || []).includes('edge')) (p.flags = p.flags || []).push('edge'); it.merged = true; break; }
        continue;
      }
      const tails = diff([poly], [core[0]]).filter(f => polyArea(f) >= 1); if (!tails.length) continue;
      const tot = tails.reduce((t, f) => t + polyArea(f), 0);
      if (openNow() - tot < needOpen / 1.08 * 1.01) continue; // thin strips are hardly usable open space: only the legal minimum is protected
      it.polygon = { outer: core[0].outer.map(q => [R(q[0]), R(q[1])]), holes: [] }; it.area = R(polyArea(core[0]), 1);
      for (const f of tails) {
        let done = false;
        const cands = L.plots.map(p => ({ p, c: touch([f], asPlotPoly(p), 0.4) })).filter(x => x.c > 0.25).sort((a, b) => b.c - a.c);
        for (const { p } of cands) { const ring = plotPlusPiece(p, f); if (!ring) continue; p.outer = ring; p.area = R(polyArea({ outer: ring }), 1); if (!(p.flags || []).includes('edge')) (p.flags = p.flags || []).push('edge'); done = true; break; }
        if (!done) L.greens.push({ id: 'G-T' + (L.greens.length + 1), kind: 'buffer', area: R(polyArea(f), 1), polygon: { outer: f.outer.map(q => [R(q[0]), R(q[1])]), holes: [] } });
      }
    }
  }
  L.greens = L.greens.filter(g => !g.merged);
  // (4) a left-over green that is big, compact and fronts a road is a garden in its own right: it becomes a named, planted garden and counts as open space
  const roadU = union(L.roads.map(r => r.polygon), []);
  let n = L.amenities.filter(a => a.kind === 'park').length;
  const utZone = offset(L.amenities.filter(a => isUT(a.kind)).map(a => a.polygon), 3); // no garden is made next to an STP / substation compound
  for (const g of L.greens.filter(x => x.kind === 'leftover' || x.kind === 'strip')) {
    const a = polyArea(g.polygon), bb = bbox(g.polygon.outer), frontage = interArea(offset([g.polygon], 0.8), roadU) / 0.8;
    if (utZone.length && interArea([g.polygon], utZone) > 0.3) continue;
    if (a < 200 || Math.min(bb[2] - bb[0], bb[3] - bb[1]) < 9 || !offset([g.polygon], -4.5).length || frontage < 10) continue;
    n++; L.amenities.push({ id: 'park-' + n, kind: 'park', name: 'Garden ' + n, polygon: g.polygon, area: R(a, 1), anchor: ringCentroid(g.polygon.outer).map(v => R(v)), pocket: true }); g.merged = true;
  }
  L.greens = L.greens.filter(g => !g.merged);
}

/** No garden is a wedge and no land is left as a meaningless gap. (1) A garden keeps only its part that is at least 9 m wide everywhere; the tails go back to
 *  the layout as left-over land, and a "garden" that has no such part is not a garden at all. (2) Left-over land is shared out among the plots that touch it
 *  (each takes the part nearest to it, so plot edges stay straight and plots only grow); what no plot can take tidily stays as left-over land and is reported. */
function dissolveLeftovers(L, floorOpen) {
  const R2 = v => +v.toFixed(2), tidy = ring => ring.map(q => [R2(q[0]), R2(q[1])]);
  const openNow = () => L.amenities.filter(a => a.kind === 'park').reduce((t, a) => t + polyArea(a.polygon), 0) + L.greens.filter(g => g.kind === 'pocket' || g.kind === 'strip').reduce((t, g) => t + polyArea(g.polygon), 0);
  let gid = 0; const addLeft = (poly, note) => { const a = polyArea(poly); if (a < 1) return; L.greens.push({ id: 'G-D' + (++gid), kind: a < 10 ? 'buffer' : 'leftover', accessible: true, area: R(a, 1), polygon: { outer: tidy(cleanRing(poly.outer)), holes: [] }, note }); };
  const roadAll = union(L.roads.map(r => r.polygon), []);
  // (1) wedge-shaped gardens
  for (const a of L.amenities.filter(x => x.kind === 'park' && !x.entrance)) {
    const A = polyArea(a.polygon); if ((a.polygon.holes || []).length) continue;
    const core = offset(offset([a.polygon], -4.5), 4.5).sort((x, y) => polyArea(y) - polyArea(x))[0];
    const cA = core ? polyArea(core) : 0; if (cA >= 0.78 * A) continue;
    const keep = cA >= 100 ? cA : 0, lose = A - keep;
    if (openNow() - lose < floorOpen) continue;
    if (keep && interArea(offset([core], 0.8), roadAll) < 0.5) continue; // a garden must still touch a road after it is trimmed
    const tails = diff([a.polygon], keep ? [core] : []);
    if (keep) { a.polygon = { outer: tidy(core.outer), holes: [] }; a.area = R(keep, 1); a.anchor = ringCentroid(core.outer).map(v => R(v)); } else L.amenities = L.amenities.filter(x => x !== a);
    tails.forEach(t => addLeft(t, 'Tail of a garden (narrower than 9 m)'));
  }
  // (2) left-over land goes to the touching plots
  const asP = p => [{ outer: p.outer, holes: [] }];
  const bboxNear = (ring, bb, m) => { const b2 = bbox(ring); return !(b2[0] > bb[2] + m || b2[2] < bb[0] - m || b2[1] > bb[3] + m || b2[3] < bb[1] - m); };
  const obstacles = [...L.roads.map(r => r.polygon), ...L.amenities.map(a => a.polygon)];
  const accept = (p, frags) => { // frags: the pieces of land offered to the plot (they need not touch each other, only the plot)
    // the piece may stop a few cm short of the plot (survey rounding): it is closed up by 5 cm and whatever of that touches another plot / road / amenity is cut away again
    const bbs = frags.map(f => bbox(f.outer)), bb = [Math.min(...bbs.map(b => b[0])), Math.min(...bbs.map(b => b[1])), Math.max(...bbs.map(b => b[2])), Math.max(...bbs.map(b => b[3]))], others = [...L.plots.filter(q => q !== p && bboxNear(q.outer, bb, 2)).map(q => ({ outer: q.outer })), ...obstacles.filter(o => bboxNear(o.outer, bb, 2))];
    let u = union(asP(p), offset(frags, 0.05)); if (others.length) u = diff(u, others);
    u = u.filter(q => polyArea(q) > 1).sort((x, y) => polyArea(y) - polyArea(x)); if (!u.length || (u[0].holes || []).length) return null;
    if (u.length > 1 && polyArea(u[1]) > 0.5) return null;
    let ring = cleanRing(u[0].outer, 0.05);
    for (const tol of [0.2, 0.4, 0.7]) { if (ring.length <= 8) break; const sm = simplifyRing(ring, tol); if (sm.length >= ring.length) continue; if (polysArea(diff([{ outer: sm }], [u[0]])) < 0.04 && polysArea(diff([u[0]], [{ outer: sm }])) < 0.012 * polyArea(u[0]) + 0.3) ring = sm; }
    if (ring.length > 16) return null;
    if (reflexCount(ring) > Math.max(1, reflexCount(p.outer))) return null; // no steps or teeth in the grown outline
    const poly = { outer: ring }, A = polyArea(poly);
    if (A > Math.min(750, Math.max(3 * (p.planned || p.area), p.area + 130))) return null;
    if (A - polysArea(offset(offset([poly], -0.7), 0.7)) > Math.max(3, 0.08 * A)) return null;
    return ring.map(q => [R(q[0]), R(q[1])]);
  };
  const touched = new Set();
  for (const g of L.greens.filter(x => x.kind === 'leftover')) {
    let rem = [g.polygon]; const claim = new Map();
    { // land touching the STP joins its fenced compound (nothing else is allowed to sit next to it)
      const stp = L.amenities.filter(x => isUT(x.kind)).find(x => interArea(offset([g.polygon], 0.4), [x.polygon]) > 0.3);
      if (stp && interArea(offset([g.polygon], 0.4), [stp.polygon]) > 0.3) { const u = union([stp.polygon], [g.polygon]); if (u.length === 1 && !(u[0].holes || []).length && polyArea(u[0]) - polyArea(stp.polygon) < 260) { stp.polygon = { outer: tidy(cleanRing(u[0].outer)), holes: [] }; stp.area = R(polyArea(u[0]), 1); g.merged = true; continue; } }
    }
    { // land that touches a garden (and more of it than any plot) is simply part of that garden: a plot that stood alone in a garden gives its land back to it
      const nb = offset([g.polygon], 0.5), pk = L.amenities.filter(x => x.kind === 'park');
      const best = pk.map(x => ({ x, c: interArea(nb, [x.polygon]) })).filter(t => t.c / 0.5 >= 5).sort((u, v) => v.c - u.c)[0];
      if (best) {
        const plotC = L.plots.reduce((t, p) => t + interArea(nb, asP(p)), 0);
        if (best.c >= plotC) {
          const u = union([best.x.polygon], [g.polygon]);
          if (u.length === 1 && !(u[0].holes || []).length && u[0].outer.length <= 40) { best.x.polygon = { outer: tidy(cleanRing(u[0].outer)), holes: [] }; best.x.area = R(polyArea(best.x.polygon), 1); g.merged = true; continue; }
        }
      }
    }
    const near = L.plots.filter(p => interArea(offset([g.polygon], 0.5), asP(p)) > 0.2); if (!near.length) continue;
    const frames = near.map(p => { // each plot grows straight: backwards (deeper) or sideways, never in a blob
      const fe = p.frontEdge && p.frontEdge.length >= 2 ? p.frontEdge : [p.outer[0], p.outer[1]];
      let vx = fe[1][0] - fe[0][0], vy = fe[1][1] - fe[0][1]; const vl = Math.hypot(vx, vy) || 1; vx /= vl; vy /= vl;
      const c = ringCentroid(p.outer); let nx = -vy, ny = vx; if (nx * (c[0] - fe[0][0]) + ny * (c[1] - fe[0][1]) < 0) { nx = -nx; ny = -ny; }
      let v0 = 1e9, v1 = -1e9, s0 = 1e9, s1 = -1e9;
      for (const q of p.outer) { const tv = q[0] * vx + q[1] * vy, ts = q[0] * nx + q[1] * ny; v0 = Math.min(v0, tv); v1 = Math.max(v1, tv); s0 = Math.min(s0, ts); s1 = Math.max(s1, ts); }
      const box = (a0, a1, b0, b1) => ({ outer: [[a0, b0], [a1, b0], [a1, b1], [a0, b1]].map(([tv, ts]) => [vx * tv + nx * ts, vy * tv + ny * ts]), holes: [] });
      return { p, ext: d => [box(v0 + 0.8, v1 - 0.8, s1 - 1, s1 + d), box(v0 - d, v0 + 1, s0 + 0.8, s1 - 0.8), box(v1 - 1, v1 + d, s0 + 0.8, s1 - 0.8)] };
    });
    for (const d of [2, 4, 7, 11, 16, 24, 40]) {
      for (const fr of frames) { const reg = inter(rem, fr.ext(d)); if (polysArea(reg) < 0.5) continue; claim.set(fr.p, (claim.get(fr.p) || []).concat(reg)); rem = diff(rem, reg); }
      if (polysArea(rem) < 0.5) break;
    }
    const back = [];
    for (const [p, regs] of claim) {
      const ring = accept(p, regs);
      if (!ring) { back.push(...regs); continue; }
      p.outer = ring; p.area = R(polyArea({ outer: ring }), 1); if (!(p.flags || []).includes('edge')) (p.flags = p.flags || []).push('edge'); touched.add(p);
    }
    const left = [...rem, ...back].filter(q => polyArea(q) >= 1);
    g.merged = true; left.forEach(q => addLeft(q, g.note || 'Left-over land'));
  }
  // a grown plot must not end up on a road, an amenity or a neighbouring plot (a few cm of rounding): whatever of it lies there is cut off again
  for (const p of touched) {
    const bb = bbox(p.outer), others = [...L.plots.filter(q => q !== p && bboxNear(q.outer, bb, 1)).map(q => ({ outer: q.outer })), ...obstacles.filter(o => bboxNear(o.outer, bb, 1))];
    if (!others.length || interArea([{ outer: p.outer }], others) < 0.02) continue;
    const piece = diff([{ outer: p.outer }], others).sort((x, y) => polyArea(y) - polyArea(x))[0]; if (!piece) continue;
    p.outer = cleanRing(piece.outer, 0.02).map(q => [R2(q[0]), R2(q[1])]); p.area = R(polyArea({ outer: p.outer }), 1);
  }
  L.greens = L.greens.filter(g => !g.merged);
  // (3) what is still left: a thin strip along a road becomes road verge (part of the road reserve), a compact road-fronting piece becomes a small garden
  { // a plot that grew above may now cover part of a left-over piece: only the free part is kept
    const pl = L.plots.map(p => ({ outer: p.outer }));
    for (const g of L.greens.filter(x => x.kind === 'leftover')) {
      if (interArea([g.polygon], pl) < 0.02) continue;
      const rest = diff([g.polygon], pl).sort((x, y) => polyArea(y) - polyArea(x))[0];
      if (!rest || polyArea(rest) < 1) { g.merged = true; continue; }
      g.polygon = { outer: cleanRing(rest.outer).map(q => [+q[0].toFixed(2), +q[1].toFixed(2)]), holes: [] }; g.area = R(polyArea(rest), 1);
    }
    L.greens = L.greens.filter(g => !g.merged);
  }
  const roadU = union(L.roads.map(r => r.polygon), []);
  let np = L.amenities.filter(a => a.kind === 'park').length;
  const utZone2 = offset(L.amenities.filter(a => isUT(a.kind)).map(a => a.polygon), 3);
  for (const g of L.greens.filter(x => x.kind === 'leftover')) {
    if (utZone2.length && interArea([g.polygon], utZone2) > 0.3) continue;
    const A = polyArea(g.polygon), front = interArea(offset([g.polygon], 0.8), roadU) / 0.8, bb = bbox(g.polygon.outer), slim = Math.max(bb[2] - bb[0], bb[3] - bb[1]);
    const core = offset(offset([g.polygon], -4.5), 4.5), compact = polysArea(core) >= 0.85 * A;
    if (A >= 110 && front >= 12 && compact && slim / Math.max(1, A / slim) < 4) { np++; L.amenities.push({ id: 'park-' + np, kind: 'park', name: 'Garden ' + np, polygon: g.polygon, area: R(A, 1), anchor: ringCentroid(g.polygon.outer).map(v => R(v)), pocket: true }); g.merged = true; continue; }
    if (!g.merged && g.kind === 'leftover' && A >= 20 && front >= 6 && !offset([g.polygon], -4).length) { // a planted strip along a road, narrower than a garden may be: it is shown as a road verge with a tree row, not as left-over land
      g.kind = 'strip'; g.note = 'Planted road verge (tree row along the road); not counted as a garden';
    }
  }
  L.greens = L.greens.filter(g => !g.merged);
}

/** Every gate gets a proper entrance zone on both sides of the gate road, kept free of plots. At the MAIN gate the two sides are not gardens: a township entrance is a
 *  paved arrival court, not a lawn. One side is the "Visitor parking & security" court (guard office, visitor bays, waiting space off the carriageway, so the public road never
 *  backs up); the other is the "Entrance plaza" (name wall, flag masts, planters, a water feature). Secondary gates only keep a narrow plot-free verge.
 *  Plots that stand in the zone are removed (or trimmed when only a corner of them is in it). Pattern, not a rule: see docs/rules.md. */
/** ONE definition of the land around a gate (depth inside the gate, width beyond the gate road on each side). The amenity siting, carveEntrances and its second look all use it,
 *  so what one stage keeps free another stage cannot fill. */
// A side gate needs its road, a guard cabin (3 m beside the road) and a planted verge, whatever the size of the site: only the main gate's courts grow with it.
export const gateZoneSpec = (primary, area = Infinity) => !primary ? { depth: 10, extra: 3 } : area < 50000 ? { depth: 22, extra: 8 } : { depth: 32, extra: 12 }; // under 5 ha a full main-gate zone would eat the open space: it is shallower

export function carveEntrances(L, lim, final = false) {
  const site = [{ outer: L.site.outer, holes: L.site.holes || [] }], roadsU = unionAll(L.roads.map(r => [r.polygon]));
  const R2 = v => +v.toFixed(2); let gi = 0, leftId = 0;
  for (const g of L.site.gates || []) {
    const primary = !!g.primary, { depth, extra } = gateZoneSpec(primary, L.site.area || polyArea({ outer: L.site.outer })), again = final && !!g.carved; g.carved = true;
    let [nx, ny] = g.normal; const [x, y] = g.xy;
    if (!inPolys([x + nx * 5, y + ny * 5], site) && inPolys([x - nx * 5, y - ny * 5], site)) { nx = -nx; ny = -ny; }
    const zone = inter(strip([[x - nx * 2, y - ny * 2], [x + nx * depth, y + ny * depth]], (g.width || 9) + 2 * extra), site); if (!zone.length) continue;
    const kept = [];
    for (const p of L.plots) {
      const A = polyArea({ outer: p.outer }), ov = interArea([{ outer: p.outer }], zone);
      if (ov < 0.5) { kept.push(p); continue; }
      const piece = diff([{ outer: p.outer }], zone).sort((a, b) => polyArea(b) - polyArea(a))[0];
      if (piece && !(piece.holes || []).length && polyArea(piece) >= Math.max(lim.minA, 0.8 * A)) { p.outer = cleanRing(piece.outer).map(q => [R2(q[0]), R2(q[1])]); p.area = R(polyArea({ outer: p.outer }), 1); if (!(p.flags || []).includes('edge')) (p.flags = p.flags || []).push('edge'); kept.push(p); }
    }
    L.plots = kept;
    for (const gr of L.greens) { // existing green pieces / margin inside the zone are replaced by the plaza
      if (interArea([gr.polygon], zone) < 0.2) continue;
      const rest = diff([gr.polygon], zone).sort((a, b) => polyArea(b) - polyArea(a))[0];
      if (!rest || polyArea(rest) < 8) gr.merged = true; else { gr.polygon = { outer: cleanRing(rest.outer).map(q => [R2(q[0]), R2(q[1])]), holes: (rest.holes || []).map(h => cleanRing(h).map(q => [R2(q[0]), R2(q[1])])) }; gr.area = R(polyArea(rest), 1); } // keep the holes: plots standing inside the green are not part of it
    }
    L.greens = L.greens.filter(gr => !gr.merged);
    L.amenities = L.amenities.filter(a => !(a.kind === 'park' && a.pocket && interArea([a.polygon], zone) > 0.4 * a.area)); // a pocket garden made of entrance land goes back to being entrance land
    for (const a of L.amenities) { // an amenity (garden, kids, shops, ...) does not stand in the gate zone: the part in the zone is cut off when 80 % of it remains (a garden: 50 %)
      if (a.kind === 'plaza' || interArea([a.polygon], zone) < 0.5) continue;
      const rest = diff([a.polygon], zone).sort((u, v) => polyArea(v) - polyArea(u))[0];
      if (!rest || (rest.holes || []).length || polyArea(rest) < (a.kind === 'park' ? 0.5 : 0.8) * polyArea(a.polygon)) continue;
      a.polygon = { outer: cleanRing(rest.outer).map(q => [R2(q[0]), R2(q[1])]), holes: [] }; a.area = R(polyArea(rest), 1);
    }
    const fixed = [...L.amenities.map(a => a.polygon), ...L.plots.map(p => ({ outer: p.outer }))];
    const freeAll = diff(diff(zone, roadsU.length ? roadsU : []), fixed).filter(q => polyArea(q) >= 2 && !(q.holes || []).length);
    if (again) { // second look: later passes put plots / land back into the zone. Whatever is free now joins the court beside it, or stays as a planted verge
      for (const q of freeAll) {
        const court = primary ? L.amenities.filter(c => c.kind === 'plaza' && interArea(offset([q], 0.3), [c.polygon]) > 0.05).sort((u, v) => v.area - u.area)[0] : null;
        const u = court ? union([court.polygon], [q]) : null;
        if (u && u.length === 1 && !(u[0].holes || []).length) { court.polygon = { outer: cleanRing(u[0].outer).map(v => [R2(v[0]), R2(v[1])]), holes: [] }; court.area = R(polyArea(u[0]), 1); continue; }
        const ar = polyArea(q); L.greens.push({ id: 'G-Eb' + (++leftId), kind: ar < 10 ? 'buffer' : 'leftover', accessible: true, area: R(ar, 1), polygon: { outer: cleanRing(q.outer).map(v => [R2(v[0]), R2(v[1])]), holes: [] }, note: primary ? 'Entrance zone leftover' : 'Verge beside a side gate: planted, kept clear of plots' });
      }
      continue;
    }
    // a garden must be a real garden: at least 6 m wide and 60 m2. Thinner pieces become left-over land and are handed to the plot, road or garden they touch.
    const free = freeAll.filter(q => polyArea(q) >= 60 && offset([q], -3).length);
    for (const q of freeAll.filter(q => !free.includes(q))) {
      const ar = polyArea(q); if (ar < 1) continue;
      L.greens.push({ id: 'G-E' + (++leftId), kind: ar < 10 ? 'buffer' : 'leftover', accessible: true, area: R(ar, 1), polygon: { outer: cleanRing(q.outer).map(v => [R2(v[0]), R2(v[1])]), holes: [] }, note: 'Entrance zone leftover' });
    }
    if (!primary) { // a side gate keeps only a thin planted verge: no court
      for (const q of free) { const ar = polyArea(q); L.greens.push({ id: 'G-E' + (++leftId), kind: 'buffer', accessible: true, area: R(ar, 1), polygon: { outer: cleanRing(q.outer).map(v => [R2(v[0]), R2(v[1])]), holes: [] }, note: 'Verge beside a side gate: planted, kept clear of plots' }); }
      continue;
    }
    // one court per side of the gate road: the biggest free piece on each side; any other piece of the zone is left-over land
    const sideOf = q => { const c = ringCentroid(q.outer); return ((c[0] - x) * -ny + (c[1] - y) * nx) >= 0 ? 0 : 1; }; // 0 = left of the gate road, 1 = right
    const courts = [0, 1].map(sd => free.filter(q => sideOf(q) === sd).sort((a, b) => polyArea(b) - polyArea(a))[0]).filter(Boolean);
    for (const q of free.filter(q => !courts.includes(q))) { const ar = polyArea(q); L.greens.push({ id: 'G-E' + (++leftId), kind: ar < 10 ? 'buffer' : 'leftover', accessible: true, area: R(ar, 1), polygon: { outer: cleanRing(q.outer).map(v => [R2(v[0]), R2(v[1])]), holes: [] }, note: 'Entrance zone leftover' }); }
    const smallSite = polyArea({ outer: L.site.outer }) < 50000; // under 5 ha the second court would cost the open space the rules ask for: it stays planted green
    courts.forEach((q, qi) => {
      if (qi === 1 && smallSite) { const ar = polyArea(q); L.greens.push({ id: 'G-E' + (++leftId), kind: 'leftover', accessible: true, area: R(ar, 1), polygon: { outer: cleanRing(q.outer).map(v => [R2(v[0]), R2(v[1])]), holes: [] }, note: 'Unallocated land beside the gate (small site: no second court)' }); return; }
      const visitor = qi === 0, n = L.amenities.filter(a => a.kind === 'plaza').length;
      L.amenities.push({ id: 'plaza-' + (n + 1), kind: 'plaza', role: visitor ? 'visitor' : 'feature', name: visitor ? 'Visitor parking & security' : 'Entrance plaza', entrance: true, polygon: { outer: cleanRing(q.outer).map(v => [R2(v[0]), R2(v[1])]), holes: [] }, area: R(polyArea(q), 1), anchor: ringCentroid(q.outer).map(v => R(v)) });
      gi++;
    });
  }
}

/** Greens are the land nobody else owns. Passes that grew a plot or a road after the greens were made left slivers where a green still covered that land:
 *  cut every green against the plots, roads and amenities (a green that is cut into pieces keeps the pieces, a green that is used up is dropped). Run last. */
/** Left-over land that is big and compact is a garden, not a crumb. Runs again after the plots were re-laid (repack, complete, rectify): whatever those passes left of
 *  200 m2 or more, at least 9 m wide, touching a road (10 m of frontage; 6 m when the piece is 600 m2 or more) becomes a named, planted garden. */
function promoteLeftoverGardens(L) {
  const roadU = unionAll(L.roads.map(r => [r.polygon]));
  const utZone = offset(L.amenities.filter(a => isUT(a.kind)).map(a => a.polygon), 3);
  let n = L.amenities.filter(a => a.kind === 'park').length, made = 0;
  const taken = () => [...L.plots.map(p => ({ outer: p.outer, holes: [] })), ...L.amenities.map(a => a.polygon), ...roadU];
  for (const g of L.greens.filter(x => x.kind === 'leftover' || x.kind === 'strip')) {
    // the green polygon may be stale (a plot, an amenity or a road has since taken part of it): only the part that is really free can become a garden
    const free = diff([g.polygon], taken()).filter(q => !(q.holes || []).length).sort((x, y) => polyArea(y) - polyArea(x))[0]; if (!free) continue;
    const a = polyArea(free), bb = bbox(free.outer), frontage = interArea(offset([free], 0.8), roadU) / 0.8;
    if (utZone.length && interArea([free], utZone) > 0.3) continue;
    if (a < 200 || Math.min(bb[2] - bb[0], bb[3] - bb[1]) < 9 || !offset([free], -4.5).length || frontage < (a >= 600 ? 6 : 10)) continue;
    const poly = { outer: free.outer.map(q => [R(q[0], 2), R(q[1], 2)]), holes: [] };
    n++; made++; L.amenities.push({ id: 'park-' + n, kind: 'park', name: 'Garden ' + n, polygon: poly, area: R(a, 1), anchor: ringCentroid(poly.outer).map(v => R(v)), pocket: true }); g.merged = true;
  }
  L.greens = L.greens.filter(g => !g.merged);
  return made;
}

/** Crumb sweep. Small pieces of buffer / left-over green inside the colony (not the boundary margin) that touch each other are joined into one piece; the piece is
 *  (1) given to a plot beside it when plot + piece is still a clean rectangle, (2) made a garden when it is big, compact and fronts a road, otherwise (3) kept as ONE piece
 *  instead of a chain of scraps. */
function sweepCrumbs(L) {
  const site = offset([{ outer: L.site.outer, holes: L.site.holes || [] }], -1.2), roadU = union(L.roads.map(r => r.polygon), []);
  const isCrumb = g => (g.kind === 'buffer' || g.kind === 'leftover') && !g.merged && (g.kind === 'leftover' || polyArea(g.polygon) >= 1) && polyArea(g.polygon) < 400 && interArea([g.polygon], site) >= 0.5 * polyArea(g.polygon);
  const taken = [...L.plots.map(p => ({ outer: p.outer, holes: [] })), ...L.amenities.map(a => a.polygon), ...roadU];
  for (const g of L.greens) if (isCrumb(g)) { const fr = diff([g.polygon], taken).filter(q => polyArea(q) > 0.5); if (fr.length === 1 && !(fr[0].holes || []).length) { g.polygon = fr[0]; g.area = R(polyArea(fr[0]), 1); } else if (!fr.length) g.merged = true; else g.skip = true; }
  L.greens = L.greens.filter(g => !g.merged);
  const crumbs = L.greens.filter(g => isCrumb(g) && !g.skip); if (!crumbs.length) { L.greens.forEach(g => delete g.skip); return 0; }
  // clusters of touching crumbs
  const parent = crumbs.map((_, i) => i), find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
  const bbs = crumbs.map(g => bbox(g.polygon.outer));
  for (let i = 0; i < crumbs.length; i++) for (let j = i + 1; j < crumbs.length; j++) {
    const a = bbs[i], b = bbs[j]; if (a[0] > b[2] + 0.6 || b[0] > a[2] + 0.6 || a[1] > b[3] + 0.6 || b[1] > a[3] + 0.6) continue;
    if (interArea(offset([crumbs[i].polygon], 0.3), [crumbs[j].polygon]) > 0.02) parent[find(i)] = find(j);
  }
  const groups = new Map(); crumbs.forEach((g, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(g); });
  let changed = 0, n = L.amenities.filter(a => a.kind === 'park').length;
  const asP = p => ({ outer: p.outer, holes: [] });
  for (const members of groups.values()) {
    const u = members.map(g => g.polygon).reduce((acc, p) => acc.length ? union(acc, [p]) : [p], []);
    if (u.length !== 1 || (u[0].holes || []).length) continue;
    const piece = u[0], A = polyArea(piece);
    // (1) a plot beside it takes it when the result is a clean rectangle
    const near = offset([piece], 0.35);
    const plots = L.plots.map(p => ({ p, c: interArea(near, [asP(p)]) })).filter(x => x.c > 0.2).sort((x, y) => y.c - x.c);
    let done = false;
    for (const { p } of plots) {
      const uu = union([asP(p)], [piece]); if (uu.length !== 1 || (uu[0].holes || []).length) continue;
      const ring = cleanRing(uu[0].outer); if (ring.length !== 4 || rectFill(ring) < 0.97) continue;
      if (polyArea({ outer: ring }) > 1.3 * (p.planned || polyArea(asP(p))) + 1) continue;
      if (interArea([{ outer: ring, holes: [] }], [...L.plots.filter(x => x !== p).map(asP), ...L.amenities.map(a => a.polygon), ...roadU]) > 0.05) continue;
      p.outer = ring.map(q => [R(q[0], 2), R(q[1], 2)]); p.area = R(polyArea({ outer: ring }), 1); done = true; break;
    }
    if (done) { members.forEach(g => { g.merged = true; }); changed++; continue; }
    // (2) a garden when big, compact and on a road
    const bb = bbox(piece.outer), frontage = interArea(offset([piece], 0.8), roadU) / 0.8;
    if (A >= 200 && Math.min(bb[2] - bb[0], bb[3] - bb[1]) >= 9 && offset([piece], -4.5).length && frontage >= 10) {
      n++; L.amenities.push({ id: 'park-' + n, kind: 'park', name: 'Garden ' + n, polygon: { outer: piece.outer.map(q => [R(q[0], 2), R(q[1], 2)]), holes: [] }, area: R(A, 1), anchor: ringCentroid(piece.outer).map(v => R(v)), pocket: true });
      members.forEach(g => { g.merged = true; }); changed++; continue;
    }
    // (3) one piece instead of a chain
    if (members.length > 1) {
      const keep = members.slice().sort((x, y) => polyArea(y.polygon) - polyArea(x.polygon))[0];
      keep.polygon = { outer: piece.outer.map(q => [R(q[0], 2), R(q[1], 2)]), holes: [] }; keep.area = R(A, 1); keep.kind = A < 25 || !offset([piece], -2).length ? 'buffer' : 'leftover'; keep.note = 'Small left-over pieces joined into one';
      members.filter(g => g !== keep).forEach(g => { g.merged = true; }); changed++;
    }
  }
  L.greens = L.greens.filter(g => !g.merged); L.greens.forEach(g => delete g.skip);
  return changed;
}

/** A plot must touch its road. A clean-up pass can leave a plot a few decimetres to a metre away from the carriageway with a thin strip of buffer / left-over green
 *  (or a shaved garden) in between: the plot "fronts" the road on paper, but nobody can drive to it and the strip is dead land. The strip is given to the plot: the plot grows
 *  towards the road by the width of the gap (at most 1.2 m, and only when plot + strip is still a single clean shape and no other plot or road is touched).
 *  A garden or amenity that loses part of itself this way must keep 90 % of its land, otherwise the plot is left as it is. */
function closeFrontGaps(L) {
  const roadU = union(L.roads.map(r => r.polygon), []), asP = p => ({ outer: p.outer, holes: [] }); let fixed = 0;
  for (const p of L.plots) {
    const o = p.outer; if (!o || o.length < 4) continue;
    const cx = o.reduce((a, q) => a + q[0], 0) / o.length, cy = o.reduce((a, q) => a + q[1], 0) / o.length;
    for (let i = 0; i < o.length; i++) {
      const a = o[i], b = o[(i + 1) % o.length], len = dist(a, b); if (len < 4) continue;
      let nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len; if (nx * ((a[0] + b[0]) / 2 - cx) + ny * ((a[1] + b[1]) / 2 - cy) < 0) { nx = -nx; ny = -ny; }
      // walk each end of the edge outwards until it meets the road: that gives the new front edge (the road edge need not be parallel to the plot edge)
      const reach = pt => { for (let t = 0.02; t <= 1.3; t += 0.02) if (inPolys([pt[0] + nx * t, pt[1] + ny * t], roadU)) return t - 0.02; return null; };
      const ta = reach(a), tb = reach(b); if (ta == null || tb == null) continue;
      if (Math.max(ta, tb) < 0.05 || Math.max(ta, tb) > 1.25) continue; // already on the road, or too far to be a rounding gap
      if (Math.abs(ta - tb) > 0.35) continue; // the road runs at an angle to the plot: moving the edge would make the plot a trapezoid
      const tm = Math.min(ta, tb), a2 = [a[0] + nx * tm, a[1] + ny * tm], b2 = [b[0] + nx * tm, b[1] + ny * tm], free = [{ outer: [a, b, b2, a2], holes: [] }];
      if (interArea(free, [...L.plots.filter(x => x !== p).map(asP), ...roadU]) > 0.05) continue;
      const j = (i + 1) % o.length, ring = o.map((q, k) => k === i ? a2 : k === j ? b2 : q); // edge i is a -> b: the ring keeps its corners
      if (ring.length === 4 && rectFill(ring) < 0.9) continue;
      // amenities lose at most 10 % of themselves, greens are trimmed
      const am = L.amenities.filter(x => interArea([x.polygon], [free[0]]) > 0.05);
      const cuts = am.map(x => ({ x, parts: diff([x.polygon], [free[0]]).sort((u, v) => polyArea(v) - polyArea(u)) }));
      if (cuts.some(c => !c.parts.length || polyArea(c.parts[0]) < 0.9 * polyArea(c.x.polygon) || (c.parts[0].holes || []).length)) continue;
      for (const c of cuts) { c.x.polygon = { outer: c.parts[0].outer.map(q => [R(q[0], 2), R(q[1], 2)]), holes: [] }; c.x.area = R(polyArea(c.x.polygon), 1); }
      for (const g of L.greens) {
        if (interArea([g.polygon], [free[0]]) <= 0.02) continue;
        const parts = diff([g.polygon], [free[0]]).filter(z => polyArea(z) > 0.5).sort((u, v) => polyArea(v) - polyArea(u));
        if (!parts.length) { g.merged = true; continue; }
        g.polygon = { outer: parts[0].outer.map(q => [R(q[0], 2), R(q[1], 2)]), holes: [] }; g.area = R(polyArea(g.polygon), 1);
      }
      p.outer = ring.map(q => [R(q[0], 2), R(q[1], 2)]); p.area = R(polyArea({ outer: ring }), 1); fixed++;
      break;
    }
  }
  L.greens = L.greens.filter(g => !g.merged);
  return fixed;
}

/** No amenity lies on a road. A clean-up pass can leave a sliver of an amenity on the carriageway (a metre or two): that part is cut off the amenity.
 *  An amenity that would lose more than 15 % of its land is left as it is (the check then shows it). */
function trimAmenitiesFromRoads(L) {
  const roadU = union(L.roads.map(r => r.polygon), []); let n = 0;
  for (const a of L.amenities) {
    if (interArea([a.polygon], roadU) <= 0.05) continue;
    const parts = diff([a.polygon], roadU).sort((x, y) => polyArea(y) - polyArea(x)); if (!parts.length) continue;
    const keep = parts[0]; if (polyArea(keep) < 0.85 * polyArea(a.polygon) || (keep.holes || []).length > (a.polygon.holes || []).length) continue; // a road may trim the edge, not make a new hole
    const near = r => r.map(q => [R(q[0], 2), R(q[1], 2)]); a.polygon = { outer: near(keep.outer), holes: (keep.holes || []).map(near) }; a.area = R(polyArea(a.polygon), 1); n++;
  }
  return n;
}

/** An amenity that no road touches (a pocket garden left inside a ring of plots) gets a 6 m planted link to the nearest road: the plots in the way are given up and
 *  the strip joins the amenity. The alternative is a garden that nobody can enter. Nothing is done when the way is blocked by another amenity or the link would
 *  cost more than 3 plots (the check then reports the amenity as cut off). */
function linkLandlockedAmenities(L) {
  const roadU = union(L.roads.map(r => r.polygon), []); let linked = 0;
  const segNear = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)); return [a[0] + t * dx, a[1] + t * dy]; };
  for (const a of L.amenities) {
    if (isUT(a.kind) || interArea(offset([a.polygon], 0.8), roadU) >= 0.5) continue;
    // candidate links: a point on the amenity edge and the nearest point of a road edge; shortest first, the first one that does not cross another amenity and costs at most 3 plots wins
    const cands = [], ring = a.polygon.outer;
    for (let i = 0; i < ring.length; i++) {
      const p0 = ring[i], p1 = ring[(i + 1) % ring.length], len = dist(p0, p1), k = Math.max(1, Math.ceil(len / 2));
      for (let j = 0; j < k; j++) {
        const p = [p0[0] + (p1[0] - p0[0]) * j / k, p0[1] + (p1[1] - p0[1]) * j / k]; let bb = null;
        for (const rp of roadU) for (const rr of [rp.outer, ...(rp.holes || [])]) for (let m = 0; m < rr.length; m++) {
          const q = segNear(p, rr[m], rr[(m + 1) % rr.length]), d = dist(p, q); if (!bb || d < bb.d) bb = { d, p, q };
        }
        if (bb && bb.d >= 0.2 && bb.d <= 60) cands.push(bb);
      }
    }
    cands.sort((x, y) => x.d - y.d);
    const others = L.amenities.filter(x => x !== a).map(x => x.polygon);
    let strip = null, hit = null;
    for (const c of cands.slice(0, 60)) {
      const ux = (c.q[0] - c.p[0]) / c.d, uy = (c.q[1] - c.p[1]) / c.d, hw = 3, nx = -uy * hw, ny = ux * hw, e = 0.4;
      const s0 = [c.p[0] - ux * e, c.p[1] - uy * e], s1 = [c.q[0] + ux * e, c.q[1] + uy * e];
      const st = { outer: [[s0[0] + nx, s0[1] + ny], [s1[0] + nx, s1[1] + ny], [s1[0] - nx, s1[1] - ny], [s0[0] - nx, s0[1] - ny]], holes: [] };
      if (others.length && interArea([st], others) > 0.5) continue;
      const h = L.plots.filter(p => interArea([st], [{ outer: p.outer, holes: [] }]) > 0.5);
      if (h.length > 3) continue;
      strip = st; hit = h; break;
    }
    if (!strip) continue;
    for (const p of hit) { // the plot goes; what the strip does not cover of it stays as planted verge
      L.plots = L.plots.filter(x => x !== p);
      diff([{ outer: p.outer, holes: [] }], [strip, a.polygon]).filter(z => polyArea(z) >= 1).forEach((z, i) => L.greens.push({ id: 'G-N' + (L.greens.length + 1) + '-' + i, kind: polyArea(z) < 25 || !offset([z], -2).length ? 'buffer' : 'leftover', accessible: true, area: R(polyArea(z), 1), polygon: { outer: cleanRing(z.outer).map(v => [R(v[0], 2), R(v[1], 2)]), holes: [] }, note: 'Left when a plot was given up for the garden link' }));
    }
    const free = diff([strip], [...L.plots.map(p => ({ outer: p.outer, holes: [] })), ...L.amenities.filter(x => x !== a).map(x => x.polygon), ...roadU]);
    const u = union([a.polygon], free); if (u.length !== 1 || (u[0].holes || []).length) continue;
    a.polygon = { outer: u[0].outer.map(q => [R(q[0], 2), R(q[1], 2)]), holes: [] }; a.area = R(polyArea(a.polygon), 1); linked++;
  }
  return linked;
}

/** An amenity (garden, kids area ...) must touch a road. When a thin buffer / leftover strip is all that separates it from the road, the strip becomes part of the amenity. */
function ensureAmenityAccess(L) {
  const roadU = unionAll(L.roads.map(r => [r.polygon]));
  let fixed = 0;
  for (const a of L.amenities) {
    if (interArea(offset([a.polygon], 0.8), roadU) >= 0.5) continue;
    const cand = L.greens.filter(g => (g.kind === 'buffer' || g.kind === 'leftover' || g.kind === 'strip') && interArea(offset([g.polygon], 0.8), roadU) >= 0.5 && interArea(offset([g.polygon], 0.3), [a.polygon]) > 0.01);
    for (const g of cand.sort((x, y) => y.area - x.area)) {
      const u = union([a.polygon], [g.polygon]); if (u.length !== 1 || (u[0].holes || []).length) continue;
      a.polygon = { outer: u[0].outer.map(q => q.map(v => R(v, 2))), holes: [] }; a.area = R(polyArea(a.polygon), 1); g.merged = true; fixed++; break;
    }
  }
  L.greens = L.greens.filter(g => !g.merged);
  return fixed;
}

function reconcileGreens(L) {
  const owners = union([...L.plots.map(p => ({ outer: p.outer, holes: [] })), ...L.roads.map(r => r.polygon), ...L.amenities.map(a => a.polygon)], []);
  const out = []; let n = 0;
  for (const g of L.greens) {
    if (interArea([g.polygon], owners) < 0.02) { out.push(g); continue; }
    const pieces = diff([g.polygon], owners).filter(q => polyArea(q) >= 0.5).sort((a, b) => polyArea(b) - polyArea(a));
    pieces.forEach((q, i) => { const poly = { outer: q.outer.map(v => [R(v[0], 2), R(v[1], 2)]), holes: (q.holes || []).map(h => h.map(v => [R(v[0], 2), R(v[1], 2)])) }; out.push({ ...g, id: i ? g.id + '-' + (i + 1) : g.id, polygon: poly, area: R(polyArea(poly), 1) }); });
    n++;
  }
  L.greens = out;
  return n;
}

/** Land that belongs to nobody (a pass cut a plot, road or garden and left the piece behind) becomes a leftover green, so the clean-up passes that follow
 *  (absorbSlivers, tidyOpenSpace, dissolveLeftovers) hand it to a neighbour instead of leaving it un-owned. The deliberate boundary margin (a strip thinner
 *  than 0.9 m) is not touched. */
function claimGaps(L, tag) {
  const site = [{ outer: L.site.outer, holes: L.site.holes || [] }];
  const owned = union([...L.plots.map(p => ({ outer: p.outer, holes: [] })), ...L.roads.map(r => r.polygon), ...L.amenities.map(a => a.polygon), ...L.greens.map(g => g.polygon)], []);
  let n = 0;
  for (const q of diff(site, owned)) {
    const a = polyArea(q); if (a < 0.5) continue;
    if (!offset([q], -0.45).length) continue; // thinner than 0.9 m: boundary margin / numerical hairline
    const poly = { outer: q.outer.map(v => [R(v[0], 2), R(v[1], 2)]), holes: (q.holes || []).map(h => h.map(v => [R(v[0], 2), R(v[1], 2)])) };
    L.greens.push({ id: 'G-F' + tag + (++n), kind: 'leftover', accessible: true, area: R(a, 1), polygon: poly, note: 'Land left un-owned by an earlier pass; handed to the clean-up passes' });
  }
  return n;
}

/** How much of its minimum bounding rectangle a ring fills (1 = a rectangle). */
function rectFill(ring) {
  const ang = minAreaRectAngle(ring), ca = Math.cos(-ang), sa = Math.sin(-ang), xs = ring.map(q => q[0] * ca - q[1] * sa), ys = ring.map(q => q[0] * sa + q[1] * ca);
  const A = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
  return A > 0 ? polyArea({ outer: ring }) / A : 0;
}

/** Plots must be regular (MP: a plot is a usable building site, not a wedge). Two repairs, only for the plots that are clearly badly shaped:
 *  (1) a tail (a part narrower than 0.6 x the plot type's width) is cut off; (2) a plot that fills less than 70 % of its bounding rectangle is cut back to the
 *  rectangle standing on its road frontage, when that rectangle is still at least the planned size. The cut-off land goes back as leftover green and is
 *  handed on by the clean-up passes. A plot that cannot be repaired without falling below its size is left as it is (the defect stays visible). */
function regularizePlots(L, lim, typeW) {
  const ru = unionAll(L.roads.map(r => [r.polygon])), cuts = []; let n = 0;
  for (const p of L.plots) {
    let ring = p.outer, P0 = [{ outer: ring, holes: [] }]; const A0 = polyArea(P0[0]), planned = p.planned || A0;
    const floorA = Math.max(lim.minA, 0.9 * Math.min(planned, A0));
    const nomW = typeW[p.typeId] || lim.minW, r = Math.max(1, 0.3 * nomW);
    // (1) tails
    const open = offset(offset(P0, -r), r).sort((a, b) => polyArea(b) - polyArea(a))[0];
    if (open && A0 - polyArea(open) > 0.04 * A0 && polyArea(open) >= floorA) { ring = cleanRing(open.outer).map(q => [R(q[0], 2), R(q[1], 2)]); P0 = [{ outer: ring, holes: [] }]; }
    // (2) wedge
    if (false && rectFill(ring) < 0.7) { // disabled (measured): cutting a grown edge plot back to a rectangle gave +480 m2 of unusable land for 12 fewer wedges
      const best = bestFrontEdge(ring, ru);
      if (best) {
        const [a, b] = best.edge, w = dist(a, b), ux = (b[0] - a[0]) / w, uy = (b[1] - a[1]) / w, c = ringCentroid(ring);
        let nx = -uy, ny = ux; if (nx * (c[0] - a[0]) + ny * (c[1] - a[1]) < 0) { nx = -nx; ny = -ny; }
        const mk = t => ({ outer: [a, b, [b[0] + nx * t, b[1] + ny * t], [a[0] + nx * t, a[1] + ny * t]], holes: [] });
        let lo = 0, hi = 2.5 * polyArea(P0[0]) / w;
        for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (polyArea(diff([mk(m)], P0)[0] || { outer: [] }) < 0.05 && !diff([mk(m)], P0).length) lo = m; else hi = m; }
        if (lo * w >= Math.max(floorA, 0.85 * planned) && w >= lim.minW) { const rc = mk(lo); ring = rc.outer.map(q => [R(q[0], 2), R(q[1], 2)]); }
      }
    }
    if (ring === p.outer) continue;
    const rest = diff([{ outer: p.outer, holes: [] }], [{ outer: ring, holes: [] }]).filter(q => polyArea(q) >= 1.5);
    rest.forEach(q => cuts.push(q));
    p.outer = ring; p.area = R(polyArea({ outer: ring }), 1); if (!(p.flags || []).includes('edge')) (p.flags = p.flags || []).push('edge'); n++;
  }
  cuts.forEach((q, i) => L.greens.push({ id: 'G-W' + (i + 1), kind: 'leftover', accessible: true, area: R(polyArea(q), 1), polygon: { outer: cleanRing(q.outer).map(v => [R(v[0], 2), R(v[1], 2)]), holes: [] }, note: 'Cut off a badly shaped plot (tail or wedge)' }));
  return n;
}


/** A plot is a rectangle. Any plot with more than four corners (steps, notches, L / ice-cream shapes left by passes that moved land between neighbours) or that fills less than
 *  90 % of its bounding rectangle is replaced by the largest rectangle that fits inside it, standing on its frontage and aligned with the front edge. The land that is cut off is
 *  used, in this order: (1) when a piece is big and thick enough and touches a road, it becomes a plot of its own (the same rectangle rule); (2) otherwise a planted verge ('buffer',
 *  small or thin) or a left-over green. It runs last, so no later pass hands the land back to a neighbour. A plot whose rectangle would be smaller than the legal minimum (or under 60 %
 *  of its own area) is left as it is: the defect stays visible instead of being hidden. */
/** A plot next to buffer / left-over land takes that land when the result is a clean rectangle: an L-shaped or stepped plot is completed to the rectangle around it, a
 *  rectangle that has a useless strip of green along its back or side grows into it (up to 1.8 x its planned size, 400 m2, never a thinner plot than before). Only land that is
 *  already buffer or left-over is used, never the boundary margin, a verge, a garden, a road or another plot. Called before and after rectifyPlots. */
function completePlots(L, lim, margin = 0.6, maxPlots = Infinity) {
  void maxPlots;
  const ru = unionAll(L.roads.map(r => [r.polygon])), site = [{ outer: L.site.outer, holes: L.site.holes || [] }];
  const keepOut = margin > 0 ? diff(site, offset(site, -margin)) : [];
  const isFree = g => g.kind === 'buffer' || g.kind === 'leftover';
  let done = 0, grown = 0;
  const corners = ring => ring.filter((q, i) => { const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length]; return Math.abs((q[0] - a[0]) * (b[1] - q[1]) - (q[1] - a[1]) * (b[0] - q[0])) > 0.05; }).length;
  const order = [...L.plots].sort((x, y) => (corners(y.outer) > 4 || rectFill(y.outer) < 0.97) - (corners(x.outer) > 4 || rectFill(x.outer) < 0.97)); // crooked plots first
  for (const p of order) {
    const fe = p.frontEdge; if (!fe || fe.length < 2) continue;
    const a = fe[0], b = fe[1], w0 = dist(a, b); if (w0 < 1) continue;
    const ux = (b[0] - a[0]) / w0, uy = (b[1] - a[1]) / w0, c = ringCentroid(p.outer);
    let nx = -uy, ny = ux; if (nx * (c[0] - a[0]) + ny * (c[1] - a[1]) < 0) { nx = -nx; ny = -ny; }
    const toF = q => [(q[0] - a[0]) * ux + (q[1] - a[1]) * uy, (q[0] - a[0]) * nx + (q[1] - a[1]) * ny], fromF = q => [a[0] + q[0] * ux + q[1] * nx, a[1] + q[0] * uy + q[1] * ny];
    const pf = p.outer.map(toF), s0 = Math.min(...pf.map(q => q[0])), s1 = Math.max(...pf.map(q => q[0])), t0 = Math.min(...pf.map(q => q[1])), t1 = Math.max(...pf.map(q => q[1]));
    if (Math.abs(t0) > 0.2) continue; // the front edge must be the side of the plot nearest the road
    const plotF = [{ outer: pf, holes: [] }], A0 = polyArea(plotF[0]);
    const search = [{ outer: [[s0 - 14, -1], [s1 + 14, -1], [s1 + 14, t1 + 14], [s0 - 14, t1 + 14]].map(fromF), holes: [] }];
    const near = L.greens.filter(g => isFree(g) && interArea([g.polygon], search) > 0.01); if (!near.length) continue;
    const freeF = unionAll(near.map(g => [{ outer: g.polygon.outer.map(toF), holes: g.polygon.holes ? g.polygon.holes.map(h => h.map(toF)) : [] }]));
    const keepF = keepOut.map(k => ({ outer: k.outer.map(toF), holes: (k.holes || []).map(h => h.map(toF)) }));
    // anything that is not this plot or free land blocks it: other plots, roads, amenities (a stale green polygon may still lie over them)
    const sb = search[0], blockers = [...L.plots.filter(q => q !== p && interArea([{ outer: q.outer, holes: [] }], search) > 0.01).map(q => ({ outer: q.outer, holes: [] })), ...ru, ...L.amenities.map(a => a.polygon)];
    const blockF = blockers.filter(b => interArea([b], [sb]) > 0.01).map(b => ({ outer: b.outer.map(toF), holes: (b.holes || []).map(h => h.map(toF)) }));
    const usable = (rr) => { // rr is plot + free land only, does not touch the boundary margin, and covers no other plot, road or amenity
      if (polysArea(diff([rr], plotF.concat(freeF))) > 0.1) return false;
      if (blockF.length && interArea([rr], blockF) > 0.05) return false;
      return !keepF.length || interArea([rr], keepF) < 0.05;
    };
    const planned = p.planned || A0, capA = Math.min(400, Math.max(A0, 1.3 * planned));
    const cur = { s0, s1, t1 };
    const R_ = c2 => rect(c2.s0, 0, c2.s1, c2.t1);
    const aspect = c2 => Math.max(c2.s1 - c2.s0, c2.t1) / Math.max(0.1, Math.min(c2.s1 - c2.s0, c2.t1));
    const crooked = corners(p.outer) > 4 || rectFill(p.outer) < 0.97;
    if (crooked) { if (!usable(R_(cur)) || (cur.s1 - cur.s0) * cur.t1 > Math.max(capA, A0 * 1.5)) continue; } // complete the rectangle around it, or leave it to rectifyPlots
    const frontOnRoad = (x0, x1) => { for (let k = 0; k <= 4; k++) { const sx = x0 + (x1 - x0) * k / 4, q = fromF([sx, -0.6]); if (!inPolys(q, ru)) return false; } return true; };
    const startA = (cur.s1 - cur.s0) * cur.t1;
    for (const dir of ['back', 'left', 'right']) { // grow into the free land beside / behind it while it stays a rectangle
      if (!crooked && corners(p.outer) > 4) break;
      let lo = 0, hi = 14; const ok = d => {
        const c2 = { ...cur }; if (dir === 'back') c2.t1 += d; else if (dir === 'left') c2.s0 -= d; else c2.s1 += d;
        if ((c2.s1 - c2.s0) * c2.t1 > capA) return false;
        if (aspect(c2) > Math.max(3.2, aspect(cur))) return false;
        if (dir === 'left' && !frontOnRoad(c2.s0, cur.s0)) return false; if (dir === 'right' && !frontOnRoad(cur.s1, c2.s1)) return false;
        return usable(R_(c2));
      };
      if (!ok(0.8)) continue;
      for (let k = 0; k < 10; k++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
      if (lo >= 0.8) { if (dir === 'back') cur.t1 += lo; else if (dir === 'left') cur.s0 -= lo; else cur.s1 += lo; }
    }
    const endA = (cur.s1 - cur.s0) * cur.t1;
    if (!crooked && endA < startA + 1.5) continue;
    if (crooked && Math.abs(endA - A0) < 0.5 && corners(p.outer) <= 4) continue;
    const pts = [[cur.s0, 0], [cur.s1, 0], [cur.s1, cur.t1], [cur.s0, cur.t1]].map(fromF).map(q => [R(q[0], 2), R(q[1], 2)]);
    const rw = [{ outer: pts, holes: [] }];
    p.outer = pts; p.area = R(polyArea(rw[0]), 1); p.w = R(cur.s1 - cur.s0); p.d = R(cur.t1); p.frontEdge = [fromF([cur.s0, 0]), fromF([cur.s1, 0])].map(q => [R(q[0], 2), R(q[1], 2)]);
    p.flags = [...new Set([...(p.flags || []), 'completed'])]; if (crooked) done++; else grown++;
    let k = 0; const keep = [];
    for (const g of L.greens) {
      if (!near.includes(g) || interArea([g.polygon], rw) < 0.01) { keep.push(g); continue; }
      for (const q of diff([g.polygon], rw).filter(z => polyArea(z) >= 0.5)) { const ar = polyArea(q); keep.push({ ...g, id: k++ ? g.id + '-k' + k : g.id, area: R(ar, 1), polygon: q }); }
    }
    L.greens = keep;
  }
  return { completed: done, grown };
}

/** Block repack. A block that came out badly (a wedge, an L, a plot much bigger or smaller than its type, a stray leftover in the middle) is laid out again the way a
 *  planner would do it by hand: plots of the planned type are set one after another along every road-facing edge of the block (longest edge first), each a clean
 *  rectangle standing on the road; the spare length at the end of a row goes to the last plot of the row. The new layout of a block replaces the old one only when it is
 *  clearly better (more clean plot area, no plot outside 85-125 % of its type, less land left over) and has at least as many plots. */
let params_dbg = false;
function repackBlocks(L, lim, types, dbg = false, maxPlots = Infinity) {
  params_dbg = dbg;
  const out = { blocks: 0, tried: 0 }; if (!types.length) return out;
  const P = (ring) => ({ outer: ring, holes: [] });
  const roadU = unionAll(L.roads.map(r => [r.polygon]));
  const siteIn = offset([{ outer: L.site.outer, holes: L.site.holes || [] }], -1.0);
  const planned = p => p.planned || polyArea(P(p.outer));
  const bad = p => { const r = polyArea(P(p.outer)) / planned(p); return rectFill(p.outer) < 0.97 || p.outer.length > 4 || r > 1.3 || r < 0.8; };
  const bb0 = (ring) => bbox(ring);
  const seedPolys = [];
  L.plots.forEach(p => { if (bad(p)) seedPolys.push(P(p.outer)); });
  L.greens.forEach(g => { if (g.kind === 'leftover' || (g.kind === 'buffer' && polyArea(g.polygon) >= 3 && interArea([g.polygon], siteIn) > 0.9 * polyArea(g.polygon))) seedPolys.push(g.polygon); });
  if (!seedPolys.length) return out;
  const seedBB = seedPolys.map(q => bb0(q.outer));
  const near = (ring) => { const b = bb0(ring); return seedPolys.some((q, i) => { const c = seedBB[i]; return !(b[0] > c[2] + 0.5 || b[2] < c[0] - 0.5 || b[1] > c[3] + 0.5 || b[3] < c[1] - 0.5) && interArea(offset([P(ring)], 0.3), [q]) > 0.01; }); };
  const memberPlots = L.plots.filter(p => bad(p) || near(p.outer));
  const mem = [...memberPlots.map(p => P(p.outer)), ...seedPolys.filter((q, i) => i >= L.plots.filter(bad).length)];
  const comps = unionAll(mem.map(q => offset([q], 0.12)));
  let nid = Math.max(0, ...L.plots.map(p => +String(p.id).replace(/\D/g, '') || 0));
  const mk = (a, u, n, s0, w, d) => [[a[0] + u[0] * s0, a[1] + u[1] * s0], [a[0] + u[0] * (s0 + w), a[1] + u[1] * (s0 + w)], [a[0] + u[0] * (s0 + w) + n[0] * d, a[1] + u[1] * (s0 + w) + n[1] * d], [a[0] + u[0] * s0 + n[0] * d, a[1] + u[1] * s0 + n[1] * d]];
  for (const C of comps) {
    const inC = (ring) => inPoly(ringCentroid(ring), C);
    const oldPlots = L.plots.filter(p => inC(p.outer)), oldGreens = L.greens.filter(g => (g.kind === 'leftover' || g.kind === 'buffer') && inC(g.polygon.outer) && interArea([g.polygon], [C]) > 0.8 * polyArea(g.polygon));
    if (!oldPlots.length || oldPlots.length > 60) continue;
    const B = diff(offset([C], -0.12), roadU.concat(L.amenities.map(a => a.polygon))).filter(q => polyArea(q) > 5); if (!B.length) continue; // never over a road or an amenity, whatever a stale green polygon says
    // a garden that reaches its road only through land of this block must keep that way: such a block is left alone
    if (L.amenities.some(a => a.kind === 'park' && interArea(offset([a.polygon], 1.0), [C]) > 0.5 && interArea(offset([a.polygon], 0.8), roadU) < 0.5)) { out.parkAccess = (out.parkAccess || 0) + 1; continue; }
    out.tried++;
    const Barea = polysArea(B);
    // edges of the block that stand on a road
    const edges = [];
    for (const poly of B) for (const ring0 of [poly.outer, ...(poly.holes || [])]) {
      const ring = cleanRing(ring0, 0.08);
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length], len = dist(a, b); if (len < 6) continue;
        const u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], n0 = [-u[1], u[0]], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const nIn = inPolys([m[0] + n0[0] * 0.4, m[1] + n0[1] * 0.4], B) ? n0 : inPolys([m[0] - n0[0] * 0.4, m[1] - n0[1] * 0.4], B) ? [-n0[0], -n0[1]] : null;
        if (!nIn || !inPolys([m[0] - nIn[0] * 0.9, m[1] - nIn[1] * 0.9], roadU)) continue;
        edges.push({ a, b, len, u, n: nIn });
      }
    }
    edges.sort((x, y) => y.len - x.len);
    let rem = B; const placed = [];
    const need = Object.fromEntries(types.map(t => [t.id, t.share / 100 * L.plots.length - L.plots.filter(p => p.typeId === t.id).length]));
    for (const e of edges) {
      const mid = [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2]; let avail = 0;
      for (let t = 0.25; t < 45; t += 0.25) { if (inPolys([mid[0] + e.n[0] * t, mid[1] + e.n[1] * t], rem)) avail = t; else break; }
      if (avail < 6) continue;
      const minD = Math.min(...types.map(t => t.d));
      let fit;
      if (avail >= 1.75 * minD) { // two rows back to back: the first row's depth is chosen so that the second row (a type, up to 20 % deeper) fills what is left: no strip is left between them
        const gapOf = (t1) => Math.min(...types.map(t2 => Math.max(0, avail - t1.d - 1.2 * t2.d)));
        fit = types.filter(t => t.d <= avail + 0.25).sort((x, y) => gapOf(x) - gapOf(y) || Math.abs(x.d - avail / 2) - Math.abs(y.d - avail / 2) || need[y.id] - need[x.id]);
      } else fit = types.filter(t => t.d <= avail + 0.25).sort((x, y) => Math.abs(x.d - avail) - Math.abs(y.d - avail) || need[y.id] - need[x.id]);
      for (const t of fit.slice(0, 3)) { // the plot keeps the full planned depth: the first type that really fits along this edge is used
      const d = avail - t.d > 0.05 && avail - t.d <= 0.2 * t.d ? avail - 0.02 : t.d; // up to 20 % deeper than the type when that closes the block (no sliver strip behind the row)
      let s0 = 0, run = [];
      const flush = () => { // spare length at the end of a row goes to its last plot
        if (!run.length) return; const last = run[run.length - 1];
        for (let ex = 0.25; ex <= 0.9 * t.w; ex += 0.25) {
          const r2 = mk(e.a, e.u, e.n, last.s, t.w + ex, d);
          if (interArea([P(r2)], rem) >= 0.9995 * (t.w + ex) * d && !placed.some(q => interArea([P(r2)], [P(q.ring)]) > 0.05)) { last.w = t.w + ex; last.ring = r2; } else break;
        }
        run.forEach(q => { placed.push({ ...q, t, d, e }); rem = diff(rem, [P(q.ring)]); }); run = [];
      };
      while (s0 + t.w <= e.len + 1e-6) {
        const r = mk(e.a, e.u, e.n, s0, t.w, d);
        if (interArea([P(r)], rem) >= 0.9995 * t.w * d && !placed.some(q => interArea([P(r)], [P(q.ring)]) > 0.05) && !run.some(q => interArea([P(r)], [P(q.ring)]) > 0.05)) { run.push({ s: s0, w: t.w, ring: r }); s0 += t.w; }
        else { flush(); s0 += 0.5; }
      }
      flush(); const got = placed.filter(q => q.t === t && q.e === e).length; need[t.id] -= got;
      if (got) break;
      }
    }
    if (!placed.length) { out.noPlace = (out.noPlace || 0) + 1; continue; }
    // is the new layout clearly better?
    const val = (items) => items.reduce((v, q) => v + q.area * (q.clean ? 1 : 0.6) - (q.ratio < 0.85 || q.ratio > 1.25 ? 25 : 0), 0);
    const oldItems = oldPlots.map(p => { const a = polyArea(P(p.outer)); return { area: a, clean: p.outer.length === 4 && rectFill(p.outer) >= 0.97, ratio: a / planned(p) }; });
    const newItems = placed.map(q => { const a = q.w * q.d; return { area: a, clean: true, ratio: a / (q.t.w * q.t.d) }; });
    const oldNon = Math.max(0, Barea - oldItems.reduce((t, q) => t + q.area, 0)), newNon = Math.max(0, Barea - newItems.reduce((t, q) => t + q.area, 0));
    if (maxPlots < Infinity && placed.length > oldPlots.length) { out.cap = (out.cap || 0) + 1; continue; } // a target plot count is never exceeded
    const gain = (val(newItems) - 0.5 * newNon) - (val(oldItems) - 0.5 * oldNon);
    if (placed.length < oldPlots.length - (gain >= 25 && oldItems.some(q => !q.clean) ? 1 : 0)) { out.fewer = (out.fewer || 0) + 1; if (params_dbg) (out.dbg ||= []).push({ old: oldPlots.map(p => [p.typeId, +p.w.toFixed(1), +p.d.toFixed(1), Math.round(p.area), p.outer.length]), placed: placed.map(q => [q.t.id, +q.w.toFixed(1), +q.d.toFixed(1), Math.round(q.s)]), edges: edges.map(e => [Math.round(e.len), Math.round(Math.atan2(e.u[1], e.u[0]) * 57.3)]), Barea: Math.round(Barea), C: C.outer.map(q => q.map(Math.round)) }); continue; }
    if (gain < 12) { out.worse = (out.worse || 0) + 1; continue; }
    // apply
    const cx = oldPlots[0].block;
    L.plots = L.plots.filter(p => !oldPlots.includes(p));
    L.greens = L.greens.filter(g => !oldGreens.includes(g));
    for (const q of placed) {
      const outer = q.ring.map(v => [R(v[0], 2), R(v[1], 2)]);
      L.plots.push({ id: 'P-' + String(++nid).padStart(3, '0'), typeId: q.t.id, label: q.t.label, planned: R(q.t.w * q.t.d, 1), w: R(q.w, 2), d: R(q.d, 2), area: R(q.w * q.d, 1), outer, frontEdge: [outer[0], outer[1]], facing: compass([-q.e.n[0], -q.e.n[1]]), corner: false, block: cx, onPark: false, flags: ['repacked'] });
    }
    diff(B, placed.map(q => P(q.ring))).filter(z => polyArea(z) >= 1).forEach((z, i) => { const ar = polyArea(z); L.greens.push({ id: 'G-K' + (out.blocks + 1) + '-' + (i + 1), kind: ar < 25 || !offset([z], -2).length ? 'buffer' : 'leftover', accessible: true, area: R(ar, 1), polygon: { outer: cleanRing(z.outer).map(v => [R(v[0], 2), R(v[1], 2)]), holes: [] }, note: 'Left over when the block was laid out again' }); });
    out.blocks++;
  }
  return out;
}

/** Safety net: two plots never share land. Where two overlap, the one that has grown more (relative to its planned size) gives the shared piece up; if what is left is too small it is
 *  dropped to green by finalizePlotMeasures. Runs just before finalizePlotMeasures. */
function resolvePlotOverlaps(L) {
  let fixed = 0;
  const bb = L.plots.map(p => bbox(p.outer));
  for (let i = 0; i < L.plots.length; i++) for (let j = i + 1; j < L.plots.length; j++) {
    const a = L.plots[i], b = L.plots[j], A = bb[i], B = bb[j];
    if (A[2] < B[0] || B[2] < A[0] || A[3] < B[1] || B[3] < A[1]) continue;
    const ov = interArea([{ outer: a.outer, holes: [] }], [{ outer: b.outer, holes: [] }]); if (ov < 0.3) continue;
    const grow = p => polyArea({ outer: p.outer }) / (p.planned || polyArea({ outer: p.outer })), loser = grow(a) >= grow(b) ? a : b, winner = loser === a ? b : a, li = loser === a ? i : j;
    const rest = diff([{ outer: loser.outer, holes: [] }], [{ outer: winner.outer, holes: [] }]).sort((x, y) => polyArea(y) - polyArea(x))[0];
    if (!rest || polyArea(rest) < 1) { loser.outer = loser.outer.slice(0, 3); loser.area = 0; continue; } // nothing usable left: finalizePlotMeasures drops it
    loser.outer = rest.outer.map(q => q.map(v => R(v, 2))); loser.area = R(polyArea(rest), 1); bb[li] = bbox(loser.outer);
    loser.flags = [...new Set([...(loser.flags || []), 'edge'])]; fixed++;
  }
  return fixed;
}

function rectifyPlots(L, lim, types = [], maxPlots = Infinity) {
  const ru = unionAll(L.roads.map(r => [r.polygon])), cuts = [], fresh = []; let n = 0, kept = 0, split = 0;
  const corners = ring => ring.filter((q, i) => { const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length]; return Math.abs((q[0] - a[0]) * (b[1] - q[1]) - (q[1] - a[1]) * (b[0] - q[0])) > 0.05; }).length;
  let nid = L.plots.reduce((m, p) => Math.max(m, parseInt(String(p.id).replace(/\D/g, ''), 10) || 0), 0);
  /** largest rectangle inside `ring`, on its best road-facing edge, aligned with that edge; null when none reaches minArea / minimum frontage */
  const fitRect = (ring, minArea) => {
    const best = bestFrontEdge(ring, ru); if (!best) return null;
    const [a, b] = best.edge, w0 = dist(a, b); if (w0 < lim.minW) return null;
    const ux = (b[0] - a[0]) / w0, uy = (b[1] - a[1]) / w0, c = ringCentroid(ring);
    let nx = -uy, ny = ux; if (nx * (c[0] - a[0]) + ny * (c[1] - a[1]) < 0) { nx = -nx; ny = -ny; }
    const toF = q => [(q[0] - a[0]) * ux + (q[1] - a[1]) * uy, (q[0] - a[0]) * nx + (q[1] - a[1]) * ny], fromF = q => [a[0] + q[0] * ux + q[1] * nx, a[1] + q[0] * uy + q[1] * ny];
    const fr = ring.map(toF), poly = [{ outer: fr, holes: [] }], ymax = Math.max(...fr.map(q => q[1]));
    const xs = [...new Set([0, w0, ...fr.map(q => Math.min(w0, Math.max(0, R(q[0], 1))))])].sort((x, y) => x - y);
    let bestR = null;
    for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) {
      const xa = xs[i], xb = xs[j]; if (xb - xa < lim.minW) continue;
      const fits = t => t <= 0.01 || polysArea(diff([rect(xa, 0, xb, t)], poly)) < 0.02;
      let lo = 0, hi = ymax; if (!fits(Math.min(hi, 1))) continue;
      for (let k = 0; k < 11; k++) { const m = (lo + hi) / 2; if (fits(m)) lo = m; else hi = m; }
      const area = (xb - xa) * lo; if (!bestR || area > bestR.area) bestR = { xa, xb, t: lo, area };
    }
    if (!bestR || bestR.area < minArea) return null;
    const { xa, xb, t } = bestR, pts = [[xa, 0], [xb, 0], [xb, t], [xa, t]].map(fromF).map(q => [R(q[0], 2), R(q[1], 2)]);
    return { pts, w: R(xb - xa), d: R(t), area: R((xb - xa) * t, 1), out: [-nx, -ny] };
  };
  for (const p of L.plots) {
    const ring = p.outer, A0 = polyArea({ outer: ring });
    if (corners(ring) <= 4 && rectFill(ring) >= 0.9) continue;
    const fit = fitRect(ring, Math.max(lim.minA, 0.6 * Math.min(p.planned || A0, A0))); if (!fit) { kept++; continue; }
    const rest = diff([{ outer: ring, holes: [] }], [{ outer: fit.pts, holes: [] }]).filter(q => polyArea(q) >= 0.05);
    // what the cut leaves must be small (steps, notches, tails: up to 30 % of the plot or 30 m2) or usable as plots of their own; a big piece that nobody can use would only turn a
    // crooked plot into a crooked plot plus a leftover, so such a plot is left as it is (and stays flagged as irregular)
    const ownPlot = rest.map(q => L.plots.length + fresh.length < maxPlots && polyArea(q) >= Math.max(lim.minA, 40) && !(q.holes || []).length && offset([q], -lim.minW / 2).length ? fitRect(q.outer, lim.minA) : null);
    const wasted = rest.reduce((t, q, i) => t + (ownPlot[i] ? polyArea(q) - ownPlot[i].area : polyArea(q)), 0);
    if (wasted > Math.max(30, 0.3 * A0)) { kept++; continue; }
    p.outer = fit.pts; p.area = fit.area; p.w = fit.w; p.d = fit.d; p.frontEdge = [fit.pts[0], fit.pts[1]];
    if (!(p.flags || []).includes('edge')) (p.flags = p.flags || []).push('edge');
    n++;
    for (const [qi, q] of rest.entries()) {
      const ar = polyArea(q);
      {
        const f2 = ownPlot[qi];
        if (f2 && L.plots.length + fresh.length < maxPlots) { // with a target plot count a cut-off piece may only become a plot while the target has room
          const t = types.length ? types.reduce((b, x) => Math.abs(x.w * x.d - f2.area) < Math.abs(b.w * b.d - f2.area) ? x : b) : null;
          fresh.push({ id: 'P-' + String(++nid).padStart(3, '0'), typeId: t ? t.id : p.typeId, label: t ? t.label : p.label, planned: t ? R(t.w * t.d, 1) : f2.area, w: f2.w, d: f2.d, area: f2.area, outer: f2.pts, frontEdge: [f2.pts[0], f2.pts[1]],
            facing: compass(f2.out), corner: false, block: p.block, onPark: false, flags: ['infill', 'edge'] });
          diff([q], [{ outer: f2.pts, holes: [] }]).filter(z => polyArea(z) >= 0.05).forEach(z => cuts.push(z)); split++;
          continue;
        }
      }
      cuts.push(q);
    }
  }
  L.plots.push(...fresh);
  cuts.forEach((q, i) => { const ar = polyArea(q), thin = !offset([q], -2).length; L.greens.push({ id: 'G-R' + (i + 1), kind: ar < 25 || thin ? 'buffer' : 'leftover', accessible: true, area: R(ar, 1), polygon: { outer: cleanRing(q.outer).map(v => [R(v[0], 2), R(v[1], 2)]), holes: [] }, note: 'Cut off a plot so that it is a rectangle: planted verge / leftover, never handed to a neighbour' }); });
  return { rectified: n, newPlots: split, left: kept };
}

/** Number of inward (reflex) corners of a ring that sit between sides longer than 0.3 m. */
function reflexCount(ring) {
  const sg = ringArea(ring) >= 0 ? 1 : -1; let n = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[(i + ring.length - 1) % ring.length], b = ring[i], c = ring[(i + 1) % ring.length];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (sg * cr < -1e-6 && dist(a, b) > 0.3 && dist(b, c) > 0.3) n++;
  }
  return n;
}

/** A plot outline with steps or teeth (two or more inward corners) is a pass's cut line, not a design. Its notches are filled (closing by 0.8 m) with land
 *  that nobody uses (leftover / buffer green or un-owned land); the fill never takes road, amenity, planted strip or another plot, and is accepted only if
 *  it removes the notches and adds at most 12 % (40 m2) to the plot. */
function squarePlots(L) {
  const ids = new Set(['leftover', 'buffer']);
  const solid = [...L.roads.map(r => r.polygon), ...L.amenities.map(a => a.polygon), ...L.greens.filter(g => !ids.has(g.kind)).map(g => g.polygon)];
  const plotsP = L.plots.map(p => ({ outer: p.outer, holes: [] }));
  let n = 0;
  L.plots.forEach((p, i) => {
    if (reflexCount(p.outer) < 2) return;
    const P0 = [{ outer: p.outer, holes: [] }], A0 = polyArea(P0[0]);
    let cand = offset(offset(P0, 0.8), -0.8); if (!cand.length) return;
    const bb = bbox(p.outer), near = (ring) => { const b2 = bbox(ring); return !(b2[0] > bb[2] + 3 || b2[2] < bb[0] - 3 || b2[1] > bb[3] + 3 || b2[3] < bb[1] - 3); };
    const others = [...solid.filter(q => near(q.outer)), ...plotsP.filter((q, j) => j !== i && near(q.outer))];
    if (others.length) cand = diff(cand, others);
    cand = cand.filter(q => polyArea(q) > 1).sort((a, b) => polyArea(b) - polyArea(a));
    if (!cand.length || (cand[0].holes || []).length) return;
    if (cand.length > 1 && polyArea(cand[1]) > 0.5) return;
    let ring = cleanRing(cand[0].outer, 0.05).map(q => [R(q[0], 2), R(q[1], 2)]);
    { const sm = simplifyRing(ring, 0.2); if (sm.length < ring.length && polysArea(diff([{ outer: sm }], [{ outer: ring }])) < 0.05) ring = sm; }
    const A1 = polyArea({ outer: ring });
    if (A1 > A0 + Math.min(40, 0.12 * A0) || A1 < A0 - 0.5 || reflexCount(ring) >= reflexCount(p.outer)) return;
    p.outer = ring; p.area = R(A1, 1); plotsP[i] = { outer: ring, holes: [] }; if (!(p.flags || []).includes('edge')) (p.flags = p.flags || []).push('edge'); n++;
  });
  return n;
}

/** Tiny leftover scraps (under 25 m2) are not worth showing as 'green': each is merged into the plot, garden or road it touches. */
function absorbSlivers(L) {
  for (const g of L.greens.filter(x => x.kind === 'leftover' && (x.area < 25 || (x.area < 70 && !offset([x.polygon], -2.2).length)))) { // scraps, and thin strips under 4.4 m wide
    const gp = g.polygon, near = offset([gp], 0.3);
    const targets = [
      ...L.plots.map(p => ({ kind: 'plot', ref: p, poly: { outer: p.outer }, max: 16 })),
      ...L.amenities.filter(a => !isUT(a.kind)).map(a => ({ kind: 'am', ref: a, poly: a.polygon, max: a.kind === 'park' ? 40 : 0 })),
    ].map(t => ({ ...t, c: interArea(near, [t.poly]) })).filter(t => t.c > 0.01).sort((a, b) => b.c - a.c);
    for (const t of targets) {
      // the scrap may have been partly taken by a neighbouring plot that grew over it: only its free part is joined
      let frag = gp;
      if (t.kind === 'plot') {
        const bb = bbox(gp.outer), near1 = (ring) => { const b2 = bbox(ring); return !(b2[0] > bb[2] + 1 || b2[2] < bb[0] - 1 || b2[1] > bb[3] + 1 || b2[3] < bb[1] - 1); }, others = [...L.plots.filter(q => q !== t.ref && near1(q.outer)).map(q => ({ outer: q.outer })), ...L.amenities.filter(am => near1(am.polygon.outer)).map(am => am.polygon), ...L.roads.filter(r => near1(r.polygon.outer)).map(r => r.polygon)];
        if (others.length && interArea([gp], others) > 0.01) { const pc = diff([gp], others).sort((x, y) => polyArea(y) - polyArea(x))[0]; if (!pc) continue; frag = pc; }
      }
      const u = union([t.poly], [frag]); if (u.length !== 1 || (u[0].holes || []).length) continue;
      if (t.max && u[0].outer.length > t.max) continue;
      const ring = u[0].outer.map(q => q.map(v => R(v)));
      if (t.kind === 'plot') { t.ref.outer = ring; t.ref.area = R(polyArea({ outer: ring }), 1); if (!(t.ref.flags || []).includes('edge')) (t.ref.flags = t.ref.flags || []).push('edge'); }
      else if (t.kind === 'am') { t.ref.polygon = { outer: ring, holes: [] }; t.ref.area = R(polyArea({ outer: ring }), 1); }
      else t.ref.polygon = { outer: ring, holes: [] };
      g.merged = true; break;
    }
  }
  L.greens = L.greens.filter(g => !g.merged);
}

/** Size, area and type must always agree: area = real polygon area, width = frontage on the road, depth = area / width (average depth for a trimmed or grown plot). */
/** The front line of a plot is the part of its outline that really lies on a road (longest road-touching side). */
function bestFrontEdge(ring, roadU) {
  let best = null;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], l = dist(a, b); if (l < 2) continue;
    const cov = interArea(strip([a, b], 0.5), roadU) / (l * 0.25); const len = l * Math.min(1, cov);
    // the point 1.2 m straight out from the middle of the front must be on the road (that is how access is judged)
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, cx = ring.reduce((s, q) => s + q[0], 0) / ring.length, cy = ring.reduce((s, q) => s + q[1], 0) / ring.length;
    let nx = -(b[1] - a[1]), ny = b[0] - a[0]; const nl0 = Math.hypot(nx, ny) || 1;
    { // outward = the side whose point 0.3 m away is NOT inside the plot (the centroid is on the wrong side of some edges of an L-shaped plot)
      const inA = inPoly([mx + nx / nl0 * 0.3, my + ny / nl0 * 0.3], { outer: ring, holes: [] }), inB = inPoly([mx - nx / nl0 * 0.3, my - ny / nl0 * 0.3], { outer: ring, holes: [] });
      if (inA && !inB) { nx = -nx; ny = -ny; } else if (inA === inB && nx * (mx - cx) + ny * (my - cy) < 0) { nx = -nx; ny = -ny; }
    }
    const nl = Math.hypot(nx, ny) || 1;
    const onRoad = dd => { const px = mx + nx / nl * dd, py = my + ny / nl * dd; return interArea([rect(px - 0.05, py - 0.05, px + 0.05, py + 0.05)], roadU) > 0.005; };
    if (cov > 0.5 && (onRoad(1.2) || onRoad(2.4)) && (!best || len > best.len)) best = { edge: [a, b], len }; // 2.4 m: a planted verge (tree row) may lie between the plot and the carriageway
  }
  return best;
}
/** A plot outline with a jog of a few centimetres (left by a clean-up pass) is a rectangle with a hair on it: merge the two corners of the jog or drop the corner,
 *  whichever changes the area least, while that stays under maxDA m2 in total. */
function dropTinyJogs(ring, maxDA = 0.4) {
  let r = ring.map(q => [q[0], q[1]]), used = 0, guard = 0;
  while (r.length > 4 && guard++ < 6) {
    const A0 = Math.abs(ringArea(r)); let best = null;
    for (let i = 0; i < r.length; i++) {
      const j = (i + 1) % r.length;
      const m = r.filter((_, k) => k !== i && k !== j); m.splice(Math.min(i, j) === 0 && j === 0 ? m.length : Math.min(i, j), 0, [(r[i][0] + r[j][0]) / 2, (r[i][1] + r[j][1]) / 2]);
      const d1 = Math.abs(Math.abs(ringArea(m)) - A0); if (!best || d1 < best.d) best = { d: d1, ring: m };
      { // a short edge between two long ones: let the long neighbours meet in one corner (the jog disappears, the sides stay straight)
        const n = r.length, h = r[(i + n - 1) % n], a = r[i], b = r[j], c = r[(j + 1) % n];
        if (dist(a, b) < 1.6) {
          const d1 = [a[0] - h[0], a[1] - h[1]], d2 = [c[0] - b[0], c[1] - b[1]], den = d1[0] * d2[1] - d1[1] * d2[0];
          if (Math.abs(den) > 1e-9) {
            const t = ((b[0] - h[0]) * d2[1] - (b[1] - h[1]) * d2[0]) / den, X = [h[0] + d1[0] * t, h[1] + d1[1] * t];
            if (dist(X, a) < 2.5 && dist(X, b) < 2.5) { const m2 = r.filter((_, k) => k !== i && k !== j); m2.splice(j === 0 ? m2.length : Math.min(i, j), 0, X); const d3 = Math.abs(Math.abs(ringArea(m2)) - A0); if (!best || d3 < best.d) best = { d: d3, ring: m2 }; }
          }
        }
      }
      const k2 = r.filter((_, k) => k !== i), d2 = Math.abs(Math.abs(ringArea(k2)) - A0); if (d2 < best.d) best = { d: d2, ring: k2 };
    }
    if (!best || used + best.d > maxDA) break;
    used += best.d; r = best.ring;
  }
  return r;
}

function finalizePlotMeasures(L, minA, minW) {
  const ru = L.roads.map(r => r.polygon); // not joined: only the few roads beside a plot are then compared with it, which is several times faster
  const land = [{ outer: L.site.outer, holes: L.site.holes || [] }];
  for (const p of L.plots) {
    // a slanted or notched boundary can leave a corner of a cut plot a metre or two outside the land: the plot is trimmed back to it
    if (polyArea({ outer: p.outer }) - interArea([{ outer: p.outer }], land) > 0.3) {
      const cut = inter([{ outer: p.outer }], land).sort((x, y) => polyArea(y) - polyArea(x))[0];
      if (cut) { p.outer = cut.outer.map(q => [R(q[0], 2), R(q[1], 2)]); if (!(p.flags || []).includes('edge')) (p.flags = p.flags || []).push('edge'); }
    }
    if (p.outer.length > 4 && !(p.flags || []).includes('edge')) { const t = dropTinyJogs(p.outer); if (t.length < p.outer.length) p.outer = t.map(q => [R(q[0], 2), R(q[1], 2)]); }
    // a plot that is still not a four-cornered shape after the jogs are gone was cut by something (a boundary slant, a neighbour): it is shown as a trimmed plot, with its real sides, never as a clean one
    if (p.outer.length > 4 && !(p.flags || []).includes('edge')) (p.flags = p.flags || []).push('edge');
    const A = polyArea({ outer: p.outer }); p.area = R(A, 1);
    // keep the planned front (the side the plot was designed to face the road with) while it still lies on a road; only when it no longer does, take the longest road-touching side
    const f0 = p.frontEdge && p.frontEdge.length >= 2 ? p.frontEdge : null, l0 = f0 ? dist(f0[0], f0[1]) : 0;
    const cov0 = f0 && l0 > 1 ? interArea(strip(f0, 0.5), ru) / (l0 * 0.25) : 0;
    const best = cov0 > 0.5 ? { edge: f0, len: Math.abs(l0 - p.w) < 0.05 ? p.w : l0 } : bestFrontEdge(p.outer, ru); if (best) { p.frontEdge = best.edge.map(q => q.map(v => R(v))); }
    const fe = p.frontEdge, wf = best ? best.len : fe && fe.length >= 2 ? dist(fe[0], fe[1]) : p.w;
    if (Math.abs(p.w * p.d - A) > 0.5 || (p.flags || []).includes('edge')) { p.w = R(wf > 1 ? wf : p.w); p.d = R(p.w > 0 ? A / p.w : p.d); }
    p.grownPct = p.planned ? Math.round((A / p.planned - 1) * 100) : 0;
    p.sides = plotSides(p.outer, p.frontEdge); p.shape = plotShape(p.outer); // real side lengths: for a plot that is not a rectangle, w and d are NOT sides of it
    // A nearly rectangular four-sided plot can still have unequal opposite
    // sides after clipping at a slanted boundary. It must be reported as an
    // edge plot instead of claiming one exact width/depth for every side.
    if (p.shape === 'rectangle' && p.sides.length === 4 && (Math.abs(p.sides[0] - p.sides[2]) > 0.15 || Math.abs(p.sides[1] - p.sides[3]) > 0.15)) {
      if (!(p.flags || []).includes('edge')) (p.flags = p.flags || []).push('edge');
    }
    // a plot that IS a rectangle shows exactly its real front and side lengths (the planned w and area / w can differ from them by a few decimetres after the clean-up passes)
    if (p.shape === 'rectangle' && p.sides.length === 4 && (Math.abs(p.w - p.sides[0]) > 0.05 || Math.abs(p.d - p.sides[1]) > 0.05)) { p.w = R(p.sides[0]); p.d = R(p.sides[1]); }
  }
  // a plot that ended up below the legal minimum (area or width), or that no longer has a road in front of it, is not a plot:
  // its land is returned to the layout as open green so nothing is left unaccounted
  const bad = L.plots.filter(p => {
    if (p.area + 0.01 < minA || Math.min(p.w, p.d) + 0.01 < minW) return true;
    const fe = p.frontEdge; if (!fe) return true;
    const mx = (fe[0][0] + fe[1][0]) / 2, my = (fe[0][1] + fe[1][1]) / 2, cx = p.outer.reduce((s, q) => s + q[0], 0) / p.outer.length, cy = p.outer.reduce((s, q) => s + q[1], 0) / p.outer.length;
    let nx = -(fe[1][1] - fe[0][1]), ny = fe[1][0] - fe[0][0]; if (nx * (mx - cx) + ny * (my - cy) < 0) { nx = -nx; ny = -ny; } const nl = Math.hypot(nx, ny) || 1;
    return !inPolys([mx + nx / nl * 1.2, my + ny / nl * 1.2], ru);
  });
  { // a plot whose building envelope (plot minus the front / rear / side setbacks of MP Rules 46 and 56) is empty cannot be built on: it is not sold as a plot
    const idx = roadIndex(L.roads);
    for (const p of L.plots) if (!bad.includes(p)) { const e = plotEnvelope(p, idx); if (!(e.area > 0)) { bad.push(p); p.unbuildable = true; } }
  }
  if (bad.length) {
    L.plots = L.plots.filter(p => !bad.includes(p));
    bad.forEach((p, i) => L.greens.push({ id: 'G-X' + (i + 1), kind: 'leftover', accessible: false, area: p.area, polygon: { outer: p.outer, holes: [] }, note: p.unbuildable ? 'Unallocated land: the former plot has no buildable envelope after setbacks (MP Rules 46, 56)' : 'Unallocated land: the former plot fell below the legal minimum or lost road frontage' }));
  }
}

/**
 * The boundary margin (setback ring) is real land. Instead of leaving it as a useless green line, each piece of it is given to the
 * plot / garden / road it touches: edge plots reach the boundary, gardens and roads run to it. Whatever cannot be merged cleanly
 * (no neighbour, or the merge would make an untidy shape) stays as the margin, still counted in the land budget.
 */
function absorbBoundaryMargin(L) {
  const bi = L.greens.findIndex(g => g.kind === 'buffer'); if (bi < 0) return;
  const bufs = L.greens.filter(g => g.kind === 'buffer');
  let ring = unionAll(bufs.map(g => [g.polygon]));
  if (!ring.length) return;
  const tryMerge = (poly, maxCorners) => {
    const near = inter(ring, offset([poly], 0.75)).filter(p => polyArea(p) > 0.05);
    let cur = poly, taken = [];
    for (const cp of near) {
      if (interArea(offset([cp], 0.25), [cur]) < 0.02) continue;
      const u = union([cur], [cp]); if (u.length !== 1 || (u[0].holes || []).length) continue;
      if (maxCorners && u[0].outer.length > maxCorners) continue;
      if (reflexCount(u[0].outer) > Math.max(1, reflexCount(cur.outer))) continue; // a merge must not leave a step or a tooth in the outline
      cur = { outer: u[0].outer.map(q => q.map(v => R(v))), holes: [] }; taken.push(cp);
    }
    if (!taken.length) return null;
    return { poly: cur, taken };
  };
  const consume = (taken) => { ring = diff(ring, taken); };
  for (const p of L.plots) {
    const r = tryMerge({ outer: p.outer }, 16); if (!r) continue;
    p.outer = r.poly.outer; p.area = R(polyArea(r.poly), 1); if (!(p.flags || []).includes('edge')) (p.flags = p.flags || []).push('edge'); consume(r.taken);
  }
  for (const a of L.amenities) {
    if (isUT(a.kind)) continue;
    const r = tryMerge(a.polygon, 0); if (!r) continue;
    a.polygon = r.poly; a.area = R(polyArea(r.poly), 1); consume(r.taken);
  }
  for (const g of L.greens) {
    if (g.kind === 'buffer') continue;
    const r = tryMerge(g.polygon, 0); if (!r) continue;
    g.polygon = r.poly; g.area = R(polyArea(r.poly), 1); consume(r.taken);
  }
  for (const rd of L.roads) {
    const r = tryMerge(rd.polygon, 0); if (!r) continue;
    rd.polygon = r.poly; consume(r.taken);
  }
  // what is still left stays as the (undrawn) margin
  L.greens = L.greens.filter(g => g.kind !== 'buffer');
  ring.filter(p => polyArea(p) > 4).forEach((p, i) => L.greens.push({ id: 'G-B' + (i + 1), kind: 'buffer', area: R(polyArea(p), 1), polygon: p }));
}

function anchorFor(kind, bb, ent, far, place) {
  const [x0, y0, x1, y1] = bb, W = x1 - x0, H = y1 - y0, cx = (x0 + x1) / 2;
  if (kind === 'custom' || place) switch (place) {
    case 'entry': return [ent[0] + W * 0.05, ent[1] + H * 0.12];
    case 'centre': return [cx, y0 + H * 0.5];
    case 'far': return far;
    case 'edge': return [x0 + W * 0.9, y0 + H * 0.5];
    default: if (kind === 'custom') return [cx + W * 0.15, y0 + H * 0.35];
  }
  switch (kind) {
    case 'park': return [cx, y0 + H * 0.5];
    case 'clubhouse': return [ent[0] + W * 0.12, ent[1] + H * 0.22];
    case 'commercial': return [ent[0], ent[1] + 6];
    case 'temple': return [x0 + W * 0.85, y0 + H * 0.82];
    case 'utility': return far;
    case 'substation': return far;
    case 'sports': return [x0 + W * 0.2, y0 + H * 0.7];
    case 'kids': return [cx + W * 0.1, y0 + H * 0.45];
    case 'community': return [cx - W * 0.1, y0 + H * 0.4];
    default: return far;
  }
}

/** A regular polygon approximating a circle. */
function circlePoly(c, r, n = 24) { return { outer: Array.from({ length: n }, (_, i) => [c[0] + r * Math.cos(i * 2 * Math.PI / n), c[1] + r * Math.sin(i * 2 * Math.PI / n)]), holes: [] }; }

/** Distance from a point to a ring (0 inside it). */
function distToRing(pt, ring) {
  if (inPolys(pt, [{ outer: ring, holes: [] }])) return 0;
  let best = 1e9;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / l2));
    best = Math.min(best, Math.hypot(pt[0] - (a[0] + t * dx), pt[1] - (a[1] + t * dy)));
  }
  return best;
}

function packRow(row, F, type, bandKey, out, lim) {
  // F: free polys (frame). Pack plots left-to-right in each free component of the row strip.
  const [xmin, , xmax] = polysBBox(F);
  const strip_ = inter(F, [rect(xmin - 1, row.y0, xmax + 1, row.y1)]);
  const w = type.w, d = row.y1 - row.y0;
  const comps = strip_.map(p => ({ p, bb: bbox(p.outer) })).sort((a, b) => a.bb[0] - b.bb[0]);
  for (const c of comps) {
    let x = c.bb[0] - 1e-6, last = null;
    const placed = [];
    while (x + w <= c.bb[2] + 1e-6) {
      const cand = rect(x, row.y0, x + w, row.y1);
      if (inPolys([x + w / 2, (row.y0 + row.y1) / 2], [c.p]) && interArea([c.p], [cand]) >= 0.997 * w * d) {
        const pl = { x0: x, x1: x + w, y0: row.y0, y1: row.y1, face: row.face, fdir: [0, row.face], type, block: bandKey, stretched: false };
        placed.push(pl); last = pl; x += w;
      } else { x += 0.6; last = x > (last ? last.x1 + 1.2 : -1e9) ? null : last; }
    }
    // Plot size is not fixed: the land left at the end of a run of plots is shared out. The run is re-cut into the same number of plots
    // (each a little wider) or one more plot (each a little narrower), whichever stays closest to the asked size and inside the legal minimum.
    // Only if neither fits does the old rule apply (the last plot takes up to 12 % slack). This is what stops left-over strips from existing.
    const fits = (x0, x1) => interArea([c.p], [rect(x0, row.y0, x1, row.y1)]) >= 0.997 * (x1 - x0) * d;
    const minW = Math.max(lim.minW || 0, w - 0.02), maxW = 1.4 * w; // the chosen plot width is a floor: spare land makes plots wider, never narrower
    for (let i = 0; i < placed.length;) {
      let j = i; while (j + 1 < placed.length && Math.abs(placed[j + 1].x0 - placed[j].x1) < 1e-6) j++;
      const m = j - i + 1, xs = placed[i].x0;
      let xe = placed[j].x1;
      for (let e = 1.0 * w; e > 0.15; e -= 0.15) if (xe + e <= c.bb[2] + 1e-6 && fits(xs, xe + e)) { xe += e; break; }
      if (lim.exact) { // exact-size mode: every plot keeps the chosen width; the land left at the end of the run is split between the two end plots (corner plots)
        if (fits(xs, xe)) {
          const slack = xe - xs - m * w, half = m > 1 ? slack / 2 : slack;
          for (let k = 0; k < m; k++) {
            const x0 = xs + k * w + (k === 0 ? 0 : (m > 1 ? half : 0)), x1 = x0 + w + (k === 0 ? (m > 1 ? half : slack) : 0) + (k === m - 1 && m > 1 ? half : 0);
            out.push({ x0, x1, y0: row.y0, y1: row.y1, face: row.face, fdir: [0, row.face], type, block: bandKey, stretched: x1 - x0 - w > 0.05 });
          }
          lim.n += m;
        } else for (let k = i; k <= j; k++) { out.push(placed[k]); lim.n++; }
        i = j + 1; continue;
      }
      const L = xe - xs, opts = [m, m + 1].filter(n => { const w2 = L / n; return w2 >= minW && w2 <= maxW && (!lim.minA || w2 * d >= lim.minA); }).sort((p, q) => Math.abs(L / p - w) - Math.abs(L / q - w));
      const n = opts.length ? opts[0] : m, w2 = opts.length ? L / n : w;
      if (opts.length && fits(xs, xe)) {
        for (let k = 0; k < n; k++) out.push({ x0: xs + k * w2, x1: xs + (k + 1) * w2, y0: row.y0, y1: row.y1, face: row.face, fdir: [0, row.face], type, block: bandKey, stretched: Math.abs(w2 - w) > 0.05 });
        lim.n += n;
      } else {
        for (let k = i; k <= j; k++) { out.push(placed[k]); lim.n++; }
        const lp = placed[j];
        for (let e = 0.12 * w; e > 0.2; e -= 0.2) {
          if (lp.x1 + e <= c.bb[2] + 1e-6 && fits(lp.x0, lp.x1 + e)) { lp.x1 += e; lp.stretched = true; break; }
        }
      }
      i = j + 1;
    }
  }
}

function overlaps(a, b) { return a.x0 < b.x1 - 0.01 && b.x0 < a.x1 - 0.01 && a.y0 < b.y1 - 0.01 && b.y0 < a.y1 - 0.01; }
const SIDES = [[0, 1], [0, -1], [1, 0], [-1, 0]];
function sidePts(r) { const mx = (r.x0 + r.x1) / 2, my = (r.y0 + r.y1) / 2, g = 1.2; return [[mx, r.y1 + g], [mx, r.y0 - g], [r.x1 + g, my], [r.x0 - g, my]]; }

/** Second pass: pack leftover pockets with extra plots (both orientations) that touch a road. */
function fillPass(leftovers, types, roadsAll, raw, placedArea, lim = {}) {
  const out = [];
  const sorted = leftovers.slice().sort((a, b) => polyArea(b) - polyArea(a));
  for (const P of sorted) {
    if (polyArea(P) < Math.min(...types.map(t => t.w * t.d)) * 0.95) continue;
    const bb = bbox(P.outer);
    const order = types.slice().sort((a, b) => ((placedArea[a.id] || 0) / (a.share * a.w * a.d || 1)) - ((placedArea[b.id] || 0) / (b.share * b.w * b.d || 1)));
    for (let y = bb[1]; y < bb[3]; y += 1) for (let x = bb[0]; x < bb[2]; x += 1) {
      let done = false;
      for (const t of order) { if (done) break;
        // native size first, then flexed sizes: same area, shallower / wider (plot size is not fixed, a strip that is too shallow for the
        // asked depth still becomes plots instead of a pocket garden)
        const dims = [[t.w, t.d], [t.d, t.w]];
        for (const [w, d] of dims) {
          if (w * d < Math.max(lim.minA || 0, t.w * t.d * 0.999)) continue; // never smaller than the chosen plot size
          const r = { x0: x, x1: x + w, y0: y, y1: y + d };
          if (r.x1 > bb[2] + 0.01 || r.y1 > bb[3] + 0.01) continue;
          const pts = [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1], [(r.x0 + r.x1) / 2, r.y0], [(r.x0 + r.x1) / 2, r.y1], [r.x0, (r.y0 + r.y1) / 2], [r.x1, (r.y0 + r.y1) / 2], [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2]];
          if (!pts.every(q => inPoly(q, P))) continue;
          if (raw.some(o => overlaps(r, o)) || out.some(o => overlaps(r, o))) continue;
          const sp = sidePts(r); const hits = sp.map(q => inPolys(q, roadsAll));
          if (!hits.some(Boolean)) continue;
          if (interArea([P], [rect(r.x0, r.y0, r.x1, r.y1)]) < 0.997 * w * d) continue;
          // front side: road side, preferring the long side
          let k = -1, kl = -1; hits.forEach((h, i) => { if (h) { const l = i < 2 ? w : d; if (l > kl) { kl = l; k = i; } } });
          out.push({ ...r, face: SIDES[k][1] || 0, fdir: SIDES[k], type: t, block: 'F', stretched: Math.abs(w - t.w) + Math.abs(d - t.d) > 0.05, filled: true });
          placedArea[t.id] = (placedArea[t.id] || 0) + w * d; done = true; break;
        }
      }
    }
  }
  return out;
}

export function buildCandidate(brief, styleIn, params = {}) {
  let style = styleIn, sty = STYLES[style];
  if (style === 'ring') { // a 9 m perimeter loop would eat ~30 % of a small site: use short grid blocks instead
    style = 'grid'; sty = { ...STYLES.grid, name: 'Short Blocks', short: 'Grid with extra cross streets — short blocks, every plot near a junction.', logic: 'On a small site a perimeter ring road would consume about a third of the land, so this variant uses closely spaced cross streets instead. Short blocks give many corner plots and several routes through the colony.', moves: ['Cross streets about every 4–5 plot widths', 'Many corner plots', 'Several routes in and out of each block'], tradeoff: 'More corner plots and connectivity, but more road area than the plain grid.', Lb: 0.7 };
  }
  const types = brief.plotTypes;
  const entry = pickEntry(brief.site, brief.entry, brief.roadSideEdges, gateNorth(brief), contextRoads(brief));
  const phi = Math.PI / 2 - Math.atan2(entry.normal[1], entry.normal[0]);
  const fw = p => rotPoly(p, phi), bk = p => rotPoly(p, -phi);
  const S0 = { outer: ensureCCW(brief.site.outer), holes: brief.site.holes || [] };
  const S = fw(S0), S_ = [S];
  const siteArea = polyArea(S);
  const ent = rotPt(entry.xy, phi);
  // Auto road widths come from the selected state's rule table (road width by length served), not from a fixed set:
  //   entry/spine and streets = width for the longest straight run (the colony's length; entry never below 12 m, street never below 9 m),
  //   lane = width for one block length (never below 7.5 m). Custom widths in the brief override all of it.
  const autoRoads = () => {
    const P = PROFILES[brief.profile] || PROFILES.SAFE, tbl = P.roadByLen;
    const avgW0 = types.reduce((s, t) => s + t.share * t.w, 0) / 100, runPl0 = brief.options?.runPlots || 12;
    const Lb0 = Math.min(130, Math.max(30, runPl0 * avgW0 * sty.Lb * (params.lbScale || 1)));
    const bbS = polysBBox(S_);
    // a road's required width depends on the length of the straight road: use the longest straight run that actually fits INSIDE the site
    // (not the bounding box of an irregular boundary, which overstates it and makes every street needlessly wide)
    const colonyLen = (() => {
      let m = 0;
      for (let t = bbS[0]; t <= bbS[2]; t += 12) for (const p of inter(S_, [rect(t - 0.4, bbS[1] - 1, t + 0.4, bbS[3] + 1)])) { const b = bbox(p.outer); m = Math.max(m, b[3] - b[1]); }
      for (let t = bbS[1]; t <= bbS[3]; t += 12) for (const p of inter(S_, [rect(bbS[0] - 1, t - 0.4, bbS[2] + 1, t + 0.4)])) { const b = bbox(p.outer); m = Math.max(m, b[2] - b[0]); }
      return Math.max(m, 30);
    })();
    if (P.lenFromWider) { // MP Rule 38(6): width follows the distance to the next WIDER road, not the colony length
      const half = Math.max(ent[0] - bbS[0], bbS[2] - ent[0]), main = Math.max(12, reqRoadWidth(tbl, colonyLen)), hor = Math.max(9, reqRoadWidth(tbl, half)), vert = Math.max(7.5, reqRoadWidth(tbl, 150));
      return { main, street: hor, lane: vert, vert };
    }
    const street = Math.max(9, reqRoadWidth(tbl, colonyLen)); // the compliance check measures the longest straight run of a class, which here spans the colony
    return { main: Math.max(12, reqRoadWidth(tbl, colonyLen)), street, lane: style === 'tight' ? street : Math.max(7.5, reqRoadWidth(tbl, Lb0)) };
  };
  const R_ = brief.roads.auto !== false ? autoRoads() : brief.roads;
  const mainW = style === 'tight' ? Math.min(R_.main, 12) : R_.main;
  const swV = R_.vert ?? (style === 'tight' ? R_.lane : R_.street);
  const split = R_.vert != null; // MP: horizontal streets (street class) and vertical cross streets (lane class) get different widths
  const swH = split ? R_.street : sty.hRoad === 'lane' ? R_.lane : R_.street;
  const swLoop = split ? swH : swV;
  const D = offset(S_, -brief.boundarySetback);
  if (!D.length) throw new Error('Boundary setback is larger than the site');
  const bb0 = polysBBox(D);
  const avgW = types.reduce((s, t) => s + t.share * t.w, 0) / 100;
  const runPl = brief.options?.runPlots || 12; const Lb = Math.min(130, Math.max(30, runPl * avgW * sty.Lb * (params.lbScale || 1)));
  const roadPieces = { main: [], loop: [], street: [], lane: [] };
  const reservedAm = [], reservedGreen = [], vxs = []; let medianOpenings = [];
  let Dwork = D;

  // ring road
  if (style === 'ring') {
    const Din = offset(D, -swLoop);
    if (Din.length) { roadPieces.loop.push(...diff(D, Din)); Dwork = Din; }
  }
  const rotBack = (P, ang) => P.map(p => ({ outer: p.outer.map(q => rotPt(q, ang)), holes: (p.holes || []).map(h => h.map(q => rotPt(q, ang))) }));
  const bb = polysBBox(Dwork);
  const [xmin, ymin, xmax, ymax] = bb;
  const needOf = a => a.area ?? (a.pct != null ? a.pct / 100 * siteArea : 0);

  // collector
  const half = style === 'greenspine' ? 13 : mainW / 2;
  const cx = ent[0];
  if (style === 'greenspine') {
    roadPieces.main.push(...strip([[cx - 8.5, ent[1] - 3], [cx - 8.5, ymax + 2]], 9), ...strip([[cx + 8.5, ent[1] - 3], [cx + 8.5, ymax + 2]], 9));
    // the gate opens onto a paved approach (the full width of the boulevard, 20 m deep: room for vehicles to queue and turn); the planted median starts after it
    roadPieces.main.push(rect(cx - 13, ent[1] - 3, cx + 13, ent[1] + 20));
  } else roadPieces.main.push(...strip([[cx, ent[1] - 3], [cx, ymax + 2]], mainW));

  // vertical cross streets
  const pitch = Lb + swV;
  const phase = params.phase ?? 1;
  if (true) {
    for (const dir of [-1, 1]) {
      for (let k = 0; k < 12; k++) {
        const xv = cx + dir * (half + Lb * phase + swV / 2 + k * pitch);
        if (xv < xmin - swV || xv > xmax + swV) break;
        vxs.push(xv);
        roadPieces[split || (sty.hRoad === 'lane' && style === 'tight') ? 'lane' : 'street'].push(...strip([[xv, ymin - 2], [xv, ymax + 2]], swV));
      }
    }
  }

  // park hub
  if (style === 'hub') {
    const park = brief.amenities.find(a => a.kind === 'park');
    const need = Math.max(needOf(park || { pct: 10 }), siteArea * 0.08);
    const w = Math.sqrt(need * 1.3), h = need / w;
    const c = ringCentroid(D[0].outer);
    const pr = rect(c[0] - w / 2, c[1] - h / 2, c[0] + w / 2, c[1] + h / 2);
    const ringRoad = diff(offset([pr], swLoop), [pr]);
    roadPieces.loop.push(...ringRoad);
    reservedAm.push({ id: 'park', kind: 'park', name: park?.name || 'Central park', polygon: pr, fixed: true });
  }

  // horizontal streets + bands
  const { bands, streets } = buildBands(Dwork, bb, types, swH, { startSingle: style !== 'ring', fromTop: !!params.fromTop, exact: (brief.plotFit !== 'stretch' && !brief.targetPlots) });
  for (const [a, b] of streets) roadPieces[style === 'tight' && !split ? 'lane' : 'street'].push(rect(xmin - 2, a, xmax + 2, b));

  // assemble road polygons
  const parkRects = reservedAm.map(r => r.polygon);
  const clipD = ps => inter(ps, D);
  let rMain = inter(roadPieces.main, S_);
  let rLoop = clipD(roadPieces.loop);
  let rStreet = clipD(unionAll(roadPieces.street.map(p => [p])));
  let rLane = clipD(unionAll(roadPieces.lane.map(p => [p])));
  if (style === 'greenspine') { // the planted median is one continuous strip with openings only at chosen streets about 110 m apart (vehicles drive on the left: left turns need no opening, right turns and U-turns use the openings); every other street stops at the kerb of the carriageway
    const y0 = ent[1] + 20, y1 = ymax + 2, open = []; let last = y0 - 85;
    for (const [a, b] of streets.map(([p, q]) => p < q ? [p, q] : [q, p]).sort((p, q) => p[0] - q[0])) if (a > y0 + 20 && b < y1 - 12 && a - last >= 110) { open.push([a, b]); last = b; }
    let segs = [[y0, y1]];
    for (const [a, b] of open) segs = segs.flatMap(([s0, s1]) => a >= s0 && b <= s1 ? [[s0, a], [b, s1]] : [[s0, s1]]);
    segs = segs.filter(([s0, s1]) => s1 - s0 > 8);
    const med = segs.map(([s0, s1]) => rect(cx - 4, s0, cx + 4, s1));
    med.forEach(p => reservedGreen.push({ kind: 'strip', polygon: p }));
    if (med.length) { rStreet = diff(rStreet, med); rLane = diff(rLane, med); }
    medianOpenings = open.map(([a, b]) => R((a + b) / 2, 1));
  }
  // additional gates: a street from each gate inward until it meets the road system
  const gates = [{ xy: entry.xy, normal: entry.normal, edge: entry.edge, width: mainW, linked: true, primary: true, role: 'entry' }];
  const preRoads = unionAll([rMain, rLoop, rStreet, rLane].filter(a => a.length));
  // The planner decides how many gates the site can carry: about one per 30,000 m2 and one per 250 m of boundary frontage;
  // a typed number is only a wish and is capped to that (the cap is reported in layout.params).
  const perim = ringPerimeter(brief.site.outer), maxGates = Math.max(1, Math.min(10, Math.floor(siteArea / 9000), Math.floor(perim / 110)));
  const autoGates = siteArea < 12000 ? 1 : siteArea < 60000 ? 2 : siteArea < 120000 ? 3 : 4;
  const wantGates = Math.max(1, Math.min(brief.entryCount | 0 ? brief.entryCount | 0 : autoGates, maxGates));
  // gate roads follow the street grid (never slanted into it): the direction is snapped to the nearest grid axis
  const gridSnap = (v) => { let b = null, bd = -2; for (const a of [[1, 0], [0, 1], [-1, 0], [0, -1]]) { const w = rotPt(a, -phi), d = w[0] * v[0] + w[1] * v[1]; if (d > bd) { bd = d; b = w; } } return b; };
  for (const g0 of pickExtraGates(brief.site, rotBack(D, -phi), entry, wantGates, brief.roadSideEdges, brief.entries || [], gridSnap)) {
    let g = g0, gf = rotPt(g.xy, phi); const nf = rotPt(gridSnap(g.normal), phi);
    { // a secondary gate sits at the end of a street (the nearest one within 45 m along the boundary), so its road runs straight into the colony instead of a short dog-leg to a cross street
      const alongX = Math.abs(nf[0]) > 0.7, cands = alongX ? streets.map(([a, b]) => (a + b) / 2) : vxs;
      let best = null; for (const c of cands) { const d = Math.abs(c - (alongX ? gf[1] : gf[0])); if (d > 0.5 && d <= 45 && (!best || d < best.d)) best = { c, d }; }
      if (best) {
        const start = alongX ? [gf[0] + nf[0] * 30, best.c] : [best.c, gf[1] + nf[1] * 30]; let last = null;
        for (let t = 0; t < 140; t += 0.25) { const q = [start[0] - nf[0] * t, start[1] - nf[1] * t]; if (inPolys(q, D)) last = q; else if (last) break; }
        if (last) {
          const w = rotPt(last, -phi), ea = brief.site.outer[g.edge], eb = brief.site.outer[(g.edge + 1) % brief.site.outer.length];
          const dx = eb[0] - ea[0], dy = eb[1] - ea[1], tt = Math.max(0, Math.min(1, ((w[0] - ea[0]) * dx + (w[1] - ea[1]) * dy) / (dx * dx + dy * dy || 1))), onEdge = Math.hypot(w[0] - (ea[0] + dx * tt), w[1] - (ea[1] + dy * tt)) <= 1.6;
          const apart = gates.every(o => dist(o.xy, w) >= 40);
          if (onEdge && apart) { g = { ...g0, xy: w.map(v => R(v)) }; gf = rotPt(g.xy, phi); }
        }
      }
    }
    let hit = null;
    for (let t = 4; t < 320; t += 1) { const q = [gf[0] + nf[0] * t, gf[1] + nf[1] * t]; if (inPolys(q, preRoads) && t > swV) { hit = t; break; } }
    if (hit == null) { gates.push({ xy: g.xy, normal: g.normal, edge: g.edge, width: swV, linked: false }); continue; }
    const sp = strip([[gf[0] - nf[0] * 3, gf[1] - nf[1] * 3], [gf[0] + nf[0] * (hit + 1), gf[1] + nf[1] * (hit + 1)]], split ? swH : swV);
    rStreet = unionAll([...rStreet, ...inter(sp, S_)].map(p => [p]));
    gates.push({ xy: g.xy, normal: g.normal, edge: g.edge, width: swV, linked: true, len: R(hit, 0), role: 'exit' });
  }
  // a road must keep its full carriageway width: wedges/tapers left where the boundary clips it are removed
  const removeNarrow = (ps, w, ctx = []) => {
    if (!ps.length) return ps;
    // ctx = roads this class joins (collector, park ring): a piece that bridges them is a junction, not a wedge
    const r = Math.max(1, w / 2 - 0.3), whole = ctx.length && style === 'greenspine' ? unionAll([...ps, ...ctx].map(p => [p])) : ps, opened = offset(offset(whole, -r), r);
    const big = diff(ps, opened).filter(p => polyArea(p) > 6);
    return (big.length ? diff(ps, big) : ps).filter(p => polyArea(p) > 20);
  };
  rMain = removeNarrow(rMain, style === 'greenspine' ? 9 : mainW); rLoop = removeNarrow(rLoop, swLoop); rStreet = removeNarrow(rStreet, R_.street); rLane = removeNarrow(rLane, R_.lane);
  if (parkRects.length) { rStreet = diff(rStreet, parkRects.map(p => ({ outer: p.outer }))); rLane = diff(rLane, parkRects); } rStreet = removeNarrow(rStreet, R_.street); rLane = removeNarrow(rLane, R_.lane);
  // street/lane pieces left narrower than their width once the collector and park ring are cut out are removed BEFORE connectivity is decided
  rStreet = removeNarrow(diff(rStreet, rMain.concat(rLoop)), R_.street, rMain.concat(rLoop)); rLane = removeNarrow(diff(rLane, rMain.concat(rLoop, rStreet)), R_.lane, rMain.concat(rLoop, rStreet));
  // close gaps: where two road ends face each other along a street line with only a short strip of land between them
  // (a "pocket garden" in the middle of a street), the street is simply continued so the roads really connect
  {
    const net = () => unionAll([rMain, rLoop, rStreet, rLane].filter(a => a.length));
    const bridges = [], bridgesV = [];
    const scan = (vertical, pos, w) => {
      const th = 0.4, line = vertical ? rect(pos - th, ymin - 3, pos + th, ymax + 3) : rect(xmin - 2, pos - th, xmax + 2, pos + th);
      const segs = inter([line], net()).map(c => { const b = bbox(c.outer); return vertical ? [b[1], b[3]] : [b[0], b[2]]; }).sort((p, q) => p[0] - q[0]);
      for (let i = 0; i + 1 < segs.length; i++) {
        const g0 = segs[i][1], g1 = segs[i + 1][0], gap = g1 - g0; if (gap < 0.3 || gap > 45) continue;
        const sp = vertical ? rect(pos - w / 2, g0 - 0.5, pos + w / 2, g1 + 0.5) : rect(g0 - 0.5, pos - w / 2, g1 + 0.5, pos + w / 2);
        const inside = inter([sp], D), blocked = [...parkRects, ...reservedGreen.map(g => g.polygon)]; if (interArea([sp], blocked) > 1) continue; if (polysArea(inside) >= 0.9 * polyArea(sp)) (vertical && split ? bridgesV : bridges).push(...inside);
      }
    };
    for (const [a, b] of streets) scan(false, (a + b) / 2, R_.street);
    for (const xv of vxs) scan(true, xv, split ? swV : R_.street);
    if (bridges.length && style !== 'hub') rStreet = unionAll([...rStreet, ...bridges].map(p => [p]));
    if (bridgesV.length && style !== 'hub') rLane = unionAll([...rLane, ...bridgesV].map(p => [p]));
  }
  // prune roads not connected to the collector
  let allRoads = unionAll([rMain, rLoop, rStreet, rLane].filter(a => a.length));
  // keep only the road system that is connected to the gate; detached fragments are dropped (they cannot be reached)
  const gateBox = rect(ent[0] - 5, ent[1] - 5, ent[0] + 5, ent[1] + 5);
  let conn = allRoads.filter(p => interArea([p], [gateBox]) > 0.5);
  if (!conn.length) conn = allRoads.filter(p => interArea([p], rMain) > 0.5);
  // detached road pieces are first re-joined to the network by a short connector street (so far-away parts of the site stay usable);
  // only pieces that cannot be joined within 140 m are dropped
  {
    let rest = allRoads.filter(p => !conn.includes(p));
    for (let it = 0; it < 8 && rest.length && conn.length; it++) {
      let best = null;
      // the connector runs straight along the street grid (4 axis directions) from the loose piece to the connected network, inside the site
      rest.forEach((p, pi) => {
        const pts = []; p.outer.forEach((q, i) => { pts.push(q); const r2 = p.outer[(i + 1) % p.outer.length]; pts.push([(q[0] + r2[0]) / 2, (q[1] + r2[1]) / 2]); });
        for (const a of pts) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          for (let t = 1.5; t <= 320; t += 1) {
            const q = [a[0] + dx * t, a[1] + dy * t];
            if (!inPolys(q, D)) break;
            if (inPolys(q, conn)) { if (!best || t < best.d) best = { d: t, a, b: q, pi }; break; }
          }
        }
      });
      if (!best || best.d > 320) break;
      const conPoly = inter(strip([best.a, best.b], R_.street), D);
      conn = unionAll([...conn, ...rest[best.pi] ? [rest[best.pi]] : [], ...conPoly].map(p => [p]));
      rStreet = unionAll([...rStreet, ...conPoly].map(p => [p])); // the connector is a real street: it must be drawn and counted as road
      allRoads = unionAll([...allRoads, ...conPoly].map(p => [p]));
      conn = allRoads.filter(p => interArea([p], [gateBox]) > 0.5); if (!conn.length) break;
      rest = allRoads.filter(p => !conn.includes(p));
    }
  }
  const droppedRoad = allRoads.reduce((t, p) => t + polyArea(p), 0) - conn.reduce((t, p) => t + polyArea(p), 0);
  if (conn.length) allRoads = conn;
  const rClip = x => inter(x, allRoads);
  rLoop = diff(rClip(rLoop), rMain); rStreet = diff(rClip(rStreet), rMain.concat(rLoop)); rLane = diff(rClip(rLane), rMain.concat(rLoop, rStreet)); rMain = rClip(rMain);
  { // tapering wedges of street (where a street runs into a slanted boundary) are removed, but only when the road network stays in one piece
    const compCount = () => unionAll([rMain, rLoop, rStreet, rLane].filter(a => a.length)).filter(p => polyArea(p) > 30).length;
    const base = compCount();
    const trim = (get, set, w) => {
      const ps = get(); if (!ps.length) return;
      const r = Math.max(1, w / 2 - 0.3), opened = offset(offset(ps, -r), r);
      for (const np of diff(ps, opened).filter(p => polyArea(p) > 6)) {
        const keep = get(), cand = diff(keep, [np]); set(cand);
        if (compCount() > base) { // cutting it off would split the road network: the wedge is widened to the full carriageway instead (clipped to the site)
          set(keep);
          const wide = inter(offset([np], w), S_).filter(q => polyArea(q) > 6);
          if (wide.length) set(unionAll([...get(), ...wide].map(q => [q])));
        }
      }
      set(get().filter(p => polyArea(p) > 20));
    };
    trim(() => rStreet, v => { rStreet = v; }, R_.street); trim(() => rLane, v => { rLane = v; }, R_.lane);
    allRoads = unionAll([rMain, rLoop, rStreet, rLane].filter(x => x.length)); // widened wedges are road land: plots and amenities are cut from what is left
  }
  if (style === 'greenspine') reservedGreen.forEach(g => { rMain = diff(rMain, [g.polygon]); });
  const roadsFinal = () => unionAll([rMain, rLoop, rStreet, rLane].filter(a => a.length));
  for (const g of reservedGreen) { const pc = diff(inter([g.polygon], S_), roadsFinal()).sort((a, b) => polyArea(b) - polyArea(a)); g.clipped = pc[0] || null; }
  for (const a of reservedAm) { const pc = diff(inter([a.polygon], D), roadsFinal()).sort((x, y) => polyArea(y) - polyArea(x)); a.clipped = pc[0] || { outer: a.polygon.outer, holes: [] }; }

  // dead ends (frame coordinates): stretch of a road beyond its last crossing road, unless closed by a loop
  const deadEnds = [], heads = [];
  {
    const inLoop = (p) => rLoop.length && inPolys(p, rLoop);
    const hm = streets.map(([a, b]) => (a + b) / 2);
    for (const [a, b] of streets) {
      const mid = (a + b) / 2;
      for (const c of inter([rect(xmin - 2, mid - 0.4, xmax + 2, mid + 0.4)], allRoads)) {
        const bx = bbox(c.outer), cr = [cx, ...vxs].filter(x => x > bx[0] + 1 && x < bx[2] - 1).sort((p, q) => p - q);
        if (!cr.length) continue;
        for (const [ex, len, sg] of [[bx[0], cr[0] - bx[0], -1], [bx[2], bx[2] - cr[cr.length - 1], 1]]) {
          if (len < 12 || inLoop([ex - sg * 1, mid]) || inLoop([ex + sg * 1.5, mid])) continue;
          deadEnds.push({ kind: 'street', ax: 'x', len: R(len, 1), xy: rotPt([ex, mid], -phi).map(v => R(v)) }); heads.push({ ax: 'x', ex, c: mid, sg, de: deadEnds[deadEnds.length - 1] });
        }
      }
    }
    for (const xv of [cx, ...vxs]) {
      for (const c of inter([rect(xv - 0.4, ymin - 3, xv + 0.4, ymax + 3)], allRoads)) {
        const by = bbox(c.outer), cr = hm.filter(y => y > by[1] + 1 && y < by[3] - 1).sort((p, q) => p - q);
        const ends = xv === cx ? [[by[3], by[3] - (cr.length ? cr[cr.length - 1] : by[1]), 1]] : cr.length ? [[by[1], cr[0] - by[1], -1], [by[3], by[3] - cr[cr.length - 1], 1]] : [];
        for (const [ey, len, sg] of ends) {
          if (len < 12 || inLoop([xv, ey - sg * 1]) || inLoop([xv, ey + sg * 1.5])) continue;
          deadEnds.push({ kind: xv === cx ? 'main' : 'street', ax: 'y', len: R(len, 1), xy: rotPt([xv, ey], -phi).map(v => R(v)) }); if (xv !== cx) heads.push({ ax: 'y', ex: ey, c: xv, sg, de: deadEnds[deadEnds.length - 1] });
        }
      }
    }
  }

  { // MP Rule 43: a dead-end road ends in a turning head of at least 121 m2 with no side under 11 m. It is part of the road network BEFORE plots are packed,
    // so rows are cut around it (a head stamped on after packing cut into plots). It is slid back along the street until it lies fully inside the site.
    const HS = 11.02, hp = [], stubCuts = []; // MP Rule 43: 121 m2, no side under 11 m (11.02 m so that rounding to 1 cm never leaves it a hair short)
    for (const h of heads) {
      for (let k = 0; k <= 12; k++) {
        const a = h.ex - h.sg * k, b = h.ex - h.sg * (k + HS);
        const r = h.ax === 'x' ? rect(Math.min(a, b), h.c - HS / 2, Math.max(a, b), h.c + HS / 2) : rect(h.c - HS / 2, Math.min(a, b), h.c + HS / 2, Math.max(a, b));
        if (interArea([r], D) >= 0.985 * HS * HS) {
          hp.push(r); h.de.head = true;
          // a head slid back from the street end leaves a narrow stub of road beyond it: the road ends AT the head, the stub is cut off (it was the odd "wide block, then narrow road again")
          if (k > 0) { const o0 = h.ex - h.sg * k, o1 = h.ex + h.sg * 3, hw = HS / 2 + 0.2; stubCuts.push(h.ax === 'x' ? rect(Math.min(o0, o1), h.c - hw, Math.max(o0, o1), h.c + hw) : rect(h.c - hw, Math.min(o0, o1), h.c + hw, Math.max(o0, o1))); }
          break;
        }
      }
    }
    if (stubCuts.length) { rStreet = diff(rStreet, stubCuts); allRoads = diff(allRoads, stubCuts); }
    if (hp.length) { rStreet = unionAll([...rStreet, ...hp].map(p => [p])); allRoads = unionAll([...allRoads, ...hp].map(p => [p])); }
  }
  // free blocks
  let free = diff(Dwork === D ? D : D, allRoads);
  if (parkRects.length) free = diff(free, parkRects);
  if (style === 'greenspine') free = diff(free, reservedGreen.map(g => g.polygon));
  free = free.filter(p => polyArea(p) > 3);
  const gzAll = [];
  { // the land around every gate is the entrance: no amenity (temple, garden, clubhouse...) is placed in it, whatever the anchors say
    const gz = gzAll;
    for (const g of gates) {
      const gf = rotPt(g.xy, phi); let nf = rotPt(g.normal, phi);
      if (!inPolys([gf[0] + nf[0] * 5, gf[1] + nf[1] * 5], D) && inPolys([gf[0] - nf[0] * 5, gf[1] - nf[1] * 5], D)) nf = [-nf[0], -nf[1]];
      const primary = !!g.primary;
      const zs = gateZoneSpec(primary, siteArea);
      gz.push(...strip([[gf[0] - nf[0] * 3, gf[1] - nf[1] * 3], [gf[0] + nf[0] * zs.depth, gf[1] + nf[1] * zs.depth]], (g.width || 9) + 2 * zs.extra));
    }
    if (gz.length) free = diff(free, gz).filter(p => polyArea(p) > 3);
  }

  // amenities
  const farPt = (() => { let b = null, bd = -1; for (const p of D) for (const q of p.outer) { const dd = dist(q, ent); if (dd > bd) { bd = dd; b = q; } } return b; })();
  const amen = [];
  for (const a of reservedAm) amen.push({ id: a.id, kind: a.kind, name: a.name, polygon: a.clipped, area: R(polyArea(a.clipped), 1) });
  // ---- amenity placement by how real colonies are planned ----
  // clubhouse: between the gate and the heart of the colony (members and visitors arrive from the gate, everyone can reach it);
  // commercial: on the entrance road; kids' play / community hall: inside the housing, away from the main road, each serving a different half;
  // sports: the opposite half from the clubhouse; temple: a quiet outer corner; STP / utility: the farthest outer edge, well away from
  // every garden, club and temple so that no plot side is next to it. Every choice maximises the distance to what is already placed.
  const SP = []; { for (let x = xmin; x <= xmax; x += 12) for (let y = ymin; y <= ymax; y += 12) if (inPolys([x, y], D)) SP.push([x, y]); }
  const gmed = (() => { if (!SP.length) return ent; let c = [SP.reduce((t, p) => t + p[0], 0) / SP.length, SP.reduce((t, p) => t + p[1], 0) / SP.length]; for (let i = 0; i < 12; i++) { let wx = 0, wy = 0, ws = 0; for (const p of SP) { const w = 1 / Math.max(8, dist(p, c)); wx += p[0] * w; wy += p[1] * w; ws += w; } c = [wx / ws, wy / ws]; } return SP.reduce((b, p) => dist(p, c) < dist(b, c) ? p : b, SP[0]); })();
  const rad = SP.length ? Math.max(...SP.map(p => dist(p, gmed))) : 1;
  const BP = []; for (const p of D) { const o = p.outer; for (let i = 0; i < o.length; i++) { const a = o[i], b = o[(i + 1) % o.length], l = dist(a, b); for (let t = 0; t < l; t += 10) BP.push([a[0] + (b[0] - a[0]) * t / l, a[1] + (b[1] - a[1]) * t / l]); } }
  const dBd = (p) => BP.reduce((m, q) => Math.min(m, dist(p, q)), 1e9); // distance from a point to the boundary
  const placed = () => amen.map(a => ringCentroid(a.polygon.outer));
  // the shops stand as one strip along the entrance road, just inside the entrance gardens: every resident passes them, and customers never have to enter the housing
  const marketStrip = (n) => {
    const dep = 22, len = n / dep; let best = null;
    for (const side of [-1, 1]) for (let off = 29; off <= 170; off += 6) {
      const x0 = side > 0 ? cx + half : cx - half - dep, y0 = ent[1] + off;
      const piece = inter([rect(x0, y0, x0 + dep, y0 + len)], free).filter(q => polyArea(q) > 20 && !(q.holes || []).length).sort((p, q) => polyArea(q) - polyArea(p))[0];
      if (!piece || polyArea(piece) < n * 0.8) continue;
      if (!best || off < best.off || (off === best.off && polyArea(piece) > polyArea(best.piece))) best = { piece, off };
      break;
    }
    return best ? [best.piece] : null;
  };
  const farthest = (cands, ref) => { let b = null, bs = -1; for (const p of cands) { const sc = Math.min(...[...ref, ent].map(q => dist(p, q))); if (sc > bs) { bs = sc; b = p; } } return b; };
  const autoAnchor = (a) => {
    if (a.place) return null;
    switch (a.kind) {
      case 'clubhouse': return [ent[0] + (gmed[0] - ent[0]) * 0.45, ent[1] + (gmed[1] - ent[1]) * 0.45];
      case 'kids': { const c = SP.filter(p => dist(p, gmed) < rad * 0.55 && dist(p, ent) > rad * 0.35); return farthest(c.length ? c : SP, placed()); }
      case 'community': return gmed;
      case 'sports': { const c = SP.filter(p => dist(p, gmed) < rad * 0.85); const cl = amen.find(x => x.kind === 'clubhouse'); return farthest(c.length ? c : SP, cl ? [ringCentroid(cl.polygon.outer), ...placed()] : placed()); }
      case 'temple': { // easy to reach for every home: inside the middle of the colony, apart from the other amenities, never in a corner
        const pl = placed(), c = SP.filter(p => dBd(p) >= 45 && dist(p, gmed) <= rad * 0.45 && dist(p, ent) > rad * 0.25 && pl.every(q => dist(p, q) >= 32) && amen.filter(x => isUT(x.kind)).every(x => dist(p, ringCentroid(x.polygon.outer)) >= 55)); // a temple keeps well away from a substation / STP compound (noise, hazard, and a place of worship is not set beside a utility)
        if (c.length) return c.reduce((b, p) => dist(p, gmed) < dist(b, gmed) ? p : b); // the most central spot that is not crowded by another amenity
        return farthest(SP.filter(p => dBd(p) >= 15 && dist(p, ent) > rad * 0.2), pl);
      }
      case 'substation': { // load centres: spread through the colony, each close to the roads it feeds
        const tc = amen.filter(x => x.kind === 'temple').map(x => ringCentroid(x.polygon.outer)), c = SP.filter(p => dBd(p) >= 12 && dist(p, gmed) >= rad * 0.3 && dist(p, gmed) <= rad * 0.8 && dist(p, ent) > rad * 0.25 && tc.every(q => dist(p, q) >= 95)); // 95 m to the seed: the compound itself then stays beyond 75 m from the temple
        const gr = amen.filter(x => ['park', 'kids', 'sports'].includes(x.kind)).map(x => ringCentroid(x.polygon.outer)), uc = amen.filter(x => isUT(x.kind)).map(x => ringCentroid(x.polygon.outer)), atGreen = c.filter(p => gr.some(q => dist(p, q) <= 45) && uc.every(q => dist(p, q) >= 90)); // never two compounds side by side // beside a green, so the compound is not boxed in by plots
        return farthest(atGreen.length ? atGreen : c.length ? c : BP.filter(p => dist(p, ent) > rad * 0.6), placed());
      }
      case 'utility': return farthest(BP.filter(p => dist(p, ent) > rad * 0.6), placed());
      default: return null;
    }
  };
  const need = brief.amenities.filter(a => !(style === 'hub' && a.kind === 'park')).sort((a, b) => b.priority - a.priority || needOf(b) - needOf(a));
  // gardens are spread over the whole colony (every home should have one within a short walk), not put in one corner
  const spreadAnchors = (k) => {
    const pts = []; for (let x = xmin; x <= xmax; x += 12) for (let y = ymin; y <= ymax; y += 12) if (inPolys([x, y], D)) pts.push([x, y]);
    if (!pts.length) return [];
    // gardens belong INSIDE the colony (walkable from every side), never in the outer corners: only points well inside the boundary
    // are candidates, and the k garden sites are the centres of k equal-sized clusters of those points (k-means), so each garden serves its own part
    const dB = (p) => BP.reduce((m, q) => Math.min(m, dist(p, q)), 1e9);
    let inner = pts.filter(p => dB(p) >= 30); if (inner.length < k * 4) inner = pts.filter(p => dB(p) >= 15); if (inner.length < k) inner = pts;
    const ch = [inner.reduce((b, p) => dist(p, gmed) < dist(b, gmed) ? p : b)];
    while (ch.length < k) ch.push(inner.reduce((b, p) => Math.min(...ch.map(c => dist(p, c))) > Math.min(...ch.map(c => dist(b, c))) ? p : b));
    for (let it = 0; it < 10; it++) {
      const sum = ch.map(() => [0, 0, 0]);
      for (const p of inner) { let bi = 0, bd = 1e9; ch.forEach((c, i) => { const d = dist(p, c); if (d < bd) { bd = d; bi = i; } }); sum[bi][0] += p[0]; sum[bi][1] += p[1]; sum[bi][2]++; }
      sum.forEach((q, i) => { if (q[2]) { const m = [q[0] / q[2], q[1] / q[2]]; ch[i] = inner.reduce((b, p) => dist(p, m) < dist(b, m) ? p : b); } });
    }
    return ch;
  };
  // junctions of the main / loop roads (corners of the blocks next to them): a temple stays 60 m away from them (MP Bhumi Vikas Rules 2012, Rule 49(1) Table 6 note)
  const majorJ = (() => {
    const maj = unionAll([rMain, rLoop].filter(x => x.length)); if (!maj.length) return [];
    const near = offset(maj, 14), pts = [], seen = new Set();
    for (const poly of roadsFinal()) for (const ring of [poly.outer, ...(poly.holes || [])]) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[(i + ring.length - 1) % ring.length], b = ring[i], c = ring[(i + 1) % ring.length];
        const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]], lu = Math.hypot(...u), lv = Math.hypot(...v); if (lu < 1 || lv < 1) continue;
        const turn = Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv)))) * 180 / Math.PI;
        if (turn < 55 || turn > 125 || !inPolys(b, near)) continue;
        const key = Math.round(b[0] / 12) + ',' + Math.round(b[1] / 12); if (seen.has(key)) continue; seen.add(key); pts.push(b);
      }
    }
    return pts;
  })();
  const disks = (pts, r) => pts.map(q => circlePoly(q, r, 20));
  for (const a of need) {
    let n = needOf(a); if (n < 10) continue;
    // the open-space minimum is met by real gardens (leftover strips never count), so gardens are topped up to it
    const gScale = a.kind === 'park' ? (params.gardenScale ?? 0.5) : 1;
    if (a.kind === 'park') { const other = brief.amenities.filter(x => ['sports', 'kids'].includes(x.kind)).reduce((t, x) => t + needOf(x), 0); n = Math.max(n, (brief.greenMinPct || 0) / 100 * 1.12 * siteArea - other - 0.02 * siteArea); n *= gScale; }
    if (a.kind === 'park' && style !== 'hub' && siteArea > 20000) {
      const k = Math.max(2, Math.min(7, Math.round(siteArea / 13000), Math.floor(n / 600)));
      const anchors = spreadAnchors(k);
      anchors.forEach((anc, i) => {
        const { cut, rest } = carve(free, n / k, anc, roadsFinal(), 10, true);
        free = rest; cut.forEach((p, j) => amen.push({ id: `${a.id}-${i + 1}${j ? '-' + (j + 1) : ''}`, kind: 'park', name: `${a.name} ${i + 1}`, polygon: p, area: R(polyArea(p), 1) }));
      });
      continue;
    }
    // the STP / utility is sited at least 30 m from every garden, club, temple and other amenity already placed (when the land allows it)
    let src = free;
    if (a.kind === 'temple' && majorJ.length) for (const r of [64, 48, 32]) { const far = diff(free, disks(majorJ, r)); if (polysArea(far) > n * 2.5) { src = far; break; } } // as far from the main-road junctions as the land allows, 60 m when it can
    if (isUT(a.kind)) {
      const sh = amen.map(x => x.polygon), pk = amen.filter(x => x.kind === 'park').map(x => x.polygon);
      if (sh.length) { const far = diff(free, offset(sh, 30)); if (polysArea(far) > n * 2.5) src = far; else if (pk.length) { const f2 = diff(free, offset(pk, 16)); if (polysArea(f2) > n * 2.5) src = f2; } }
    }
    const strip0 = a.kind === 'commercial' && !a.place && !(a.w > 0 && a.d > 0) ? marketStrip(n) : null;
    const { cut, rest } = strip0 ? { cut: strip0, rest: diff(src, strip0) } : carve(src, n, autoAnchor(a) || anchorFor(a.kind, bb, ent, farPt, a.place), roadsFinal(), a.w > 0 && a.d > 0 ? Math.max(3, Math.min(a.w, a.d) * 0.85) : a.kind === 'park' ? 10 : a.kind === 'kids' || a.kind === 'sports' ? 8 : 6, true);
    free = src === free ? rest : diff(free, cut);
    const sorted = cut.slice().sort((x, y) => polyArea(y) - polyArea(x));
    // the STP / utility is ONE plant for the whole colony: a single piece (anything else the cut produced goes back to the free land),
    // and it keeps a clear compound around it (fence / electrical clearance): no garden, house or other amenity is carved against it
    if (a.kind !== 'park' && sorted.length > 1) { free = free.concat(sorted.slice(1)); sorted.length = 1; } // every amenity except gardens is one piece
    if (isUT(a.kind) && sorted.length) {
      const comp = inter(offset([sorted[0]], 3), free.concat([sorted[0]])); const big = comp.sort((x, y) => polyArea(y) - polyArea(x))[0];
      if (big && polyArea(big) < 1.8 * polyArea(sorted[0])) { free = diff(free, [big]); sorted[0] = big; }
    }
    sorted.forEach((p, i) => amen.push({ id: i ? `${a.id}-${i + 1}` : a.id, kind: a.kind, name: a.name, polygon: p, area: R(polyArea(p), 1) }));
  }

  // plots
  const Pf = PROFILES[brief.profile] || PROFILES.SAFE; const P_open = Pf.openPct;
  const raw = [], lim = { n: 0, minW: Pf.minFrontage, minA: Pf.minPlotArea, exact: (brief.plotFit !== 'stretch' && !brief.targetPlots) };
  bands.forEach((b, bi) => b.rows.forEach(r => packRow(r, free, b.type, 'B' + (bi + 1), raw, lim)));
  const roadsAll = unionAll([rMain, rLoop, rStreet, rLane].filter(a => a.length));
  {
    const used = diff(free, raw.map(p => rect(p.x0, p.y0, p.x1, p.y1)));
    const placedArea = {}; for (const p of raw) placedArea[p.type.id] = (placedArea[p.type.id] || 0) + (p.x1 - p.x0) * (p.y1 - p.y0);
    if (brief.options?.infill !== false) raw.push(...fillPass(used.filter(p => polyArea(p) > 80), types, roadsAll, raw, placedArea, lim));
  }
  { // every plot must front a (connected) road; plots next to utilities are dropped where the profile forbids abutting
    const keep = raw.filter(p => { const [fx, fy] = p.fdir; return inPolys([(p.x0 + p.x1) / 2 + fx * ((p.x1 - p.x0) / 2 + 1.2), (p.y0 + p.y1) / 2 + fy * ((p.y1 - p.y0) / 2 + 1.2)], roadsAll); });
    raw.splice(0, raw.length, ...keep);
    if (brief.profile !== 'MH' && brief.profile !== 'TN') {
      const util = amen.filter(a => isUT(a.kind)).map(a => offset([a.polygon], 3.5)).flat(); // STP / utility: no plot within 3.5 m (safety clearance)
      if (util.length) raw.splice(0, raw.length, ...raw.filter(p => interArea(util, [rect(p.x0, p.y0, p.x1, p.y1)]) < 0.2));
    }
  }
  const parkPolys = amen.filter(a => a.kind === 'park').map(a => a.polygon);
  const FEAT = ['E', 'NE', 'SE'];
  let plots = raw.map(p => {
    const w = p.x1 - p.x0, d = p.y1 - p.y0;
    const ring = [[p.x0, p.y0], [p.x1, p.y0], [p.x1, p.y1], [p.x0, p.y1]].map(q => rotPt(q, -phi));
    const [fx, fy] = p.fdir;
    const fe = fy > 0 ? [[p.x0, p.y1], [p.x1, p.y1]] : fy < 0 ? [[p.x0, p.y0], [p.x1, p.y0]] : fx > 0 ? [[p.x1, p.y0], [p.x1, p.y1]] : [[p.x0, p.y0], [p.x0, p.y1]];
    const my = (p.y0 + p.y1) / 2;
    const roadSides = sidePts(p).filter(q => inPolys(q, roadsAll)).length;
    const facePt = [(p.x0 + p.x1) / 2 + fx * (swH + 4 + (p.x1 - p.x0) / 2), my + fy * (swH + 4 + d / 2)];
    const fv = rotPt([fx, fy], -phi);
    const flags = []; if (p.filled) flags.push('infill'); if (p.stretched) flags.push('stretched');
    return {
      typeId: p.type.id, label: p.type.label, planned: R(p.type.w * p.type.d, 1), w: R(w), d: R(d), area: R(w * d, 1), outer: ring,
      frontEdge: fe.map(q => rotPt(q, -phi).map(v => R(v))), facing: compass(fv), corner: roadSides >= 2, block: p.block,
      onPark: inPolys(facePt, parkPolys), flags, _c: rotPt([(p.x0 + p.x1) / 2, my], -phi),
    };
  });

  // trim to target
  const tp = brief.targetPlots;
  const warnings = [];
  // params.trimMargin: plots kept beyond the target because carveEntrances (below) will take some of them back (buildForTarget measures that loss and re-runs)
  const keep = tp ? tp + (params.trimMargin || 0) : 0;
  if (tp && plots.length > keep) {
    const entW = rotPt(ent, -phi);
    plots = plots.map((p, i) => ({ p, i, k: (p.corner ? 1e6 : 0) - dist(p._c, entW) })).sort((a, b) => b.k - a.k).slice(0, keep).sort((a, b) => a.i - b.i).map(x => x.p);
    warnings.push(`Trimmed ${raw.length - keep} plots to match target ${tp}.`);
  }
  plots.forEach((p, i) => { p.id = 'P-' + String(i + 1).padStart(3, '0'); delete p._c; });

  // greens = whatever is left of the site
  const plotPolys = plots.map(p => ({ outer: p.outer.map(q => rotPt(q, phi)) }));
  // a plot never reaches past the site boundary (flexed / stretched plots could overshoot it by a sliver): cut it back to the boundary
  plotPolys.forEach((pp, i) => {
    if (interArea([pp], S_) >= polyArea(pp) - 0.02) return;
    const cl = inter([pp], S_).sort((a, b) => polyArea(b) - polyArea(a))[0]; if (!cl || polyArea(cl) < 0.6 * polyArea(pp)) return;
    plotPolys[i] = { outer: cl.outer }; plots[i].outer = cl.outer.map(q => rotPt(q, -phi).map(v => R(v))); plots[i].area = R(polyArea(cl), 1);
    if (!(plots[i].flags || []).includes('edge')) (plots[i].flags = plots[i].flags || []).push('edge');
  });
  // Real layouts do not leave triangles and slivers along the boundary: an edge plot takes the wedge beside it
  // (it becomes a trapezoid / pentagon, as architects draw edge plots). Only small leftovers next to a plot, and only up to
  // +40 % of that plot's own area, are absorbed; everything else stays a garden or is reported as leftover.
  {
    // Plot size is not fixed. Land that no plot reaches (strips at the end of a row, bands behind a row, wedges against a slanted boundary)
    // is shared out among the plots it touches: each touching plot grows into its own section of it. A plot only grows while it stays one
    // solid piece with at most 10 corners, keeps its straight front on the road, has no shape limit (a wedge plot is fine) and stays under 700 m2.
    const rem0 = inter(diff(S_, unionAll([allRoads, amen.map(a => a.polygon), plotPolys, reservedGreen.filter(g => g.clipped).map(g => g.clipped)].filter(a => a.length))), D);
    const BIG = 1e5; let growMult = 1.3;
    const grow = (bi, sec, maxGrow, maxRatio) => { // try to merge polygon `sec` into plot bi; returns true on success
      if (polyArea(sec) < 1) return false;
      { // never swallow the land between a plot's front and its road: that zone is cut out of the piece, the rest still goes to the plot
        const fz = strip(plots[bi].frontEdge.map(q => rotPt(q, phi)), 2.4);
        if (interArea([sec], fz) > 0.02) { const keep = diff([sec], fz).sort((a, b) => polyArea(b) - polyArea(a))[0]; if (!keep || polyArea(keep) < 1) return false; sec = keep; }
      }
      const base = plotPolys[bi], merged = union([base], [sec]);
      if (merged.length !== 1 || (merged[0].holes || []).length) return false;
      const na = polyArea(merged[0]), oa = polyArea(base);
      if (na > oa * maxGrow || na > 700 || (plots[bi].planned && na > plots[bi].planned * growMult)) return false; // a plot normally stays within +60 % of the size planned for it (more only for land nobody else can use, see below)
      { const o = merged[0].outer; const keepPts = o.filter((q, i) => { const a = o[(i + o.length - 1) % o.length], b = o[(i + 1) % o.length]; const l = dist(a, b) || 1; return Math.abs((b[0] - a[0]) * (a[1] - q[1]) - (a[0] - q[0]) * (b[1] - a[1])) / l > 0.2; }); if (keepPts.length >= 3 && keepPts.length < o.length) merged[0] = { outer: keepPts, holes: [] }; }
      if (merged[0].outer.length > 12) return false;
      { const open = offset(offset([merged[0]], -0.7), 0.7); if (polyArea(merged[0]) - polysArea(open) > Math.max(1.5, 0.04 * polyArea(merged[0]))) return false; } // no thin necks or tails: a plot is one compact shape
      const bb1 = bbox(merged[0].outer), w1 = bb1[2] - bb1[0], d1 = bb1[3] - bb1[1];
      if (Math.max(w1, d1) / Math.min(w1, d1) > maxRatio) return false;
      plotPolys[bi] = { outer: merged[0].outer };
      plots[bi].outer = merged[0].outer.map(q => rotPt(q, -phi).map(v => R(v)));
      plots[bi].area = R(polyArea({ outer: plots[bi].outer }), 1);
      if (!(plots[bi].flags || []).includes('edge')) (plots[bi].flags = plots[bi].flags || []).push('edge');
      return true;
    };
    // open space must stay above the profile minimum: pieces that could serve as a garden are only given to plots while it does
    const utilR = amen.filter(a => isUT(a.kind) && brief.profile !== 'MH' && brief.profile !== 'TN').map(a => a.polygon);
    const needOpen = Math.max(P_open, brief.greenMinPct || 0) / 100 * siteArea * 1.02;
    const isGarden = (pc) => { const b0 = bbox(pc.outer); return polyArea(pc) >= 200 && Math.min(b0[2] - b0[0], b0[3] - b0[1]) >= 9 && offset([pc], -4.5).length > 0 && interArea(offset([pc], 0.8), allRoads) / 0.8 >= 10; }; // same test that later turns a leftover into a Garden: a piece that cannot become a garden MUST go to the plots
    let openBudget = amen.filter(a => a.kind === 'park').reduce((t, a) => t + polyArea(a.polygon), 0) + rem0.filter(isGarden).reduce((t, pc) => t + polyArea(pc), 0);
    const parksU = amen.filter(a => a.kind === 'park').map(a => a.polygon);
    const reachable = (pc) => interArea(offset([pc], 0.8), roadsAll.concat(parksU)) > 0.5; // land that counts as open space (touches a road or a park)
    let openBudget2 = amen.filter(a => a.kind === 'park').reduce((t, a) => t + polyArea(a.polygon), 0) + rem0.filter(reachable).reduce((t, pc) => t + polyArea(pc), 0);
    for (const piece0 of rem0.sort((a, b) => polyArea(a) - polyArea(b))) {
      if (polyArea(piece0) < 1.5 || polyArea(piece0) > 1600) continue;
      if (utilR.length && interArea(offset([piece0], 0.8), utilR) > 0.2) continue; // the clearance around an STP / utility stays open: never given to a plot
      const garden = isGarden(piece0);
      if (garden && openBudget - polyArea(piece0) < needOpen) continue; // keep it: the colony needs this open space
      if (garden) openBudget -= polyArea(piece0);
      if (!garden && reachable(piece0)) { if (openBudget2 - polyArea(piece0) < needOpen) continue; openBudget2 -= polyArea(piece0); } // road-side green counts as open space: keep enough of it
      let rest = [piece0];
      // (1) the whole piece goes to the single plot it touches most, when that stays tidy
      { const grow1 = offset(rest, 0.35); let bi = -1, bc = 0; plotPolys.forEach((pp, i) => { const c = interArea(grow1, [pp]); if (c > bc) { bc = c; bi = i; } });
        if (bi >= 0 && bc >= 0.8 && polyArea(piece0) <= 260 && grow(bi, piece0, 6, 6)) continue; }
      // (2) otherwise each touching plot takes the section of the piece that lies beside it (row-end strips) or behind it (bands)
      const bbp = bbox(piece0.outer);
      const shareOut = (mult) => {
        growMult = mult;
        const cand = []; plotPolys.forEach((pp, i) => { const b = bbox(pp.outer); if (b[0] > bbp[2] + 1 || b[2] < bbp[0] - 1 || b[1] > bbp[3] + 1 || b[3] < bbp[1] - 1) return; if (interArea(offset(rest, 0.35), [pp]) > 0.3) cand.push({ i, b }); });
        for (const axis of [0, 1]) for (const c of cand.sort((p, q) => (axis ? p.b[0] - q.b[0] : p.b[1] - q.b[1]))) {
          if (!rest.length) break;
          const b = bbox(plotPolys[c.i].outer);
          const sec = axis === 0 ? inter(rest, [rect(-BIG, b[1], BIG, b[3])]) : inter(rest, [rect(b[0], -BIG, b[2], BIG)]); // axis 0: beside the plot (its y-range); 1: behind it (its x-range)
          const big = sec.sort((p, q) => polyArea(q) - polyArea(p))[0]; if (!big || polyArea(big) < 1.5) continue;
          if (interArea(offset([big], 0.35), [plotPolys[c.i]]) < 0.3) continue;
          if (grow(c.i, big, 8, mult > 2 ? 3.2 : 6)) rest = diff(rest, [big]);
        }
        growMult = 1.3;
      };
      shareOut(1.6);
      // (3) what no neighbour can take becomes a plot of its own (an irregular corner plot) when it is big enough and fronts a road:
      // architects do not leave a corner of saleable land empty
      for (const rp of rest) {
        if (tp && plots.length >= tp) break; // a requested plot count is exact: leftover land becomes green / extra depth, not an extra plot
        const A = polyArea(rp); if (A < Math.max(lim.minA, 45) || A > 330 || (rp.holes || []).length) continue;
        let fr = null; const o = rp.outer;
        for (let i = 0; i < o.length; i++) { const a = o[i], b = o[(i + 1) % o.length], l = dist(a, b); if (l < 3) continue; const cov = interArea(strip([a, b], 0.5), roadsAll) / (l * 0.25); const len = l * Math.min(1, cov); if (cov > 0.6 && (!fr || len > fr.len)) fr = { a, b, len }; }
        if (!fr || fr.len < Math.max(lim.minW, 6) || A / fr.len < Math.max(lim.minW, 5.5)) continue; // front on a road, and average depth at least the minimum width
        const bb2 = bbox(rp.outer); if (Math.max(bb2[2] - bb2[0], bb2[3] - bb2[1]) / Math.min(bb2[2] - bb2[0], bb2[3] - bb2[1]) > 5) continue;
        const open = offset(offset([rp], -1.2), 1.2); if (A - polysArea(open) > 0.12 * A) continue; // compact shape only (no needles / slivers)
        if (!offset([rp], -(Math.max(lim.minW, 5.5) / 2 + 0.05)).length) continue; // thick enough to be a plot: a legal-minimum width everywhere, not a strip
        const nb = plotPolys.map((pp, i) => ({ i, c: interArea(offset([rp], 0.6), [pp]) })).sort((x, y) => y.c - x.c)[0];
        const ct = ringCentroid(rp.outer), mid = [(fr.a[0] + fr.b[0]) / 2, (fr.a[1] + fr.b[1]) / 2], fvr = [mid[0] - ct[0], mid[1] - ct[1]], fl = Math.hypot(fvr[0], fvr[1]) || 1;
        const tpl = types.reduce((bt, t) => Math.abs(t.w * t.d - A) < Math.abs(bt.w * bt.d - A) ? t : bt, types[0]);
        const np = { typeId: tpl.id, label: 'Irregular corner plot', planned: R(A, 1), w: R(fr.len), d: R(A / fr.len), area: R(A, 1), outer: rp.outer.map(q => rotPt(q, -phi).map(v => R(v))),
          frontEdge: [fr.a, fr.b].map(q => rotPt(q, -phi).map(v => R(v))), facing: compass(rotPt([fvr[0] / fl, fvr[1] / fl], -phi)), corner: true, block: nb && nb.c > 0 ? plots[nb.i].block : 'B1', onPark: false, flags: ['infill', 'edge', 'irregular'] };
        np.id = 'P-' + String(plots.length + 1).padStart(3, '0'); plots.push(np); plotPolys.push({ outer: rp.outer });
        rest = diff(rest, [rp]);
      }
      // (4) land that is still unclaimed (no road frontage, too small for a garden): the neighbouring plots take it even beyond the usual +60 %
      // (a deeper plot is better than a dead strip nobody can use)
      if (rest.length && !garden) {
        shareOut(2.6);
        if (rest.length) shareOut(4.2);
      } // last resort: a deep plot is still better than dead land behind it
    }
  }
  const occupied = unionAll([allRoads, amen.map(a => a.polygon), plotPolys, reservedGreen.filter(g => g.clipped).map(g => g.clipped)].filter(a => a.length));
  const remaining = diff(S_, occupied);
  const insideD = inter(remaining, D), buffer = diff(remaining, D);
  let greens = [];
  buffer.filter(p => polyArea(p) > 4).forEach((p, i) => greens.push({ id: 'G-B' + (i + 1), kind: 'buffer', area: R(polyArea(p), 1), polygon: p }));
  reservedGreen.filter(g => g.clipped).forEach((g, i) => greens.push({ id: 'G-S' + (i + 1), kind: 'strip', area: R(polyArea(g.clipped), 1), polygon: g.clipped }));
  insideD.filter(p => polyArea(p) > 3).forEach((p, i) => {
    const a = polyArea(p), bbp = bbox(p.outer), minDim = Math.min(bbp[2] - bbp[0], bbp[3] - bbp[1]);
    const reach = interArea(offset([p], 0.8), roadsAll.concat(amen.filter(x => x.kind === 'park').map(x => x.polygon))) > 0.5;
    const frontage = interArea(offset([p], 0.8), roadsAll) / 0.8; // metres of road the green really fronts
    const wide = offset([p], -4.5).length > 0; // a real garden holds a 11 m circle: no long wedges/triangles between two roads
    const ok = a >= 200 && minDim >= 9 && reach && wide && frontage >= 10;
    greens.push({ id: 'G-P' + (i + 1), kind: ok ? 'pocket' : 'leftover', accessible: reach, area: R(a, 1), polygon: p, note: ok ? 'Pocket garden — fronts a road, open to all plots' : reach ? 'Left-over strip (too small to be a garden): counted as leftover land, not as open space' : 'Left-over land with no road/park access — not a designed garden' });
  });
  { // A small remnant can join a real pocket garden when it makes one usable shape.
    const host = greens.filter(g => g.kind === 'pocket');
    for (const lf of greens.filter(g => g.kind === 'leftover')) {
      if (lf.area > 120) continue;
      const t = host.find(g => lf.area <= g.area * 0.2 && interArea(offset([lf.polygon], 0.35), [g.polygon]) / 0.35 >= 6); if (!t) continue;
      const u = union([t.polygon], [lf.polygon]); if (u.length !== 1 || (u[0].holes || []).length) continue;
      if (!offset(u, -4.5).length || interArea(offset(u, 0.8), roadsAll) / 0.8 < 10) continue;
      t.polygon = u[0]; t.area = R(polyArea(u[0]), 1); lf.merged = true;
    }
    greens = greens.filter(g => !g.merged);
  }
  { // the STP / utility keeps its surroundings clear: small bits of land that touch it join its compound, and nothing around it becomes a garden
    for (const stp of amen.filter(x => isUT(x.kind))) {
      const zone = offset([stp.polygon], 14);
      for (const g of greens) {
        if (g.kind === 'buffer' || g.kind === 'strip' || g.merged) continue;
        if (interArea(zone, [g.polygon]) < 0.3) continue;
        const u = interArea(offset([g.polygon], 0.35), [stp.polygon]) > 0.3 ? union([stp.polygon], [g.polygon]) : null;
        if (u && u.length === 1 && !(u[0].holes || []).length && polyArea(u[0]) - polyArea(stp.polygon) < 150) { stp.polygon = u[0]; stp.area = R(polyArea(u[0]), 1); g.merged = true; }
        else if (g.kind === 'pocket') { g.kind = 'leftover'; g.note = 'Next to the STP: kept as plain land, not a garden'; }
      }
      greens = greens.filter(g => !g.merged);
    }
  }
  { // land that no plot could use but that is a real, road-fronting, compact open area becomes a designed garden (named, planted, counted as open space)
    let n = amen.filter(x => x.kind === 'park').length;
    for (const g of greens) {
      if (g.kind !== 'pocket') continue;
      if (gzAll.length && interArea([g.polygon], gzAll) > 0.3 * (g.area || polyArea(g.polygon))) { g.kind = 'leftover'; g.note = 'Land at a gate: becomes the entrance court, not a garden'; continue; } // the entrance land is not a garden
      n++; amen.push({ id: 'park-' + n, kind: 'park', name: 'Garden ' + n, polygon: g.polygon, area: R(g.area, 1), pocket: true });
      g.merged = true;
    }
    greens = greens.filter(g => !g.merged);
  }
  { const dead = greens.filter(g => g.kind === 'leftover' && g.accessible === false && g.area >= 40);
    if (dead.length) warnings.push(`${dead.length} left-over patch${dead.length > 1 ? 'es' : ''} (${Math.round(dead.reduce((a, g) => a + g.area, 0))} m²) cannot be reached from a road. They are not counted as open space; add a lane/pocket or merge them into plots.`); }

  // back to world
  const polyOut = p => bk(p);
  const roadsOut = [];
  const addRoads = (kind, width, polys) => polys.forEach((p, i) => roadsOut.push({ id: `R-${kind}-${i + 1}`, kind, width, polygon: polyOut(p), length: R(polyArea(p) / width, 1) }));
  addRoads('main', mainW, rMain); addRoads('loop', swLoop, rLoop); addRoads('street', split ? swH : swV, rStreet); addRoads('lane', R_.lane, rLane);
  { // safety net: a plot that grew or was flexed must never lie on a road. Whatever of it touches a road is cut off.
    const ru = unionAll(roadsOut.map(r => [r.polygon]));
    for (const p of plots) {
      if (interArea([{ outer: p.outer }], ru) <= 0.02) continue;
      const piece = diff([{ outer: p.outer }], ru).sort((x, y) => polyArea(y) - polyArea(x))[0];
      if (!piece || polyArea(piece) < 0.5 * p.area) continue;
      p.outer = piece.outer.map(q => q.map(v => R(v))); p.area = R(polyArea(piece), 1);
      if (!(p.flags || []).includes('edge')) (p.flags = p.flags || []).push('edge');
    }
    for (const p of plots) { // final guard: nothing of a plot lies outside the site
      if (interArea([{ outer: p.outer }], [S0]) >= polyArea({ outer: p.outer }) - 0.02) continue;
      const cl = inter([{ outer: p.outer }], [S0]).sort((a, b) => polyArea(b) - polyArea(a))[0]; if (!cl || polyArea(cl) < 0.6 * polyArea({ outer: p.outer })) continue;
      p.outer = cl.outer.map(q => q.map(v => R(v))); p.area = R(polyArea(cl), 1);
      if (!(p.flags || []).includes('edge')) (p.flags = p.flags || []).push('edge');
    }
    plots = plots.filter(p => p.area >= lim.minA); // a plot the boundary cut down below the legal minimum is dropped (its land stays open)
  }
  const layout = {
    id: '', style: styleIn, name: sty.name, short: sty.short, logic: sty.logic, moves: sty.moves.slice(), tradeoff: sty.tradeoff,
    params: { rawCount: raw.length, theta: R(-phi, 5), phase, fromTop: !!params.fromTop, lbScale: params.lbScale || 1, Lb: R(Lb, 1), droppedRoad: R(droppedRoad, 0), trimMargin: params.trimMargin || 0, gatesAsked: brief.entryCount | 0, gatesMax: maxGates },
    site: { outer: S0.outer, holes: S0.holes, area: R(siteArea, 1), perimeter: R(ringPerimeter(S0.outer), 1), roadSideEdges: brief.roadSideEdges || [], context: brief.context || brief.site?.context || null, gates: gates.map(g => ({ xy: g.xy.map(v => R(v)), normal: g.normal.map(v => R(v, 4)), edge: g.edge, width: g.width, linked: g.linked, primary: !!g.primary, len: g.len })), entry: { xy: entry.xy.map(v => R(v)), normal: entry.normal.map(v => R(v, 4)), width: mainW } },
    roads: roadsOut, plots,
    amenities: amen.map(a => ({ id: a.id, kind: a.kind, name: a.name, area: a.area, polygon: polyOut(a.polygon), anchor: rotPt(ringCentroid(a.polygon.outer), -phi).map(v => R(v)) })),
    greens: greens.map(g => ({ ...g, polygon: polyOut(g.polygon) })),
    deadEnds, warnings, facts: { medianOpenings, templeJunctionDist: (() => { const t = amen.filter(x => x.kind === 'temple'); if (!t.length || !majorJ.length) return null; return R(Math.min(...t.map(x => Math.min(...majorJ.map(q => distToRing(q, x.polygon.outer))))), 0); })() },
  };
  const T = (name) => params.trace?.(name, layout); // audit hook (scripts/passes.mjs): called after every clean-up pass with the layout as it stands
  T('built');
  carveEntrances(layout, lim); T('carveEntrances');
  absorbBoundaryMargin(layout); T('absorbBoundaryMargin');
  claimGaps(layout, 'a'); T('claimGaps');
  absorbSlivers(layout); T('absorbSlivers');
  sanitizeShapes(layout, lim.minW); T('sanitizeShapes');
  tidyOpenSpace(layout, Math.max(P_open, brief.greenMinPct || 0) / 100 * siteArea * 1.08, !brief.targetPlots); T('tidyOpenSpace');
  sanitizeShapes(layout, lim.minW); T('sanitizeShapes2');
  dissolveLeftovers(layout, Math.max(P_open, brief.greenMinPct || 0) / 100 * siteArea * 1.02); T('dissolveLeftovers');
  absorbSlivers(layout); T('absorbSlivers2');
  regularizePlots(layout, lim, Object.fromEntries((brief.plotTypes || []).map(t => [t.id, Math.min(t.w, t.d)]))); T('regularizePlots');
  claimGaps(layout, 'b'); absorbSlivers(layout); T('absorbSlivers3');
  squarePlots(layout); T('squarePlots');
  { const rb = params.noRepack ? null : repackBlocks(layout, lim, brief.plotTypes || [], !!params.dbg, brief.targetPlots || Infinity); layout.params.repack = rb; } T('repackBlocks');
  completePlots(layout, lim, brief.boundarySetback ?? 0.6); T('completePlots');
  rectifyPlots(layout, lim, brief.plotTypes || [], brief.targetPlots || Infinity); T('rectifyPlots');
  completePlots(layout, lim, brief.boundarySetback ?? 0.6); T('completePlots2');
  promoteLeftoverGardens(layout); T('promoteLeftoverGardens');
  resolvePlotOverlaps(layout); T('resolvePlotOverlaps');
  sweepCrumbs(layout); T('sweepCrumbs');
  closeFrontGaps(layout); T('closeFrontGaps');
  carveEntrances(layout, lim, true); T('carveEntrances2'); // the passes above can put plots / land back into the gate zone: the zone is cleared again, once, at the end
  reclaimLand(layout, { types: brief.plotTypes, lim, zones: gateKeepClear(layout, gateZoneSpec), profile: brief.profile, maxPlots: brief.targetPlots || Infinity }); T('reclaimLand');
  finalizePlotMeasures(layout, lim.minA, lim.minW); T('finalizePlotMeasures');
  trimAmenitiesFromRoads(layout); T('trimAmenitiesFromRoads');
  ensureAmenityAccess(layout); T('ensureAmenityAccess');
  linkLandlockedAmenities(layout); T('linkLandlockedAmenities');
  reconcileGreens(layout); T('reconcileGreens');
  for (const nm of ['Entrance plaza', 'Visitor parking & security']) { const g2 = layout.amenities.filter(a => a.kind === 'plaza' && a.name === nm); if (g2.length > 1) g2.sort((x, y) => ringCentroid(x.polygon.outer)[0] - ringCentroid(y.polygon.outer)[0]).forEach((a, i) => { a.name = nm + ' ' + (i + 1); }); }
  { // two gardens that are not one piece never share a name: plain "Garden N" names are numbered once, top to bottom
    const gard = layout.amenities.filter(a => a.kind === 'park' && /^Gardens? \d+$/.test(a.name)).sort((x, y) => (ringCentroid(y.polygon.outer)[1] - ringCentroid(x.polygon.outer)[1]) || (ringCentroid(x.polygon.outer)[0] - ringCentroid(y.polygon.outer)[0]));
    gard.forEach((a, i) => { a.name = 'Garden ' + (i + 1); });
  }
  for (const a of layout.amenities) { // a sports amenity is a real, standard court (with run-off and a seating strip), named for it
    if (a.kind !== 'sports') continue;
    const ring = a.polygon.outer, ang = minAreaRectAngle(ring), ca = Math.cos(-ang), sa = Math.sin(-ang), xs = ring.map(q => q[0] * ca - q[1] * sa), ys = ring.map(q => q[0] * sa + q[1] * ca);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys), c = pickCourt(Math.max(w, h), Math.min(w, h));
    a.sport = c.id; a.name = c.name;
  }
  const scored = scoreLayout(layout, brief);
  if (params._gsRetry !== 2 && (params.gardenScale ?? 0.5) < 1.3 && Math.min(scored.stats.pct.open, 100 * [...layout.amenities.filter(a => a.kind === 'park'), ...layout.greens.filter(g => g.kind !== 'buffer')].reduce((t, g) => t + (g.area ?? polyArea(g.polygon)), 0) / scored.stats.siteArea) < Math.max(P_open, brief.greenMinPct || 0) * 1.02) return buildCandidate(brief, styleIn, { ...params, gardenScale: (params.gardenScale ?? 0.5) < 1 ? 1 : 1.3, _gsRetry: (params.gardenScale ?? 0.5) < 1 ? 1 : 2 }); // still short of the open-space minimum (the gate zones take land): one more, larger garden top-up
  return scored;
}
export { finalizePlotMeasures };
