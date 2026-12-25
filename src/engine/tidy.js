// Finishing work on a finished layout, the things a planner fixes by eye. Nothing here knows any particular site.
//   1. beaks: a thin tongue sticking out of a plot (the last plot of a row on a slanted boundary) is cut off,
//   2. unequal halves: where two plots lie back to back and one is far deeper than the other, the common line moves so both get a fair depth,
//   3. left-over land: nothing is left as bare waste. Each piece goes to the garden beside it, else to the plot beside it while that stays a
//      sensible shape, else it is planted as a small green corner (a sliver becomes a planted edge).
import { rect, inter, interArea, diff, union, offset, strip, polyArea, polysArea, bbox, rotPt, ringArea, dist, inPolys } from './geometry.js';

const R = (v, n = 2) => +v.toFixed(n);
const asPoly = (p) => ({ outer: p.outer, holes: [] });
const clean = (ring) => ring.map((q) => [R(q[0]), R(q[1])]);
const biggest = (polys) => polys.slice().sort((a, b) => polyArea(b) - polyArea(a))[0];
const markEdge = (p) => { if (!(p.flags || []).includes('edge')) (p.flags = p.flags || []).push('edge'); };

/** true for a plain rectangle: most plots, which need none of the shape work */
const isRect = (ring) => ring.length === 4 && polyArea({ outer: ring }) > 0.97 * dist(ring[0], ring[1]) * dist(ring[1], ring[2]);
/** the grown shape of one plot, with whatever the join tolerance carried onto a road or a neighbour taken off again */
function ownLand(grown, p, plots, roads) {
  const b = bbox(grown.outer), near = plots.filter((o) => { if (o === p) return false; const c = bbox(o.outer); return !(c[0] > b[2] || b[0] > c[2] || c[1] > b[3] || b[1] > c[3]); });
  return biggest(diff([grown], [...roads, ...near.map(asPoly)]))?.outer || grown.outer;
}
/** drops corners that lie within `tol` metres of the line between their neighbours */
function simplify(ring, tol = 0.1) {
  const r = ring.slice();
  for (let changed = true; changed && r.length > 3;) {
    changed = false;
    for (let i = 0; i < r.length; i++) {
      const a = r[(i + r.length - 1) % r.length], b = r[i], c = r[(i + 1) % r.length], l = dist(a, c) || 1e-9;
      if (Math.abs((c[0] - a[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (c[1] - a[1])) / l < tol) { r.splice(i, 1); changed = true; break; }
    }
  }
  return r;
}
function reflexCount(ring) {
  const sign = ringArea(ring) >= 0 ? 1 : -1; let n = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[(i + ring.length - 1) % ring.length], b = ring[i], c = ring[(i + 1) % ring.length];
    if (sign * ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) < -1e-6) n++;
  }
  return n;
}
/** two shapes as one, or null when they do not make one solid piece */
function merged(base, piece) {
  const u = union([base], offset([piece], 0.04));
  if (u.length !== 1 || (u[0].holes || []).length) return null;
  return { outer: simplify(u[0].outer), holes: [] };
}
const thinArea = (poly, r) => polyArea(poly) - polysArea(offset(offset([poly], -r), r));
/** how much of the front line (metres, roughly) still has road just outside the plot */
const onRoad = (edge, roads) => (edge?.length >= 2 ? interArea(strip(edge, 0.6), roads) / 0.3 : 0);

function trimBeaks(L, lim) {
  const roads = L.roads.map((r) => r.polygon);
  for (const p of L.plots) {
    if (isRect(p.outer)) continue;
    const poly = asPoly(p), body = biggest(inter(offset(offset([poly], -1.5), 1.5), [poly]));
    if (!body || polyArea(body) < lim.minA) continue;
    const tails = diff([poly], [body]).filter((q) => polyArea(q) > 2.5);
    if (!tails.length) continue;
    const cut = biggest(diff([poly], tails));
    if (!cut || (cut.holes || []).length || polyArea(cut) < lim.minA || onRoad(p.frontEdge, roads) < 1 || interArea(offset([cut], 0.6), roads) < 1) continue;
    p.outer = clean(simplify(cut.outer)); p.area = R(polyArea(asPoly(p)), 1); markEdge(p);
  }
}

function balanceDepths(L, lim) {
  const roads = L.roads.map((r) => r.polygon);
  for (const p of L.plots) {
    if (!(p.frontEdge?.length >= 2)) continue;
    const [f0, f1] = p.frontEdge, base = Math.atan2(f1[1] - f0[1], f1[0] - f0[0]);
    // a corner plot may carry its side road as the front, so the stacking is looked for along both of its axes, each way
    search: for (const ang of [base, base + Math.PI / 2, base + Math.PI, base - Math.PI / 2]) {
      const turn = (v) => rotPt(v, -ang), back = (v) => rotPt(v, ang), pr = p.outer.map(turn), bp = bbox(pr);
      if (onRoad([back([bp[0], bp[1]]), back([bp[2], bp[1]])], roads) < 0.6 * (bp[2] - bp[0])) continue; // p's own road is below it in this frame
      for (const q of L.plots) {
        if (q === p) continue;
        const qr = q.outer.map(turn), bq = bbox(qr);
        if (Math.abs(bq[0] - bp[0]) > 0.6 || Math.abs(bq[2] - bp[2]) > 0.6 || Math.abs(bq[1] - bp[3]) > 0.4) continue;
        if (bp[3] - bp[1] < 1.35 * (bq[3] - bq[1])) continue; // only the deeper one gives land away
        const farEdge = [back([bq[0], bq[3]]), back([bq[2], bq[3]])];
        if (onRoad(farEdge, roads) < 0.6 * (bq[2] - bq[0])) continue; // the shallow plot must have its own road behind
        const both = merged({ outer: pr, holes: [] }, { outer: qr, holes: [] }); if (!both) continue;
        const bb = bbox(both.outer), side = (y, below) => biggest(inter([both], [rect(bb[0] - 1, below ? bb[1] - 1 : y, bb[2] + 1, below ? y : bb[3] + 1)]));
        let lo = bb[1], hi = bb[3];
        for (let k = 0; k < 24; k++) { const mid = (lo + hi) / 2, part = side(mid, true); if (!part || polyArea(part) < polyArea(both) / 2) lo = mid; else hi = mid; }
        const near = side((lo + hi) / 2, true), far = side((lo + hi) / 2, false);
        if (!near || !far || polyArea(near) < lim.minA || polyArea(far) < lim.minA) continue;
        // the join tolerance must not carry either half onto a road; a half that is no longer a plain rectangle says so
        for (const [x, half] of [[p, near], [q, far]]) {
          x.outer = clean(biggest(diff([{ outer: half.outer.map(back), holes: [] }], roads))?.outer || half.outer.map(back));
          if (!isRect(x.outer)) markEdge(x);
        } q.frontEdge = farEdge.map((v) => v.map((c) => R(c)));
        for (const x of [p, q]) x.area = R(polyArea(asPoly(x)), 1);
        break search;
      }
    }
  }
}

/** land no road, plot, amenity or garden uses yet */
const bareLand = (L) => diff([{ outer: L.site.outer, holes: L.site.holes || [] }], [...L.roads.map((r) => r.polygon), ...L.plots.map(asPoly), ...L.amenities.map((a) => a.polygon), ...L.greens.filter((g) => g.kind !== 'leftover' && g.kind !== 'buffer').map((g) => g.polygon)]).filter((q) => polyArea(q) > 1);

/** A strip of bare land behind a row goes to the whole row at once: every plot grows straight back between its own side lines.
 *  (Handed out plot by plot, one grew and the next did not, which left a comb of long and short plots.) */
function extendBacks(L, noPlots) {
  const free = diff(bareLand(L), noPlots), roads = L.roads.map((r) => r.polygon); if (!free.length) return;
  for (const p of L.plots) {
    const ring = simplify(p.outer), fe = p.frontEdge; if (ring.length !== 4 || !(fe?.length >= 2)) continue;
    const mid = [(fe[0][0] + fe[1][0]) / 2, (fe[0][1] + fe[1][1]) / 2], gap = (i) => { const a = ring[i], b = ring[(i + 1) % 4]; return dist([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], mid); };
    const i = [0, 1, 2, 3].sort((a, b) => gap(a) - gap(b))[0], [f0, f1, b1, b0] = [0, 1, 2, 3].map((k) => ring[(i + k) % 4]);
    const w = dist(b0, b1), l0 = dist(f0, b0), l1 = dist(f1, b1), A = polyArea(asPoly(p)), more = Math.min(12, (1.78 * (p.planned || A) - A) / w); if (more < 0.5 || w < 3) continue;
    const go = (f, b, l) => [b[0] + (b[0] - f[0]) / l * more, b[1] + (b[1] - f[1]) / l * more], add = inter([{ outer: [b0, b1, go(f1, b1, l1), go(f0, b0, l0)], holes: [] }], free).filter((q) => interArea(offset([q], 0.3), [asPoly(p)]) / 0.3 > 0.7 * w);
    if (add.length !== 1 || polyArea(add[0]) < 1) continue;
    const grown = merged(asPoly(p), add[0]); if (!grown || grown.outer.length > 9 || reflexCount(grown.outer) > 1) continue;
    p.outer = clean(ownLand(grown, p, L.plots, roads)); p.area = R(polyArea(asPoly(p)), 1); markEdge(p);
  }
}

/** A gap between two plots of a row, too narrow to be a plot, is shared by the row: up to four plots on each side and the gap are divided again into equal parts. */
function shareGaps(L, lim) {
  const roads = L.roads.map((r) => r.polygon), dir = (p) => Math.atan2(p.frontEdge[1][1] - p.frontEdge[0][1], p.frontEdge[1][0] - p.frontEdge[0][0]);
  const turnOf = (a, b) => Math.abs(Math.sin(a - b)), touch = (a, b) => interArea(offset([a], 0.3), [b]) / 0.3;
  for (const q of bareLand(L).flatMap((e) => inter(offset(offset([e], -0.6), 0.6), [e]))) {
    if (polyArea(q) < 8 || interArea(offset([q], 0.5), roads) / 0.5 < 1) continue;
    const sides = L.plots.filter((p) => p.frontEdge?.length >= 2 && touch(q, asPoly(p)) > 0.6 * (polyArea(asPoly(p)) / Math.max(1, dist(...p.frontEdge)))); if (sides.length !== 2 || sides[0].typeId !== sides[1].typeId || turnOf(dir(sides[0]), dir(sides[1])) > 0.2) continue;
    const ang = dir(sides[0]), group = [...sides];
    for (const s of sides) for (let cur = s, k = 0; k < 3; k++) { const nx = L.plots.find((o) => !group.includes(o) && o.typeId === s.typeId && o.frontEdge?.length >= 2 && turnOf(dir(o), ang) < 0.2 && dist(o.frontEdge[0], cur.frontEdge[0]) < 1.8 * dist(...cur.frontEdge) && touch(asPoly(cur), asPoly(o)) > 6); if (!nx) break; group.push(nx); cur = nx; }
    const all = inter(union(offset([...group.map(asPoly), q], 0.06)), [{ outer: L.site.outer, holes: L.site.holes || [] }]), turn = (v) => rotPt(v, -ang), back = (v) => rotPt(v, ang); if (all.length !== 1) continue;
    const body = { outer: simplify(biggest(diff(all, [...roads, ...L.plots.filter((o) => !group.includes(o)).map(asPoly), ...L.amenities.map((a) => a.polygon)])).outer).map(turn), holes: [] }, bb = bbox(body.outer), each = polyArea(body) / group.length;
    if (each > 1.9 * group[0].planned) continue;
    const upTo = (x) => inter([body], [rect(bb[0] - 1, bb[1] - 1, x, bb[3] + 1)]), cuts = [bb[0] - 0.5];
    for (let k = 1; k < group.length; k++) { let lo = bb[0], hi = bb[2]; for (let n = 0; n < 24; n++) { const m = (lo + hi) / 2; if (polysArea(upTo(m)) < each * k) lo = m; else hi = m; } cuts.push((lo + hi) / 2); }
    cuts.push(bb[2] + 0.5);
    const parts = cuts.slice(1).map((x, k) => {
      const set = inter([body], [rect(cuts[k], bb[1] - 1, x, bb[3] + 1)]); if (set.length !== 1) return null;
      const outer = clean(simplify(set[0].outer).map(back)), fronts = outer.map((a, i) => [a, outer[(i + 1) % outer.length]]).map((e) => ({ e, on: onRoad(e, roads) })).filter((o) => turnOf(Math.atan2(o.e[1][1] - o.e[0][1], o.e[1][0] - o.e[0][0]), ang) < 0.3).sort((a, b) => b.on - a.on);
      return !fronts.length || dist(...fronts[0].e) < lim.minW + 0.05 || fronts[0].on < 0.8 * lim.minW || outer.length > 9 || reflexCount(outer) > 1 ? null : { outer, fe: fronts[0].e };
    });
    if (parts.some((x) => !x || polyArea(x) < Math.max(lim.minA, group[0].planned))) continue;
    group.sort((a, b) => turn(a.frontEdge[0])[0] - turn(b.frontEdge[0])[0]).forEach((p, k) => { p.outer = parts[k].outer; p.frontEdge = parts[k].fe; p.area = R(polyArea(asPoly(p)), 1); markEdge(p); });
  }
}

/** how much of a plot is taken up by deep narrow slits or steps in it */
const slitArea = (poly) => polysArea(offset(offset([poly], 1.5), -1.5)) - polyArea(poly);

function useLeftovers(L, lim, noPlots) {
  const site = [{ outer: L.site.outer, holes: L.site.holes || [] }], roads = L.roads.map((r) => r.polygon);
  const taken = () => union([...roads, ...L.plots.map(asPoly), ...L.amenities.map((a) => a.polygon), ...L.greens.filter((g) => g.kind !== 'leftover' && g.kind !== 'buffer').map((g) => g.polygon)]);
  // hair-thin gaps tie separate pockets into one long shape that nothing can take: each pocket is handled on its own
  const pieces = diff(site, taken()).filter((q) => polyArea(q) > 1).flatMap((q) => {
    const lumps = inter(offset(offset([q], -0.6), 0.6), [q]).filter((e) => polyArea(e) > 1);
    return [...lumps, ...(lumps.length ? diff([q], offset(lumps, 0.02)) : [q]).filter((e) => polyArea(e) > 1)];
  }).sort((a, b) => polyArea(b) - polyArea(a));
  L.greens = L.greens.filter((g) => g.kind !== 'leftover' && g.kind !== 'buffer');
  const boxes = new Map(), boxOf = (poly) => { let b = boxes.get(poly.outer); if (!b) boxes.set(poly.outer, (b = bbox(poly.outer))); return b; };
  const shared = (q, poly) => { // metres of common boundary, roughly
    const a = boxOf(q), b = boxOf(poly);
    return a[0] > b[2] + 1 || b[0] > a[2] + 1 || a[1] > b[3] + 1 || b[1] > a[3] + 1 ? 0 : interArea(offset([q], 0.4), [poly]) / 0.4;
  };
  const fits = (grown, others) => interArea([grown], others) < 0.8 && polyArea(grown) - interArea([grown], site) < 0.5;
  let corner = 0;
  for (const q of pieces) {
    // (a) the garden, play area or plaza beside it
    const gardens = L.amenities.filter((a) => ['park', 'kids', 'plaza'].includes(a.kind)).map((a) => ({ a, c: shared(q, a.polygon) })).filter((x) => x.c >= 2.5).sort((x, y) => y.c - x.c);
    let done = false;
    for (const { a } of gardens) {
      const grown = merged(a.polygon, q);
      if (!grown || grown.outer.length > 24 || !fits(grown, [...roads, ...L.plots.map(asPoly), ...L.amenities.filter((o) => o !== a).map((o) => o.polygon)])) continue;
      a.polygon = { outer: clean(grown.outer), holes: [] }; a.area = R(polyArea(a.polygon), 1); done = true; break;
    }
    if (done) continue;
    // (b) the plots beside it: the whole piece to one, else each takes the part that lies along its own width or depth
    let left = [q];
    const beside = L.plots.map((p) => ({ p, c: shared(q, asPoly(p)) })).filter((x) => x.c >= 2).sort((x, y) => y.c - x.c);
    for (const { p } of beside) {
      if (!left.length) break;
      const fe = p.frontEdge, ang = fe?.length >= 2 ? Math.atan2(fe[1][1] - fe[0][1], fe[1][0] - fe[0][0]) : 0;
      const bb = bbox(p.outer.map((v) => rotPt(v, -ang)));
      const bands = [rect(bb[0] - 80, bb[1], bb[2] + 80, bb[3]), rect(bb[0], bb[1] - 80, bb[2], bb[3] + 80)].map((r) => ({ outer: r.outer.map((v) => rotPt(v, ang)), holes: [] }));
      // or just as much as this plot may still grow, taken as a slice along its side or its back: the next neighbour takes the rest
      const room = 1.75 * (p.planned || polyArea(asPoly(p))) - polyArea(asPoly(p)), [x0, y0, x1, y1] = bb, qc = rotPt(bbox(q.outer).reduce((c, v, i) => (c[i % 2] += v / 2, c), [0, 0]), -ang);
      if (room > 4) bands.push(...[qc[0] > (x0 + x1) / 2 ? rect(x1 - 0.1, y0, x1 + room / (y1 - y0), y1) : rect(x0 - room / (y1 - y0), y0, x0 + 0.1, y1), qc[1] > (y0 + y1) / 2 ? rect(x0, y1 - 0.1, x1, y1 + room / (x1 - x0)) : rect(x0, y0 - room / (x1 - x0), x1, y0 + 0.1)].map((r) => ({ outer: r.outer.map((v) => rotPt(v, ang)), holes: [] })));
      if (L.params?.rounds) bands.length = 0; // round rows were given their full depth from the start: a plot takes a whole scrap or nothing, so the row keeps one back line
      const offers = [left, ...bands.map((band) => inter(left, [band]))].map((set) => set.filter((e) => polyArea(e) > 1 && shared(e, asPoly(p)) >= 1.5)).filter((set) => set.length).sort((x, y) => polysArea(y) - polysArea(x));
      for (const offer of offers) {
        let grown = asPoly(p); for (const part of offer) { grown = merged(grown, part) || grown; }
        const A = polyArea(grown), box = bbox(grown.outer.map((v) => rotPt(v, -ang))), planned = p.planned || polyArea(asPoly(p));
        const plug = A - polyArea(asPoly(p)) < 25 && reflexCount(p.outer) > 0 && slitArea(grown) < slitArea(asPoly(p)) - 3; // filling a slit makes the plot simpler: always worth it
        if (A < polyArea(asPoly(p)) + 1 || (!plug && (A > 1.8 * planned || grown.outer.length > 9 || reflexCount(grown.outer) > Math.max(1, reflexCount(p.outer))))) continue;
        if (!plug && A < 0.62 * (box[2] - box[0]) * (box[3] - box[1]) && grown.outer.length > 5) continue;
        if (!plug && (thinArea(grown, 1.2) > Math.max(2.5, thinArea(asPoly(p), 1.2) + 1) || slitArea(grown) > slitArea(asPoly(p)) + 3)) continue; // no new tail, no new slit
        if (!fits(grown, [...roads, ...noPlots, ...L.plots.filter((o) => o !== p).map(asPoly), ...L.amenities.map((a) => a.polygon)])) continue;
        p.outer = clean(ownLand(grown, p, L.plots, roads));
         p.area = R(polyArea(asPoly(p)), 1); markEdge(p);
        left = diff(left, offset(offer, 0.05)).filter((e) => polyArea(e) > 1); break;
      }
    }
    for (const q of left) {
    // (c) planted: a small green corner, or a planted edge when it is too thin to stand in
    const A = polyArea(q), usable = A >= 12 && offset([q], -1).length > 0, street = interArea(offset([q], 0.8), roads) > 0.5;
    L.greens.push(usable
      ? { id: 'G-V' + (++corner), kind: 'green', accessible: street, area: R(A, 1), polygon: q, note: 'Planted green corner: land too odd in shape for a plot' }
      : { id: 'G-V' + (++corner), kind: 'buffer', accessible: false, area: R(A, 1), polygon: q, note: 'Planted edge' });
    }
  }
}

/** @param {object} L finished layout with measured plots; lim = the smallest plot allowed (area, width); noPlots = land a plot may not grow into
 *  (gate courts, the clearance round a utility), which gardens and planting may still use */
export function tidyLayout(L, lim, noPlots = []) {
  trimBeaks(L, lim);
  balanceDepths(L, lim);
  if (!L.params?.rounds) extendBacks(L, noPlots);
  shareGaps(L, lim);
  useLeftovers(L, lim, noPlots);
}

/** area of the convex outline round a ring */
export function hullArea(ring) {
  const pts = ring.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = (set) => { const h = []; for (const q of set) { while (h.length > 1 && (h[h.length - 1][0] - h[h.length - 2][0]) * (q[1] - h[h.length - 2][1]) - (h[h.length - 1][1] - h[h.length - 2][1]) * (q[0] - h[h.length - 2][0]) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
  return Math.abs(ringArea([...half(pts), ...half(pts.reverse())]));
}
/** How far a plot is from a shape someone would buy, 0 = fine: a bite out of it or a tongue on it, a needle corner, a wedge, a ribbon. */
export function shapeFlaw(outer) {
  const r = simplify(outer, 0.15), A = Math.abs(ringArea(r)), bite = hullArea(r) - A; let f = bite > 1.5 ? 1 + Math.min(4, bite / 6) : 0, fill = 0, ratio = 1;
  r.forEach((b, i) => {
    const a = r[(i + r.length - 1) % r.length], c = r[(i + 1) % r.length], u = dist(a, b), v = dist(b, c);
    const deg = Math.acos(Math.max(-1, Math.min(1, ((a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1])) / (u * v || 1)))) * 180 / Math.PI; if (deg < 45 && u > 1 && v > 1) f += 1 + (45 - deg) / 10;
    const t = Math.atan2(c[1] - b[1], c[0] - b[0]), bb = bbox(r.map((q) => rotPt(q, -t))), w = bb[2] - bb[0], h = bb[3] - bb[1]; if (A / (w * h) > fill) { fill = A / (w * h); ratio = Math.max(w, h) / Math.min(w, h); }
  });
  return f + Math.max(0, 0.72 - fill) * 10 + Math.max(0, ratio - 3.6);
}
/** the share of its own best-fitting box a plot fills: 1 = rectangle, 0.5 = triangle */
function fillOf(outer) { const A = Math.abs(ringArea(outer)); return Math.max(...outer.map((a, i) => { const b = outer[(i + 1) % outer.length], t = Math.atan2(b[1] - a[1], b[0] - a[0]), bb = bbox(outer.map((q) => rotPt(q, -t))); return dist(a, b) < 1 ? 0 : A / ((bb[2] - bb[0]) * (bb[3] - bb[1])); })); }

/** Two neighbours, one good line. A plot with a tongue reaching beside its neighbour, a bite or a needle corner is joined with each neighbour in turn and the pair is divided again
 *  along a line that is already there (a side of either plot, carried on) or square to the street in equal parts; a wedge no line can mend becomes part of the plot beside it. Judged by shape alone. */
export function settleShapes(L, lim, noPlots = []) {
  const roads = L.roads.map((r) => r.polygon), away = (a, b, m) => a[0] > b[2] + m || b[0] > a[2] + m || a[1] > b[3] + m || b[1] > a[3] + m;
  const near = (list, box, m = 1) => list.filter((g) => !away(box, bbox(g.outer), m)), old = (p) => p.planned || polyArea(asPoly(p));
  const frontOf = (outer, was, rds) => { const a0 = was?.length >= 2 ? Math.atan2(was[1][1] - was[0][1], was[1][0] - was[0][0]) : null;
    return outer.map((a, i) => [a, outer[(i + 1) % outer.length]]).filter((e) => dist(...e) >= lim.minW + 0.02).map((e) => ({ e, on: onRoad(e, rds), same: a0 !== null && Math.abs(Math.sin(Math.atan2(e[1][1] - e[0][1], e[1][0] - e[0][0]) - a0)) < 0.3 })).filter((o) => o.on > 0.8 * lim.minW && o.on > 0.6 * dist(...o.e)).sort((a, b) => b.same - a.same || b.on - a.on)[0]?.e; };
  const put = (p, part) => { p.outer = part.outer; p.frontEdge = part.fe.map((v) => v.map((c) => R(c))); p.area = R(polyArea(asPoly(p)), 1); markEdge(p); };
  // a small wedge is a flaw too, however straight its sides: nobody builds on a triangle half the size of the plots beside it
  const usual = L.plots.map((p) => polyArea(asPoly(p))).sort((a, b) => a - b)[L.plots.length >> 1] || 0, wedge = (outer) => polyArea({ outer }) < 0.8 * usual && fillOf(outer) < 0.8, flaw = (outer) => shapeFlaw(outer) + (wedge(outer) ? 1.6 : 0);
  let planted = L.greens.filter((g) => /^G-S/.test(g.id)).length;
  for (let round = 0, moved = true; round < 3 && moved; round++) {
    moved = false;
    for (const p of L.plots.map((q) => ({ q, f: flaw(q.outer) })).filter((o) => o.f > 0.7).sort((a, b) => b.f - a.f).map((o) => o.q)) {
      if (!L.plots.includes(p)) continue;
      const fp = flaw(p.outer), box = bbox(p.outer), rds = near(roads, box, 60); let best = null; const offer = (o) => { if (o.gain > 0.6 && (!best || o.gain > best.gain)) best = o; };
      for (const q of L.plots) {
        if (q === p || away(box, bbox(q.outer), 0.5) || interArea(offset([asPoly(p)], 0.3), [asPoly(q)]) / 0.3 < 2) continue;
        const both = merged(asPoly(p), asPoly(q)); if (!both) continue;
        const fq = flaw(q.outer), bb = bbox(both.outer), most = Math.max(1.9 * Math.max(old(p), old(q)), polyArea(asPoly(p)), polyArea(asPoly(q)));
        // a planted scrap between or beside the two may be used as well
        const scraps = L.greens.filter((g) => /^G-[VES]/.test(g.id) && !away(bb, bbox(g.polygon.outer), 0.3) && interArea([g.polygon], noPlots) < 0.3), sets = [{ U: both, use: [] }];
        for (const g of scraps) { const last = sets[sets.length - 1], U = merged(last.U, g.polygon); if (U) sets.push({ U, use: [...last.use, g] }); }
        for (const { U, use } of sets) {
          const own = biggest(diff([U], [...rds, ...near(L.plots.filter((o) => o !== p && o !== q).map(asPoly), bbox(U.outer)), ...near(L.amenities.map((a) => a.polygon), bbox(U.outer))])); if (!own || (own.holes || []).length || polyArea(own) < 0.97 * polyArea(U)) continue;
          const whole = simplify(own.outer, 0.05), land = { outer: whole, holes: [] }, all = polyArea(land), lines = [];
          for (const ring of [p.outer, q.outer].map((r) => simplify(r, 0.15))) ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]; if (dist(a, b) > 1.5) lines.push({ t: Math.atan2(b[1] - a[1], b[0] - a[0]), at: a }); });
          const seen = [], cuts = [];
          for (const { t, at } of lines) { const y = rotPt(at, -t)[1]; if (!seen.some((o) => Math.abs(Math.sin(o.t - t)) < 0.01 && Math.abs(rotPt(at, -o.t)[1] - o.y) < 0.1)) { seen.push({ t, y }); cuts.push({ t, y }); } }
          for (const { t } of seen.filter((o, i) => seen.findIndex((e) => Math.abs(Math.sin(e.t - o.t)) < 0.03) === i)) { const r = whole.map((v) => rotPt(v, -t)), b = bbox(r); let lo = b[1], hi = b[3]; for (let k = 0; k < 18; k++) { const m = (lo + hi) / 2; if (polysArea(inter([{ outer: r, holes: [] }], [rect(b[0] - 1, b[1] - 1, b[2] + 1, m)])) < all / 2) lo = m; else hi = m; } cuts.push({ t, y: (lo + hi) / 2 }); }
          for (const { t, y } of cuts) {
            const r = [{ outer: whole.map((v) => rotPt(v, -t)), holes: [] }], b = bbox(r[0].outer); if (y < b[1] + 2 || y > b[3] - 2) continue;
            const two = [rect(b[0] - 1, b[1] - 1, b[2] + 1, y), rect(b[0] - 1, y, b[2] + 1, b[3] + 1)].map((h) => inter(r, [h]).filter((e) => polyArea(e) > 0.3)); if (two.some((e) => e.length !== 1)) continue;
            const rings = two.map((e) => clean(simplify(e[0].outer.map((v) => rotPt(v, t)), 0.05))), f = rings.map(flaw), gain = fp + fq - f[0] - f[1]; if (gain <= Math.max(0.6, best?.gain || 0)) continue;
            const [a, c] = interArea([{ outer: rings[0], holes: [] }], [asPoly(p)]) + interArea([{ outer: rings[1], holes: [] }], [asPoly(q)]) >= interArea([{ outer: rings[1], holes: [] }], [asPoly(p)]) + interArea([{ outer: rings[0], holes: [] }], [asPoly(q)]) ? rings : [rings[1], rings[0]];
            const parts = [[p, a], [q, c]].map(([o, outer]) => { const A = polyArea({ outer }); return A < Math.max(lim.minA, 0.88 * Math.min(old(o), polyArea(asPoly(o)))) || A > most ? null : { outer, fe: frontOf(outer, o.frontEdge, rds) }; });
            if (parts.every((e) => e?.fe)) offer({ gain, act: () => { put(p, parts[0]); put(q, parts[1]); L.greens = L.greens.filter((g) => !use.includes(g)); } });
          }
        }
      }
      // a wedge or a ribbon no line can mend is given up: cut once along a line that is already there, one part goes to one neighbour, the rest to another (or is planted). One plot less, but the plots beside it are whole
      if (fp > 1.5) {
        const nb = L.plots.filter((q) => q !== p && !away(box, bbox(q.outer), 0.5) && interArea(offset([asPoly(p)], 0.3), [asPoly(q)]) / 0.3 > 1.5), lines = [];
        for (const r of [p, ...nb].map((o) => simplify(o.outer, 0.15))) r.forEach((a, i) => { const b = r[(i + 1) % r.length], t = Math.atan2(b[1] - a[1], b[0] - a[0]), y = rotPt(a, -t)[1]; if (dist(a, b) > 1.5 && !lines.some((o) => Math.abs(Math.sin(o.t - t)) < 0.01 && Math.abs(rotPt(a, -o.t)[1] - o.y) < 0.1)) lines.push({ t, y }); });
        const splits = [[asPoly(p)]];
        for (const { t, y } of lines) { const r = [{ outer: p.outer.map((v) => rotPt(v, -t)), holes: [] }], b = bbox(r[0].outer); if (y < b[1] + 0.3 || y > b[3] - 0.3) continue; const two = [rect(b[0] - 1, b[1] - 1, b[2] + 1, y), rect(b[0] - 1, y, b[2] + 1, b[3] + 1)].map((h) => inter(r, [h]).filter((e) => polyArea(e) > 0.3)); if (two.every((e) => e.length === 1)) splits.push(two.map((e) => ({ outer: e[0].outer.map((v) => rotPt(v, t)), holes: [] }))); }
        const loss = wedge(p.outer) ? 0.6 : 1.5;
        for (const parts of splits) {
          // what each neighbour becomes with a part: null when it does not take it well
          const take = parts.map((part) => nb.map((q) => { const U = merged(asPoly(q), part); if (!U) return null; const own = biggest(diff([U], [...rds, ...near(L.plots.filter((o) => o !== p && o !== q).map(asPoly), bbox(U.outer)), ...near(L.amenities.map((a) => a.polygon), bbox(U.outer))])); if (!own || (own.holes || []).length || polyArea(own) < 0.97 * polyArea(U) || polyArea(own) > 2.1 * Math.max(old(q), 0.9 * usual)) return null;
            const outer = clean(simplify(own.outer, 0.05)), fe = frontOf(outer, q.frontEdge, rds); return fe ? { q, outer, fe, gain: flaw(q.outer) - flaw(outer) } : null; }).filter(Boolean));
          if (parts.length > 1) take.forEach((t, i) => { const A = polyArea(parts[i]); if (A < 0.2 * polyArea(asPoly(p))) t.push({ plant: parts[i], gain: -A / 10 }); });
          const pairs = parts.length === 1 ? take[0].map((x) => [x]) : take[0].flatMap((x) => take[1].filter((z) => z.q !== x.q && !(x.plant && z.plant)).map((z) => [x, z]));
          for (const set of pairs) offer({ gain: fp + set.reduce((t, x) => t + x.gain, 0) - loss, act: () => { for (const x of set) { if (x.plant) L.greens.push({ id: 'G-S' + (++planted), kind: 'buffer', accessible: false, area: R(polyArea(x.plant), 1), polygon: x.plant, note: 'Planted edge' }); else put(x.q, x); } L.plots = L.plots.filter((o) => o !== p); } });
        }
      }
      // no neighbour can use it: the tongue is planted, while the plot keeps its full size
      const ring = simplify(p.outer, 0.15), A = polyArea(asPoly(p));
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length], t = Math.atan2(b[1] - a[1], b[0] - a[0]), y = rotPt(a, -t)[1], r = [{ outer: p.outer.map((v) => rotPt(v, -t)), holes: [] }], bb = bbox(r[0].outer); if (dist(a, b) < 1) return;
        for (const h of [rect(bb[0] - 1, bb[1] - 1, bb[2] + 1, y), rect(bb[0] - 1, y, bb[2] + 1, bb[3] + 1)]) {
          const keep = biggest(inter(r, [h])); if (!keep || polyArea(keep) < Math.max(lim.minA, 0.92 * Math.min(old(p), A)) || A - polyArea(keep) < 0.5) continue;
          const outer = clean(simplify(keep.outer.map((v) => rotPt(v, t)), 0.05)), fe = frontOf(outer, p.frontEdge, rds); if (!fe) continue;
          offer({ gain: fp - flaw(outer) - (A - polyArea(keep)) / 10, act: () => { const off = diff([asPoly(p)], [{ outer, holes: [] }]).filter((e) => polyArea(e) > 1); put(p, { outer, fe }); for (const e of off) L.greens.push({ id: 'G-S' + (++planted), kind: 'buffer', accessible: false, area: R(polyArea(e), 1), polygon: e, note: 'Planted edge' }); } });
        }
      });
      if (best) { best.act(); moved = true; }
    }
  }
}

/** bare land left by a plot that was given up goes to its neighbours, a garden or planting, as in the main pass */
export function settleLand(L, lim, noPlots = []) { if (!L.params?.rounds) extendBacks(L, noPlots); shareGaps(L, lim); useLeftovers(L, lim, noPlots); }

/** Last look at every outline with many corners (curved streets leave them): hooks and hair-thin tongues become a planted edge, and needless corners go. */
export function cleanOutlines(L, lim) {
  const roads = L.roads.map((r) => r.polygon); let k = 0;
  // one piece of land, one owner: a hair of overlap left by the joins goes to the plot that comes first, and nothing built stands on a road
  const boxes = L.plots.map((p) => bbox(p.outer));
  L.plots.forEach((p, i) => {
    const b = boxes[i], over = []; for (let j = 0; j < i; j++) { const c = boxes[j]; if (!(c[0] > b[2] || b[0] > c[2] || c[1] > b[3] || b[1] > c[3])) over.push(asPoly(L.plots[j])); }
    if (!over.length || interArea([asPoly(p)], over) < 0.15) return;
    const cut = biggest(diff([asPoly(p)], over)); if (!cut || (cut.holes || []).length || polyArea(cut) < lim.minA) return;
    p.outer = clean(simplify(cut.outer, 0.03)); p.area = R(polyArea(asPoly(p)), 1);
  });
  for (const a of L.amenities) if (interArea([a.polygon], roads) > 0.2) { const cut = biggest(diff([a.polygon], roads)); if (cut && polyArea(cut) > 0.9 * polyArea(a.polygon)) { a.polygon = cut; a.area = R(polyArea(cut), 1); } }
  for (const p of L.plots) {
    if (interArea([asPoly(p)], roads) > 0.1) { const cut = biggest(diff([asPoly(p)], roads)); if (cut && !(cut.holes || []).length && polyArea(cut) >= lim.minA) { p.outer = clean(simplify(cut.outer, 0.01)); p.area = R(polyArea(asPoly(p)), 1); markEdge(p); } } // no plot keeps a strip of road
    { const b = bbox(p.outer), own = [...L.amenities, ...L.greens.filter((g) => g.kind === 'green')].map((o) => o.polygon).filter((q) => { const c = bbox(q.outer); return !(c[0] > b[2] || b[0] > c[2] || c[1] > b[3] || b[1] > c[3]); });
      if (own.length && interArea([asPoly(p)], own) > 0.15) { const cut = biggest(diff([asPoly(p)], own)); if (cut && !(cut.holes || []).length && polyArea(cut) >= lim.minA) { p.outer = clean(simplify(cut.outer, 0.01)); p.area = R(polyArea(asPoly(p)), 1); markEdge(p); } } } // nor a strip of a garden
    if (p.outer.length <= 9) continue;
    const poly = asPoly(p), body = biggest(inter(offset(offset([poly], -0.6), 0.6), [poly])); if (!body || (body.holes || []).length || polyArea(body) < lim.minA) continue;
    let ring = simplify(body.outer, 0.04);
    for (const tol of [0.08, 0.12, 0.2, 0.3]) { const r = simplify(body.outer, tol), t = { outer: r, holes: [] }; if (ring.length <= 8) break; if (r.length >= 4 && interArea([t], roads) < 0.3 && polysArea(diff([t], [poly])) < 0.3) ring = r; }
    if (interArea([{ outer: ring, holes: [] }], roads) > 0.3 && p.outer.length <= 16) continue; // it follows a round road closely: its corners stay
    if (interArea(offset([{ outer: ring, holes: [] }], 0.6), roads) < 1) continue;
    for (const q of diff([poly], offset([{ outer: ring, holes: [] }], 0.02))) if (polyArea(q) > 1) L.greens.push({ id: 'G-E' + (++k), kind: 'buffer', accessible: false, area: R(polyArea(q), 1), polygon: q, note: 'Planted edge' });
    p.outer = clean(ring); p.area = R(polyArea(asPoly(p)), 1);
  }
}

/** No plot stays far bigger than the size it was drawn for (1.5 times): it is divided into plots of a chosen size that fit it, or its spare width is shared with the plots beside it in the same row. Only four-cornered plots with a clear front are touched. Returns how many were cured. */
export function evenOut(L, types, lim, target = 0) {
  const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), same = (a, b) => far(a, b) < 0.2, mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const big = (p) => p.planned && p.area > 1.5 * p.planned && !(p.flags || []).includes('edge') && !p.grown;
  /** corners as front left, front right, back right, back left */
  const quad = (p) => { const o = p.outer, f = p.frontEdge; if (o.length !== 4 || !f) return null; const m = mix(f[0], f[1], 0.5), i = [0, 1, 2, 3].sort((x, y) => far(mix(o[x], o[(x + 1) % 4], 0.5), m) - far(mix(o[y], o[(y + 1) % 4], 0.5), m))[0]; return [0, 1, 2, 3].map((k) => o[(i + k) % 4]); };
  const parts = (q, n) => Array.from({ length: n }, (_, k) => [mix(q[0], q[1], k / n), mix(q[0], q[1], (k + 1) / n), mix(q[3], q[2], (k + 1) / n), mix(q[3], q[2], k / n)].map((v) => v.map((x) => +x.toFixed(2))));
  const areaOf = (o) => Math.abs(ringArea(o)), put = (p, o, t) => Object.assign(p, { outer: o, area: +areaOf(o).toFixed(1), frontEdge: [o[0], o[1]], w: +far(o[0], o[1]).toFixed(2), ...(t ? { typeId: t.id, label: t.label, planned: +(t.w * t.d).toFixed(1) } : {}) });
  let cured = 0;
  for (const p of L.plots.filter(big)) {
    const q = quad(p); if (!q) continue; const W = Math.min(far(q[0], q[1]), far(q[3], q[2])), D = Math.min(far(q[1], q[2]), far(q[0], q[3]));
    // 1. several plots of a chosen size in its place
    let best = null;
    for (const t of types) for (let n = 1; n <= 4; n++) { const each = p.area / n, k = each / (t.w * t.d); if (W / n < Math.max(t.w * 0.995, lim.minW) || D < t.d * 0.985 || k > 1.5 || k < 1 || (n > 1 && target && L.plots.length + n - 1 > target)) continue; if (!best || k < best.k) best = { t, n, k }; }
    if (best) { const os = parts(q, best.n); put(p, os[0], best.t); for (const o of os.slice(1)) L.plots.push(put({ ...p, flags: [...(p.flags || [])], corner: false }, o, best.t)); cured++; continue; }
    // 2. its spare width goes to its neighbours in the row
    let set = [{ p, q }], ring = q;
    while (set.length < 5) {
      const next = L.plots.map((o) => (o.typeId === p.typeId && !o.grown && !set.some((s) => s.p === o) ? { p: o, q: quad(o) } : null)).find((o) => o?.q && ((same(o.q[0], ring[1]) && same(o.q[3], ring[2])) || (same(o.q[1], ring[0]) && same(o.q[2], ring[3])))); if (!next) break;
      const right = same(next.q[0], ring[1]); set = right ? [...set, next] : [next, ...set]; ring = right ? [ring[0], next.q[1], next.q[2], ring[3]] : [next.q[0], ring[1], ring[2], next.q[3]];
      const total = set.reduce((s, x) => s + areaOf(x.q), 0); if (Math.abs(areaOf(ring) - total) > 0.01 * total) break;   // the row turns here
      const os = parts(ring, set.length); if (os.every((o) => areaOf(o) <= 1.48 * p.planned && areaOf(o) >= p.planned)) { set.forEach((x, i) => put(x.p, os[i])); cured++; break; }
    }
  }
  if (cured) L.plots.forEach((p, i) => { p.id = 'P-' + String(i + 1).padStart(3, '0'); });
  return cured;
}
