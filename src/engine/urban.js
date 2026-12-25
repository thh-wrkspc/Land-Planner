// Urban design moves on top of the row layout. Both work on any land:
//   curved streets: the rows are planned on a straightened copy of the site and bent back. The bend is a vertical shear
//     (y moves by a smooth function of x), which keeps every area exactly and returns the boundary to where it was,
//     so streets curve, plots keep their size and front their road, and nothing leaves the site.
//   a curved garden road: the colony stays straight and only the street along a garden bows into it,
//   fountain circles: where a street crosses the main road, a round island with a fountain and a ring road round it.
import { rect, inter, diff, union, offset, polyArea, bbox, interArea, inPolys } from './geometry.js';

const R = (v, n = 2) => +v.toFixed(n);

// ---- curved streets
/** drops corners that lie on the straight line between their neighbours (the extra points of a bent edge that is straight again) */
function straighten(ring, tol = 0.02) {
  const r = ring.slice();
  for (let i = 0; r.length > 3 && i < r.length;) {
    const a = r[(i + r.length - 1) % r.length], b = r[i], c = r[(i + 1) % r.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1e-9;
    if (Math.abs((c[0] - a[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (c[1] - a[1])) / l < tol) { r.splice(i, 1); i = Math.max(0, i - 1); } else i++;
  }
  return r;
}
const dense = (ring, step = 4) => ring.flatMap((p, i) => {
  const q = ring[(i + 1) % ring.length], n = Math.max(1, Math.ceil(Math.abs(q[0] - p[0]) / step));
  return Array.from({ length: n }, (_, k) => [p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n]);
});

/**
 * The bend for a site lying between x0 and x1 in the row frame. shape: 'arc' (one bow) or 'wave' (an S); a small site takes a bow, a long one an S.
 * @returns {{at:Function, slope:Function, widen:number, shape:string, bend:Function, flat:Function}}
 */
export function makeBend(x0, x1, shape) {
  const span = x1 - x0, sweep = shape === 'crescent', wave = shape === 'wave' || (!sweep && shape !== 'arc' && span >= 220), k = (wave ? 2 : 1) * Math.PI / span;
  const steep = sweep ? 0.2 : 0.16, amp = Math.min(sweep ? 28 : 10, steep / k), widen = Math.hypot(1, amp * k); // a sloping road is narrower across than it is tall: built a little wider
  const at = (x) => amp * Math.sin(k * (x - x0)), slope = (x) => amp * k * Math.cos(k * (x - x0));
  const map = (poly, dir) => {
    const ring = (r) => straighten(dense(r).map(([x, y]) => [x, y + dir * at(x)]));
    return { outer: ring(poly.outer), holes: (poly.holes || []).map(ring) };
  };
  return { at, slope, widen, shape: wave ? 'wave' : 'arc', bend: (poly) => map(poly, 1), flat: (poly) => map(poly, -1) };
}

// ---- the circular colony: a round garden, a ring road, a double ring of plots and an outer ring road
/**
 * Finds where the circle stands. It is only made where the WHOLE outer ring lies inside the land, so the boundary never cuts it.
 * @param {object} F { site (row frame), rho (radius of the outer ring road's centre line), reach (outer edge), gate, gateOnSide, alt }
 * @returns {{cx:number, cy:number, gateStreet:number}|null} gateStreet: 0 = the entry street is the circle's own axis, 1 / -1 = it is the street above / below the circle, null = the gate is on another side
 */
export function findCircleSite({ site, rho, reach, gate, gateOnSide, mainShift = 0, alt = 0 }) {
  const [x0, y0, x1, y1] = bbox(site.outer), mid = [(x0 + x1) / 2, (y0 + y1) / 2], found = [];
  const ys = gateOnSide ? [[gate[1], 0], [gate[1] - rho - mainShift, 1], [gate[1] + rho + mainShift, -1]] : Array.from({ length: Math.max(0, Math.floor((y1 - y0 - 2 * reach) / 4) + 1) }, (_, i) => [y0 + reach + i * 4, null]);
  const xs = Array.from({ length: Math.max(0, Math.floor((x1 - x0 - 2 * reach) / 4) + 1) }, (_, i) => x0 + reach + i * 4);
  if (!gateOnSide && gate[0] - reach > x0 && gate[0] + reach < x1) xs.push(gate[0]);
  for (const [cy, gateStreet] of ys) for (const cx of xs) {
    const onAxis = !gateOnSide && Math.abs(cx - gate[0]) < 0.01;
    if (!gateOnSide && !onAxis && Math.abs(cx - gate[0]) < reach + 20) continue; // the entry road meets the circle on its axis, or passes well clear of it
    const d = disc([cx, cy], reach + 0.5, 48); if (interArea([d], [site]) < 0.9995 * polyArea(d)) continue;
    found.push({ cx, cy, gateStreet, score: Math.hypot(cx - mid[0], cy - mid[1]) + (gateStreet === 0 || onAxis ? 0 : 45) });
  }
  found.sort((a, b) => a.score - b.score);
  return found[0] && alt ? found.find((f) => Math.hypot(f.cx - found[0].cx, f.cy - found[0].cy) > 35) || null : found[0] || null;
}

/**
 * Everything inside the circle, drawn round from the start (no straight row is cut to fit): plots are sectors with straight fronts on their ring road.
 * @param {object} F { c, re: outer edge of the plots, w: ring road width, inner, outer: plot types of the two rings, radials: [E, N, W, S] widths, minW, half: half side of the square block round it }
 * @returns {{garden, roads:object[], plots:object[], corners:object[]}}
 */
export function circleCore({ c, re, w, inner, outer, radials, minW, half }) {
  const rb = re - outer.d, rf = rb - inner.d, rg = rf - w, at = (r, a) => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
  const plots = [], fronts = { inner: [], outer: [] }, cuts = { inner: [], outer: [] };
  const ring = (name, t, front, back) => {
    const rm = (front + back) / 2, list = [];
    for (let q = 0; q < 4; q++) {
      const h0 = radials[q] / 2, h1 = radials[(q + 1) % 4] / 2, base = q * Math.PI / 2;
      const lo = (r) => base + Math.asin(h0 / r), hi = (r) => base + Math.PI / 2 - Math.asin(h1 / r), span = (r) => r * (hi(r) - lo(r));
      const n = Math.max(1, Math.min(Math.round(span(rm) / t.w), Math.floor(span(Math.min(front, back)) / (minW + 0.15)))), edge = (i, r) => lo(r) + (hi(r) - lo(r)) * i / n;
      for (let i = 0; i < n; i++) list.push({ t, a0: edge(i, front), a1: edge(i + 1, front), b0: edge(i, back), b1: edge(i + 1, back), corner: i === 0 || i === n - 1, w: span(rm) / n });
    }
    fronts[name] = list.flatMap((p) => [p.a0, p.a1]); cuts[name] = list.flatMap((p) => [p.b0, p.b1]);
    return list.map((p) => ({ ...p, name, front, back }));
  };
  const all = [...ring('inner', inner, rf, rb), ...ring('outer', outer, re, rb)];
  for (const p of all) {
    // the two rings stand back to back: each plot also carries the corners of the plots behind it, so the shared line is one line
    const behind = cuts[p.name === 'inner' ? 'outer' : 'inner'].filter((a) => a > p.b0 + 0.002 && a < p.b1 - 0.002).sort((a, b) => b - a), pts = [at(p.front, p.a0), at(p.front, p.a1), at(p.back, p.b1), ...behind.map((a) => at(p.back, a)), at(p.back, p.b0)];
    const mid = (p.a0 + p.a1) / 2, s = p.name === 'inner' ? -1 : 1;
    plots.push({ poly: { outer: (s < 0 ? pts : pts.reverse()).map((q) => q.map((v) => R(v, 3))), holes: [] }, t: p.t, w: p.w, d: p.t.d, face: 1, row: null, bbk: { ya: c[1] }, front: [at(p.front, p.a0), at(p.front, p.a1)], out: [s * Math.cos(mid), s * Math.sin(mid)], round: true, corner: p.corner });
  }
  const loop = (r, angles) => [...new Set(angles.map((a) => R(a, 6)))].sort((a, b) => a - b).map((a) => at(r, a));
  const garden = disc(c, rg, 72), hole = (pts) => pts.slice().reverse();
  const bar = (k) => { const h = radials[k] / 2, a = rg + 1, b = re + 1, q = [[a, -h], [b, -h], [b, h], [a, h]], co = [1, 0, -1, 0][k], si = [0, 1, 0, -1][k]; return { outer: q.map(([x, y]) => [c[0] + x * co - y * si, c[1] + x * si + y * co]), holes: [] }; };
  const roads = [
    { kind: 'street', width: w, polys: [{ outer: loop(rf, fronts.inner), holes: [hole(garden.outer)] }] },
    { kind: 'street', width: w, polys: [{ outer: disc(c, re + w, 96).outer, holes: [hole(loop(re, fronts.outer))] }] },
    ...radials.map((rw, k) => ({ kind: rw > w + 0.5 ? 'main' : 'street', width: rw, polys: [bar(k)] })),
  ];
  // between the ring and the straight streets round it stay four corners: play areas and small gardens
  const corners = diff([rect(c[0] - half, c[1] - half, c[0] + half, c[1] + half)], [disc(c, re + w, 96)]).flatMap((q) => offset(offset([q], -1.2), 1.2)).filter((q) => polyArea(q) > 120);
  return { garden, roads, plots, corners };
}

/** Streets that leave the circle straight and then swing away: the shift is zero across the circle and grows smoothly towards both ends of the site. */
export const SWING_WIDEN = Math.hypot(1, 0.18); // a sloping road is a little narrower across: built that much wider
export function makeSwing(x0, x1, cx, reach, site, hold = 0) { // hold: -1 / 1 = the entry road comes in from that side and stays straight
  const steep = 0.18, l = cx - reach - 4, r = cx + reach + 4;
  const part = (len) => (len < 45 ? 0 : Math.min(26, 2 * steep * len / Math.PI)), al = hold < 0 ? 0 : part(l - x0), ar = hold > 0 ? 0 : part(x1 - r);
  const make = (sl, sr) => {
    const at = (x) => (x > r && ar ? sr * ar * (1 - Math.cos(Math.PI * Math.min(1, (x - r) / (x1 - r)))) / 2 : x < l && al ? sl * al * (1 - Math.cos(Math.PI * Math.min(1, (l - x) / (l - x0)))) / 2 : 0);
    const map = (poly, dir) => { const ring = (q) => straighten(dense(q).map(([x, y]) => [x, y + dir * at(x)])); return { outer: ring(poly.outer), holes: (poly.holes || []).map(ring) }; };
    return { at, slope: (x) => (at(x + 0.5) - at(x - 0.5)), widen: SWING_WIDEN, shape: 'swing', bend: (p) => map(p, 1), flat: (p) => map(p, -1) };
  };
  // swing the way the land itself runs: the side that leaves the straightened site lowest needs the fewest cut plots at the boundary
  const tall = (b) => { const f = bbox(b.flat(site).outer); return f[3] - f[1]; };
  return [make(1, 1), make(1, -1), make(-1, 1), make(-1, -1)].sort((a, b) => tall(a) - tall(b))[0];
}

// ---- one curved garden road in a straight colony
/**
 * The street along a garden bows into it; every other street stays straight. The two rows across the street share the land this frees,
 * so the plots that face the garden (the ones a builder charges more for) become deeper, evenly along the bow. Works in the row frame.
 * @param {object} F { hRoads, streets (same order), amen, plots, blocks: [{ya,yb}], count, spare: garden land (m2) above the legal minimum }
 * @returns {number} how many streets were bowed
 */
export function bowGardenRoads({ hRoads, streets, amen, plots, blocks, count = 1, spare = Infinity }) {
  const options = [];
  for (const park of amen.filter((a) => a.kind === 'park')) streets.forEach((s, i) => {
    const b = bbox(park.polygon.outer), lo = s.yc - s.w / 2, hi = s.yc + s.w / 2, up = Math.abs(b[1] - hi) < 0.5 ? 1 : Math.abs(b[3] - lo) < 0.5 ? -1 : 0; if (!up || !hRoads[i]) return;
    const near = up > 0 ? lo : hi, blk = blocks.find((q) => Math.abs((up > 0 ? q.yb : q.ya) - near) < 0.5); if (!blk) return;
    const len = b[2] - b[0], tall = b[3] - b[1], depth = blk.yb - blk.ya, amp = Math.min(9, 0.24 * tall, 0.24 * depth, 0.09 * len); // at most a quarter more depth
    if (len < 50 || amp < 4 || polyArea(park.polygon) < 0.9 * len * tall) return;
    const facing = plots.filter((p) => { const q = bbox(p.poly.outer); return q[0] > b[0] - 1 && q[2] < b[2] + 1 && Math.abs((up > 0 ? q[3] : q[1]) - near) < 0.1; });
    const span = facing.reduce((t, p) => { const q = bbox(p.poly.outer); return t + q[2] - q[0]; }, 0); if (span < 0.6 * len) return; // only where homes look onto the garden
    const strip = rect(b[0], lo, b[2], hi); if (hRoads[i].polys.reduce((t, r) => t + interArea([r], [strip]), 0) < 0.98 * len * s.w) return;
    options.push({ park, i, s, up, near, blk, x0: b[0], x1: b[2], amp, score: amp * span });
  });
  options.sort((a, b) => b.score - a.score);
  const used = []; let made = 0;
  for (const o of options) {
    if (made >= count) break;
    if (used.some((u) => u.park === o.park || u.blk === o.blk || u.i === o.i)) continue;
    const { x0, x1, up, near, blk, s } = o, amp = Math.min(o.amp, 1.9 * spare / (x1 - x0)); if (amp < 4) continue; // the bow is as deep as the open space the law asks for allows
    const k = Math.PI / (x1 - x0), at = (x) => (x <= x0 || x >= x1 ? 0 : amp * Math.sin(k * (x - x0)) ** 2), slope = (x) => (x <= x0 || x >= x1 ? 0 : amp * k * Math.sin(2 * k * (x - x0)));
    const base = up > 0 ? blk.ya : blk.yb, depth = Math.abs(near - base), move = ([x, y]) => [x, y + up * at(x) * Math.max(0, Math.min(1, Math.abs(y - base) / depth))];
    const inBlock = (poly) => { const q = bbox(poly.outer); return q[1] > blk.ya - 0.1 && q[3] < blk.yb + 0.1 && q[2] > x0 && q[0] < x1; };
    const items = [...plots.map((p) => [p, 'poly']), ...amen.filter((a) => a !== o.park).map((a) => [a, 'polygon'])].filter(([it, key]) => inBlock(it[key]));
    // every shape in the block bends at the same points, so neighbours still share their edges exactly
    const xs = [...new Set([x0, x1, ...Array.from({ length: Math.ceil((x1 - x0) / 5) }, (_, n) => x0 + n * 5), ...items.flatMap(([it, key]) => it[key].outer.map((q) => q[0]))].map((x) => R(x)))].filter((x) => x >= x0 - 0.01 && x <= x1 + 0.01).sort((a, b) => a - b);
    const bent = (ring) => straighten(ring.flatMap((a, n) => {
      const c = ring[(n + 1) % ring.length], mids = xs.filter((x) => x > Math.min(a[0], c[0]) + 0.05 && x < Math.max(a[0], c[0]) - 0.05); if (a[0] > c[0]) mids.reverse();
      return [a, ...mids.map((x) => [x, a[1] + (c[1] - a[1]) * (x - a[0]) / (c[0] - a[0])])];
    }).map(move), 0.005);
    const road = { outer: [...xs.map((x) => [x, near + up * at(x)]), ...xs.slice().reverse().map((x) => [x, near + up * (at(x) + s.w * Math.hypot(1, slope(x)))])], holes: [] };
    if (up < 0) road.outer.reverse();
    const garden = biggest(diff([o.park.polygon], [road])); if (!garden || (garden.holes || []).length) continue;
    const loss = polyArea(o.park.polygon) - polyArea(garden); if (loss > spare) continue; // the open space the law asks for stays
    spare -= loss;
    const h = hRoads[o.i]; h.polys = union([...diff(h.polys, [rect(x0, s.yc - s.w / 2 - 0.01, x1, s.yc + s.w / 2 + 0.01)]), ...inter(h.polys, [rect(x0 - 0.05, s.yc - s.w / 2, x0 + 0.05, s.yc + s.w / 2)]), ...inter(h.polys, [rect(x1 - 0.05, s.yc - s.w / 2, x1 + 0.05, s.yc + s.w / 2)]), road]);
    for (const [it, key] of items) {
      if (key === 'poly') { const q = bbox(it.poly.outer), fy = it.face < 0 ? q[1] : q[3]; it.front = it.front || [[q[0], fy], [q[2], fy]].map(move); it.out = it.out || [0, it.face]; it.bowed = true; }
      it[key] = { outer: bent(it[key].outer).map((q) => q.map((v) => R(v, 3))), holes: [] }; if (key === 'polygon') it.area = R(polyArea(it.polygon), 1);
    }
    o.park.polygon = garden; o.park.area = R(polyArea(garden), 1); used.push(o); made++;
  }
  return made;
}

// ---- fountain circles
const disc = (c, r, n = 40) => ({ outer: Array.from({ length: n }, (_, i) => [c[0] + r * Math.cos(i * 2 * Math.PI / n), c[1] + r * Math.sin(i * 2 * Math.PI / n)]), holes: [] });
const clean = (ring) => ring.map((q) => [R(q[0]), R(q[1])]);
const biggest = (polys) => polys.slice().sort((a, b) => polyArea(b) - polyArea(a))[0];

/** Crossings of two streets, the wider the better, with room for a circle inside the site and clear of the gates. */
function crossings(L, ro) {
  const site = [{ outer: L.site.outer, holes: L.site.holes || [] }], found = [];
  for (let i = 0; i < L.roads.length; i++) for (let j = i + 1; j < L.roads.length; j++) {
    const a = L.roads[i], b = L.roads[j];
    for (const q of inter([a.polygon], [b.polygon])) {
      const bb = bbox(q.outer), c = [(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2], size = Math.max(bb[2] - bb[0], bb[3] - bb[1]);
      if (a.kind !== 'main' && b.kind !== 'main') continue; // a circle belongs on the main road, not on every small crossing
      if (size > 2.2 * Math.max(a.width, b.width) || polyArea(q) < 0.6 * a.width * b.width) continue; // a proper crossing, not two roads running together
      if (interArea([disc(c, ro + 3)], site) < 0.999 * polyArea(disc(c, ro + 3))) continue;
      if ((L.site.gates || []).some((g) => Math.hypot(g.xy[0] - c[0], g.xy[1] - c[1]) < ro + 25)) continue;
      found.push({ c, width: a.width + b.width + (a.kind === 'main' || b.kind === 'main' ? 6 : 0) });
    }
  }
  return found.sort((p, q) => q.width - p.width);
}

/**
 * Puts up to `count` fountain circles into a finished row layout (before the final plot measures).
 * Plots the ring road cuts into are trimmed; one that loses too much to stay a plot becomes open land for the tidy step.
 * @returns {number} how many were made
 */
export function addCircles(L, lim, count = 2) {
  const ri = 6, ro = 15, made = []; // a 9 m carriageway round a 12 m island
  const open = crossings(L, ro);
  // the widest crossing first; every next one as far from the circles already there as possible, and off their streets (never a row of circles on one road)
  const onStreetOf = (c) => made.some((o) => L.roads.some((r) => inPolys(o, [r.polygon]) && inPolys(c, [r.polygon])));
  const gap = (c) => Math.min(...made.map((o) => Math.hypot(o[0] - c[0], o[1] - c[1])));
  while (made.length < count && open.length) {
    if (made.length) open.sort((p, q) => (onStreetOf(p.c) - onStreetOf(q.c)) || gap(q.c) - gap(p.c));
    const { c } = open.shift();
    if (made.length && (gap(c) < 90 || onStreetOf(c))) continue; // never a row of circles on one road
    const outer = disc(c, ro), island = disc(c, ri), keep = [];
    const hit = L.amenities.filter((a) => interArea([a.polygon], [outer]) > 0.3 * a.area);
    if (hit.length) continue; // a circle never swallows a temple or a garden
    for (const p of L.plots) {
      const poly = { outer: p.outer, holes: [] };
      if (interArea([poly], [outer]) < 0.05) { keep.push(p); continue; }
      const cut = biggest(diff([poly], [outer]));
      if (!cut || (cut.holes || []).length || polyArea(cut) < Math.max(lim.minA, 0.85 * (p.planned || 0))) continue;
      p.outer = clean(cut.outer); p.area = R(polyArea(cut), 1); p.flags = [...new Set([...(p.flags || []), 'edge'])]; keep.push(p);
    }
    L.plots = keep;
    for (const a of L.amenities) if (interArea([a.polygon], [outer]) > 0.05) { const cut = biggest(diff([a.polygon], [outer])); if (cut) { a.polygon = { outer: clean(cut.outer), holes: [] }; a.area = R(polyArea(a.polygon), 1); } }
    L.greens = L.greens.flatMap((g) => diff([g.polygon], [outer]).filter((q) => polyArea(q) > 1).map((q, i) => ({ ...g, id: i ? `${g.id}-c${i}` : g.id, polygon: q, area: R(polyArea(q), 1) })));
    // the streets stop at the ring, which carries the traffic round the island (a street crossing the circle becomes its two ends)
    // cut square-ended just outside the island: the ends lie under the ring, and no thin horns are left
    const h = ri + 1, core = { outer: [[c[0] - h, c[1] - h], [c[0] + h, c[1] - h], [c[0] + h, c[1] + h], [c[0] - h, c[1] + h]], holes: [] };
    L.roads = L.roads.flatMap((r) => (interArea([r.polygon], [core]) < 0.5 ? [r] : diff([r.polygon], [core]).filter((q) => polyArea(q) > 20).map((q, i) => ({ ...r, id: i ? `${r.id}-${i + 1}` : r.id, polygon: q, length: R(polyArea(q) / r.width, 1) }))));
    diff([outer], [island]).forEach((q, i) => L.roads.push({ id: `R-circle-${made.length + 1}-${i + 1}`, kind: 'lane', width: ro - ri, polygon: q, length: R(polyArea(q) / (ro - ri), 1) }));
    made.push(c);
    const solid = biggest(union([island])) || island;
    L.amenities.push({ id: `circle-${made.length}`, kind: 'rotary', name: made.length > 1 ? `Fountain circle ${made.length}` : 'Fountain circle', area: R(polyArea(solid), 1), polygon: { outer: clean(solid.outer), holes: [] }, anchor: c.map((v) => R(v)) });
  }
  L.plots.forEach((p, i) => { p.id = 'P-' + String(i + 1).padStart(3, '0'); });
  return made.length;
}
