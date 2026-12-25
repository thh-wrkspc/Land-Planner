// The last pass over a finished layout: land that is still unused becomes saleable again.
// Earlier passes remove whole plots (the gate zones) or leave the ends of rows and the wedges against a slanted boundary. Nothing here
// knows any particular site: it takes what is not road, plot, amenity or kept-clear land and, in this order,
//   (1) cuts new plots along the roads that land fronts, in the chosen plot sizes,
//   (2) gives what remains to a plot beside it, while the plot stays one tidy shape,
//   (3) gives it to a garden or gate court beside it,
//   (4) records the rest as left-over land, so the land budget still adds up to the site.
import { rect, inPolys, inter, interArea, diff, union, offset, strip, polyArea, polysArea, bbox, rotPt, ensureCCW, ringArea, ringCentroid, compass, dist } from './geometry.js';
import { plotEnvelope, roadIndex } from './buildable.js';

const R = (v, n = 2) => +v.toFixed(n);
const U = (polys) => (polys.length ? union(polys) : []);
const asPoly = (p) => ({ outer: p.outer, holes: [] });
const tidy = (ring) => ring.map((q) => [R(q[0]), R(q[1])]);
const isUtility = (k) => k === 'utility' || k === 'substation';

/** drops corners that lie within `tol` metres of the line between their neighbours */
function simplify(ring, tol = 0.08) {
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
/** the union of a shape and some pieces, only when it stays one tidy polygon */
function joined(base, pieces, maxCorners) {
  const u = union([base], offset(pieces, 0.03));
  if (u.length !== 1 || (u[0].holes || []).length) return null;
  const ring = simplify(u[0].outer);
  if (ring.length > maxCorners || reflexCount(ring) > Math.max(1, reflexCount(base.outer))) return null;
  const poly = { outer: ring, holes: [] }, A = polyArea(poly);
  if (A - polysArea(offset(offset([poly], -0.7), 0.7)) > Math.max(2, 0.05 * A)) return null; // a thin neck or tail
  return poly;
}
/** road edges of a piece of land: its sides that have carriageway just outside them */
function roadEdges(piece, roads, minLength) {
  const ring = ensureCCW(piece.outer), edges = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], l = dist(a, b); if (l < minLength) continue;
    const out = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l];
    if ([0.25, 0.5, 0.75].filter((f) => inPolys([a[0] + (b[0] - a[0]) * f + out[0] * 0.8, a[1] + (b[1] - a[1]) * f + out[1] * 0.8], roads)).length >= 2) edges.push({ a, b, l });
  }
  return edges.sort((p, q) => q.l - p.l);
}

/** New plots along one road edge of a piece: the frame is turned so that the edge is level and the land lies above it. */
function plotsAlong(piece, edge, types, lim, roads) {
  const angle = -Math.atan2(edge.b[1] - edge.a[1], edge.b[0] - edge.a[0]), turn = (p) => rotPt(p, angle), back = (p) => rotPt(p, -angle);
  const land = { outer: piece.outer.map(turn), holes: (piece.holes || []).map((h) => h.map(turn)) };
  const a = turn(edge.a), b = turn(edge.b), y = (a[1] + b[1]) / 2, x0 = Math.min(a[0], b[0]);
  let best = null;
  for (const t of types) {
    const most = Math.floor((edge.l + 0.3 * t.w) / t.w);
    for (let n = most; n >= 1; n--) {
      const width = edge.l / n; if (width > 1.9 * t.w) break;
      const made = [];
      for (let i = 0; i < n; i++) {
        const x = x0 + i * width, cut = inter([land], [rect(x, y - 0.3, x + width, y + t.d * 1.2)]).sort((p, q) => polyArea(q) - polyArea(p))[0];
        if (!cut || (cut.holes || []).length) continue;
        const ring = simplify(cut.outer), bb = bbox(ring), A = polyArea({ outer: ring });
        const smallest = Math.max(lim.minA, 0.7 * Math.min(...types.map((q) => q.w * q.d)));
        if (A < smallest || A > 1.5 * t.w * t.d || ring.length > 8) continue;
        if (bb[2] - bb[0] < Math.max(lim.minW, 0.75 * Math.min(width, t.w)) || bb[3] - bb[1] < Math.max(lim.minW + 0.5, 6) || A < 0.65 * (bb[2] - bb[0]) * (bb[3] - bb[1])) continue;
        if (polyArea({ outer: ring }) - polysArea(offset(offset([{ outer: ring, holes: [] }], -1.2), 1.2)) > 0.12 * A) continue; // compact shape only
        const front = [back([x, y]), back([x + width, y])], outside = back([x + width / 2, y - 0.8]), mid = back([x + width / 2, y]);
        if (!inPolys(outside, roads)) continue;
        made.push({ ring: ring.map(back), type: t, w: width, d: A / width, front, out: [outside[0] - mid[0], outside[1] - mid[1]] });
      }
      const got = made.reduce((s, p) => s + polyArea({ outer: p.ring }), 0);
      if (made.length && (!best || got > best.got + 1 || (got > best.got - 1 && made.length > best.made.length))) best = { got, made };
    }
  }
  return best ? best.made : [];
}

/**
 * @param {object} L finished layout (before the final plot measures)
 * @param {{types:object[], lim:{minA:number,minW:number}, zones:object[], profile:string, maxPlots?:number}} opts
 *   zones = land that must stay free of plots (the gate zones)
 * @returns {{added:number, grown:number, area:number}}
 */
export function reclaimLand(L, { types, lim, zones = [], profile = 'SAFE', maxPlots = Infinity }) {
  if (!types?.length) return { added: 0, grown: 0, area: 0 };
  const site = [{ outer: L.site.outer, holes: L.site.holes || [] }];
  const roads = U(L.roads.map((r) => r.polygon));
  const clearance = utilityClearance(L, profile);
  const keepClear = U([...zones, ...clearance]);
  const used = () => U([...roads, ...L.plots.map(asPoly), ...L.amenities.map((a) => a.polygon)]);
  const free = () => { const f = diff(site, used()); return (keepClear.length ? diff(f, keepClear) : f).filter((q) => polyArea(q) > 1.5); };
  const planned = (p) => p.planned || polyArea(asPoly(p));
  const nearest = (q, reach = 0.4) => {
    const near = offset([q], reach), bb = bbox(q.outer);
    return L.plots.filter((p) => { const b = bbox(p.outer); return !(b[0] > bb[2] + 1 || b[2] < bb[0] - 1 || b[1] > bb[3] + 1 || b[3] < bb[1] - 1); })
      .map((p) => ({ p, c: interArea(near, [asPoly(p)]) })).filter((x) => x.c > 0.3).sort((x, y) => y.c - x.c).map((x) => x.p);
  };
  let added = 0, grown = 0; const before = polysArea(free());
  // setbacks depend on the shape and size of a plot (MP Rules 46, 56): a change that shrinks what can be built on it is not a gain
  const index = roadIndex(L.roads), buildable = (p) => plotEnvelope(p, index).area;

  // (1) new plots on the roads this land fronts. Thin tails are cut off first (an opening by 2 m), so a wide part is not lost because a sliver hangs on it.
  for (const piece of free()) {
    if (polyArea(piece) < lim.minA) continue;
    for (const lump of inter(offset(offset([piece], -2), 2), [piece]).filter((q) => polyArea(q) >= lim.minA)) {
      let land = [lump];
      for (const edge of roadEdges(lump, roads, lim.minW).slice(0, 4)) {
        if (!land.length) break;
        for (const np of plotsAlong(lump, edge, types, lim, roads)) {
          if (L.plots.length >= maxPlots) break;
          const ring = np.ring, poly = { outer: ring, holes: [] };
          if (polyArea(poly) - interArea([poly], land) > 0.05) continue; // an earlier edge took part of it
          const beside = nearest(poly, 0.6)[0];
          const sides = [-1, 1].map((s) => { const [p, q] = np.front, l = dist(p, q) || 1, ux = (q[0] - p[0]) / l, uy = (q[1] - p[1]) / l, c = ringCentroid(ring), reach = np.w / 2 + 0.9; return [c[0] + s * ux * reach, c[1] + s * uy * reach]; });
          const fresh = {
            id: '', typeId: np.type.id, label: np.type.label, planned: R(np.type.w * np.type.d, 1), w: R(np.w), d: R(np.d), area: R(polyArea(poly), 1), outer: tidy(ring),
            frontEdge: np.front.map((q) => q.map((v) => R(v))), facing: compass(np.out), corner: sides.some((q) => inPolys(q, roads)), block: beside?.block ?? 'B1', onPark: false, flags: ['edge', 'infill'],
          };
          if (!(buildable(fresh) > 0)) continue;
          L.plots.push(fresh); added++; land = diff(land, [poly]);
        }
      }
    }
  }

  // (2) what no new plot could use joins a plot beside it: first the whole piece, then the band of the plot's own width or depth
  for (let pass = 0; pass < 2; pass++) {
    for (const q of free().sort((a, b) => polyArea(b) - polyArea(a))) {
      let left = [q];
      for (const p of nearest(q)) {
        if (!left.length) break;
        const angle = p.frontEdge?.length >= 2 ? Math.atan2(p.frontEdge[1][1] - p.frontEdge[0][1], p.frontEdge[1][0] - p.frontEdge[0][0]) : 0;
        const bb = bbox(p.outer.map((v) => rotPt(v, -angle)));
        const bands = [rect(bb[0] - 60, bb[1], bb[2] + 60, bb[3]), rect(bb[0], bb[1] - 60, bb[2], bb[3] + 60)].map((r) => ({ outer: r.outer.map((v) => rotPt(v, angle)), holes: [] }));
        const offers = [left, ...bands.map((band) => inter(left, [band]))]
          .map((set) => set.filter((e) => polyArea(e) > 0.5 && interArea(offset([e], 0.4), [asPoly(p)]) > 0.2))
          .filter((set) => set.length).sort((x, y) => polysArea(y) - polysArea(x));
        for (const offer of offers) {
          const poly = joined(asPoly(p), offer, 10);
          if (!poly || polyArea(poly) > 2 * planned(p)) continue; // the same ceiling the row engine uses for slivers
          // the growth must not reach into another plot, a road or an amenity
          const others = [...L.plots.filter((x) => x !== p).map(asPoly), ...L.amenities.map((a) => a.polygon), ...roads];
          const clean = inter(diff([poly], others), site).sort((x, y) => polyArea(y) - polyArea(x))[0];
          if (!clean || polyArea(clean) < polyArea(asPoly(p)) + 0.5 || polyArea(poly) - polyArea(clean) > 2) continue;
          const outer = tidy(simplify(clean.outer, 0.012)); // only truly straight corners go: a looser clean-up would put the plot back over its neighbour
          if (buildable({ ...p, outer }) < Math.max(0.1, buildable(p) - 0.5)) continue;
          p.outer = outer; p.area = R(polyArea(asPoly(p)), 1);
          if (!(p.flags || []).includes('edge')) (p.flags = p.flags || []).push('edge');
          left = diff(left, offer); grown++; break;
        }
      }
    }
  }

  // (3) a garden or gate court beside it takes what is left
  const spare = diff(diff(site, used()), clearance).filter((q) => polyArea(q) > 1.5); // the gate courts stand in the gate zones: zone land is theirs
  for (const q of spare) {
    const near = offset([q], 0.4), inZone = zones.length && interArea([q], zones) > 0.3 * polyArea(q);
    const host = L.amenities.filter((a) => a.kind === 'plaza' || (a.kind === 'park' && !inZone)).map((a) => ({ a, c: interArea(near, [a.polygon]) / 0.4 })).filter((x) => x.c >= 4).sort((x, y) => y.c - x.c)[0]?.a;
    if (!host || polyArea(q) > 0.5 * polyArea(host.polygon)) continue;
    const grownPoly = joined(host.polygon, [q], 16); if (!grownPoly) continue;
    const others = [...L.plots.map(asPoly), ...L.amenities.filter((a) => a !== host).map((a) => a.polygon), ...roads];
    const poly = inter(diff([grownPoly], others), site).sort((x, y) => polyArea(y) - polyArea(x))[0];
    if (!poly || (poly.holes || []).length) continue;
    host.polygon = { outer: tidy(poly.outer), holes: [] }; host.area = R(polyArea(host.polygon), 1);
  }

  // (4) the green records are cut back to the land nobody owns, and land without a record gets one
  const taken = used();
  const kept = [];
  for (const g of L.greens) {
    for (const [i, part] of diff([g.polygon], taken).filter((q) => polyArea(q) > 1).entries()) kept.push({ ...g, id: i ? `${g.id}-${i + 1}` : g.id, polygon: part, area: R(polyArea(part), 1) });
  }
  const recorded = U(kept.map((g) => g.polygon));
  diff(diff(site, taken), recorded).filter((q) => polyArea(q) > 3).forEach((q, i) => kept.push({ id: 'G-R' + (i + 1), kind: 'leftover', accessible: interArea(offset([q], 0.8), roads) > 0.5, area: R(polyArea(q), 1), polygon: q, note: 'Unallocated land: too small or too narrow to be a plot' }));
  L.greens = kept;
  L.plots.forEach((p, i) => { p.id = 'P-' + String(i + 1).padStart(3, '0'); });
  return { added, grown, area: Math.round(before - polysArea(free())) };
}

/** The clearance round utilities, where the state's rules ask for one: no plot may grow into it. */
export const utilityClearance = (L, profile) => (profile === 'MH' || profile === 'TN' ? [] : offset(L.amenities.filter((a) => isUtility(a.kind)).map((a) => a.polygon), 3.5));

/** The land at the gates that stays free of plots, from the same zone sizes the entrance courts use. */
export function gateKeepClear(L, zoneSpec) {
  const site = [{ outer: L.site.outer, holes: L.site.holes || [] }], area = L.site.area || polyArea(site[0]), out = [];
  for (const g of L.site.gates || []) {
    const { depth, extra } = zoneSpec(!!g.primary, area);
    let [nx, ny] = g.normal; const [x, y] = g.xy;
    if (!inPolys([x + nx * 5, y + ny * 5], site) && inPolys([x - nx * 5, y - ny * 5], site)) { nx = -nx; ny = -ny; }
    out.push(...inter(strip([[x - nx * 2, y - ny * 2], [x + nx * depth, y + ny * depth]], (g.width || 9) + 2 * extra), site));
  }
  return out;
}
