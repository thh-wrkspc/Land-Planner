// The last look at the green: a piece of planted land is either part of a garden, part of what stands beside it, or a garden of its own when it is big
// enough. Loose green scraps with no name are not left in the plan. Gardens and play areas that touch are one garden with the play area inside it.
import { inter, interArea, diff, union, offset, polyArea, polysArea, bbox, ringCentroid, rect, rotPt, dist } from './geometry.js';
import { shapeFlaw, hullArea } from './tidy.js';
import { facingOf } from './rows.js';

const R = (v, n = 2) => +v.toFixed(n), OWN = 300; // m2: from this size a piece of green is a garden of its own
const asPoly = (p) => ({ outer: p.outer, holes: [] });
const round = (q) => ({ outer: q.outer.map((v) => [R(v[0]), R(v[1])]), holes: (q.holes || []).map((h) => h.map((v) => [R(v[0]), R(v[1])])) });
const near = (a, b) => { const p = bbox(a.outer), q = bbox(b.outer); return !(p[0] > q[2] + 1 || q[0] > p[2] + 1 || p[1] > q[3] + 1 || q[1] > p[3] + 1); };
/** metres of common boundary, roughly */
const shared = (a, b) => (near(a, b) ? interArea(offset([a], 0.4), [b]) / 0.4 : 0);
/** two pieces as one solid outline, or null */
function joined(a, b) { const u = offset(union(offset([a, b], 0.06)), -0.06).filter((q) => polyArea(q) > 0.5); return u.length === 1 && !(u[0].holes || []).some((h) => Math.abs(polyArea({ outer: h, holes: [] })) > 0.5) ? { outer: u[0].outer, holes: [] } : null; }
const set = (a, poly) => { a.polygon = round(poly); a.area = R(polyArea(a.polygon), 1); if (a.anchor) a.anchor = ringCentroid(a.polygon.outer).map((v) => R(v)); };

function simple(ring, tol) { const r = ring.slice(); for (let i = 0; r.length > 3 && i < r.length;) { const a = r[(i + r.length - 1) % r.length], b = r[i], d = r[(i + 1) % r.length], l = dist(a, d) || 1e-9; if (Math.abs((d[0] - a[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (d[1] - a[1])) / l < tol) { r.splice(i, 1); i = Math.max(0, i - 1); } else i++; } return r; }
/** a strip one metre to each side of an edge */
function strip2([a, b]) { const l = dist(a, b) || 1, n = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; const o = [[a[0] - n[0], a[1] - n[1]], [b[0] - n[0], b[1] - n[1]], [b[0] + n[0], b[1] + n[1]], [a[0] + n[0], a[1] + n[1]]]; return [{ outer: o, holes: [] }]; }

/** the part of the plane to the left of the line through p with direction an, as a big box */
const leftOf = (p, an) => { const u = [Math.cos(an), Math.sin(an)], v = [-u[1], u[0]], K = 400; const c = [[-K, 0], [K, 0], [K, K], [-K, K]].map(([a, b]) => [p[0] + u[0] * a + v[0] * b, p[1] + u[1] * a + v[1] * b]); return { outer: c, holes: [] }; };
/** the side of an outline that lies along a road, longest first */
function roadSide(o, roads, min) { return o.map((p, i) => [p, o[(i + 1) % o.length]]).filter(([p, e]) => dist(p, e) >= min).map((e) => ({ e, m: interArea(strip2(e), roads) / dist(...e) })).filter((x) => x.m > 0.8).sort((x, y) => dist(...y.e) - dist(...x.e))[0]?.e; }
function redivide(L, q, lim, types, roads) {
  const frontAngle = (p) => { const fe = p.frontEdge; return fe?.length >= 2 ? Math.atan2(fe[1][1] - fe[0][1], fe[1][0] - fe[0][0]) : null; }, turn = (a, b) => Math.abs(Math.sin(a - b));
  const mid = ringCentroid(q.outer); let best = null;
  for (const { p } of L.plots.map((p) => ({ p, m: shared(q, asPoly(p)) })).filter((x) => x.m >= 4 && frontAngle(x.p) !== null).sort((x, y) => y.m - x.m).slice(0, 4)) {
    const an = frontAngle(p), chain = [p], away = (z) => { const c = ringCentroid(z.outer); return (c[0] - mid[0]) * Math.cos(an) + (c[1] - mid[1]) * Math.sin(an); }, sign = Math.sign(away(p)) || 1; let whole = joined(asPoly(p), q); if (!whole || Math.abs(away(p)) < 1.5) continue;
    for (let k = 1; k <= 7 && whole; k++) {
      const u0 = [Math.cos(an) * sign, Math.sin(an) * sign], total = polyArea(whole), ref = chain.map((z) => z.planned || z.area).sort((x, y) => x - y)[chain.length >> 1], far = chain[chain.length - 1];
      // side lines turn evenly from the far side of the row to the outer side of the piece
      const sideOf = (ring, dir) => { const e = ring.map((a, i) => [a, ring[(i + 1) % ring.length]]).filter(([a, b]) => dist(a, b) > 4 && turn(Math.atan2(b[1] - a[1], b[0] - a[0]), an) > 0.6).map(([a, b]) => ({ g: Math.atan2(b[1] - a[1], b[0] - a[0]), x: ((a[0] + b[0]) / 2) * u0[0] + ((a[1] + b[1]) / 2) * u0[1] })).sort((x, y) => dir * (y.x - x.x))[0]; return e ? e.g : an + Math.PI / 2; };
      const square = an + Math.PI / 2, near0 = (g) => { let d = (g - square) % Math.PI; if (d > Math.PI / 2) d -= Math.PI; if (d < -Math.PI / 2) d += Math.PI; return d; }, a1 = near0(sideOf(far.outer, 1)), a0 = near0(sideOf(q.outer, -1));
      if (k >= 1) for (const n of [k + 1, k]) { if (total / n < Math.max(lim.minA, 0.86 * ref) || total / n > 1.42 * ref) continue;
        for (const tilt of [1, 0.5, 0]) { const cells = []; let restPoly = whole, ok = true;
          for (let i = 1; i < n && ok; i++) { const g = square + a0 * tilt + (a1 - a0 * tilt) * i / n, v = [Math.sin(g), -Math.cos(g)], s = v[0] * u0[0] + v[1] * u0[1] > 0 ? 1 : -1; // cut across the row, walking from the piece to the far end
            const xs = restPoly.outer.map((z) => (z[0] * v[0] + z[1] * v[1]) * s); let lo = Math.min(...xs), hi = Math.max(...xs), got = null; for (let it = 0; it < 22; it++) { const m = (lo + hi) / 2, half = leftOf([v[0] * s * m, v[1] * s * m], g + (s > 0 ? 0 : Math.PI)), cut = inter([restPoly], [half]); if (polysArea(cut) < total / n) lo = m; else hi = m; got = { cut, half }; }
            const rest2 = diff([restPoly], [got.half]); if (got.cut.length !== 1 || rest2.length !== 1) { ok = false; break; } cells.push(got.cut[0]); restPoly = rest2[0]; }
          if (!ok) continue; cells.push(restPoly); const fronts = cells.map((e) => roadSide(e.outer, roads, lim.minW + 0.02)); if (fronts.some((f) => !f) || cells.some((e) => (e.holes || []).length || polyArea(e) < lim.minA)) continue;
          const flaw = cells.reduce((t, e) => t + Math.max(0, shapeFlaw(e.outer) - 0.2), 0), was = chain.reduce((t, z) => t + Math.max(0, shapeFlaw(z.outer) - 0.2), 0); if (flaw > was + 0.4) continue;
          const v = (n - k) * 3 - flaw * 2 - k * 0.3 - tilt * 0.01; if (!best || v > best.v) best = { v, chain: chain.slice(), cells, fronts }; } }
      const fa = frontAngle(far), next = L.plots.filter((z) => !chain.includes(z) && frontAngle(z) !== null && turn(frontAngle(z), fa) < 0.35 && near(asPoly(z), asPoly(far))).map((z) => ({ z, m: shared(asPoly(z), asPoly(far)), x: (away(z) - away(far)) * sign })).filter((x) => x.m > 6 && x.x > 2).sort((x, y) => y.x - x.x)[0]?.z;
      if (!next) break; chain.push(next); whole = joined(whole, asPoly(next));
    }
  }
  if (!best) return false;
  const { chain, cells, fronts } = best, size = (A) => types.length ? types.filter((t) => t.w * t.d >= A / 1.45).sort((x, y) => Math.abs(x.w * x.d - A) - Math.abs(y.w * y.d - A))[0] : null;
  cells.forEach((e, i) => { const p = chain[i] || { ...chain[0], id: freeId(L) }; if (!chain[i]) L.plots.push(p); const ring = round({ outer: simple(e.outer, 0.04) }).outer, A = polyArea({ outer: ring, holes: [] }); p.outer = ring; p.area = R(A, 1); const w = dist(...fronts[i]); p.w = R(w); p.d = R(A / w); p.frontEdge = fronts[i].map((z) => z.map((x) => R(x))); p.flags = [...new Set([...(p.flags || []), 'edge'])]; const t = size(A); if (t && (A > 1.4 * p.planned || A < 0.9 * p.planned)) { p.typeId = t.id; p.label = t.label; p.planned = R(t.w * t.d, 1); } });
  return true;
}

// the new garden is one plain piece, not a strip with bites taken out (`whole`)
function openUp(L, q, roads) {
  let best = null; const cand = L.plots.map((p) => ({ p, m: shared(q, asPoly(p)) })).filter((x) => x.m >= 3).sort((x, y) => y.m - x.m).slice(0, 8).map((x) => x.p);
  let whole = 0.8; const look = (set) => { let g = { outer: q.outer, holes: [] }; for (const p of set) { g = joined(g, asPoly(p)); if (!g) return; } const A = polyArea(g), on = polysArea(inter(offset([g], 0.4), roads)) / 0.4; if (A < OWN * 0.8 || on < 6) return; const body = polysArea(offset(offset([g], -3), 3)) / A; if (body < 0.66 || A < whole * hullArea(g.outer)) return; const v = body * 3 - set.length * 4 + Math.min(on, 25) / 25; if (!best || v > best.v) best = { v, g, set }; };
  for (const p of cand) look([p]); if (!best) for (const p of cand) for (const z of L.plots) if (z !== p && near(asPoly(z), asPoly(p)) && shared(asPoly(z), asPoly(p)) > 6) look([p, z]);
  if (!best) for (const p of cand.slice(0, 5)) for (const z of cand.slice(0, 6)) for (const y of L.plots) if (z !== p && y !== p && y !== z && L.plots.indexOf(z) > L.plots.indexOf(p) && near(asPoly(y), asPoly(z)) && shared(asPoly(y), asPoly(z)) > 6) look([p, z, y]);
  if (!best && polyArea(q) >= 180) { whole = 0; for (const p of cand) look([p]); } // a long strip behind a row: a garden with its own way in
  if (!best) return false; L.plots = L.plots.filter((p) => !best.set.includes(p));
  L.amenities.push({ id: 'park-n' + L.amenities.length, kind: 'park', name: 'Garden', area: R(polyArea(best.g), 1), polygon: round(best.g), anchor: ringCentroid(best.g.outer).map((v) => R(v)) }); return true;
}

/** the next plot number nobody has: plots dropped earlier leave gaps, so counting them would hand out a number twice */
const freeId = (L) => 'P-' + String(Math.max(0, ...L.plots.map((p) => +String(p.id).replace(/\D/g, '') || 0)) + 1).padStart(3, '0');

/** plots far over their size: one, or two side by side, that hold a plot more are divided again across the row */
function splitWide(L, lim, types, roads) {
  if (!types.length) return; const smallest = Math.min(...types.map((t) => t.w * t.d)), angle = (p) => { const f = p.frontEdge; return f?.length >= 2 ? Math.atan2(f[1][1] - f[0][1], f[1][0] - f[0][0]) : null; }, made = new Set();
  const cutUp = (whole, an, n) => { const total = polyArea(whole), cells = []; let rest = whole; const u = [Math.cos(an), Math.sin(an)];
    for (let i = 1; i < n; i++) { const xs = rest.outer.map((z) => z[0] * u[0] + z[1] * u[1]); let lo = Math.min(...xs), hi = Math.max(...xs), half; for (let it = 0; it < 22; it++) { const m = (lo + hi) / 2; half = leftOf([u[0] * m, u[1] * m], an + Math.PI / 2); if (polysArea(inter([rest], [half])) < total / n) lo = m; else hi = m; } const a = inter([rest], [half]), b = diff([rest], [half]); if (a.length !== 1 || b.length !== 1) return null; cells.push(a[0]); rest = b[0]; }
    return [...cells, rest]; };
  for (const p of L.plots.slice()) { const an = angle(p); if (made.has(p) || an === null || p.area < 1.4 * p.planned || p.area < 1.5 * smallest) continue;
    const mates = L.plots.filter((z) => z !== p && !made.has(z) && angle(z) !== null && Math.abs(Math.sin(angle(z) - an)) < 0.2 && near(asPoly(z), asPoly(p)) && shared(asPoly(z), asPoly(p)) > 8 && !(p.frontEdge && interArea(strip2(p.frontEdge), [asPoly(z)]) > 3)).sort((x, y) => y.area - x.area);
    for (const set of [[p], ...mates.map((z) => [p, z])]) { const whole = set.length > 1 ? joined(asPoly(set[0]), asPoly(set[1])) : asPoly(p), n = set.length + 1; if (!whole || polyArea(whole) / n < Math.max(lim.minA, 0.98 * smallest)) continue;
      const cells = cutUp(whole, an, n); if (!cells) continue; const fronts = cells.map((e) => roadSide(simple(e.outer, 0.04), roads, lim.minW + 0.02)); if (fronts.some((f) => !f || Math.abs(Math.sin(Math.atan2(f[1][1] - f[0][1], f[1][0] - f[0][0]) - an)) > 0.5) || cells.some((e) => shapeFlaw(e.outer) > 0.6)) continue;
      cells.forEach((e, i) => { const ring = round({ outer: simple(e.outer, 0.04) }).outer, A = polyArea({ outer: ring, holes: [] }), w = dist(...fronts[i]), t = types.filter((t) => t.w * t.d <= A * 1.02).sort((x, y) => y.w * y.d - x.w * x.d)[0] || types.slice().sort((x, y) => x.w * x.d - y.w * y.d)[0]; let z = set[i]; if (!z) { z = { ...p, id: freeId(L), corner: false }; L.plots.push(z); }
        Object.assign(z, { outer: ring, area: R(A, 1), w: R(w), d: R(A / w), frontEdge: fronts[i].map((v) => v.map((x) => R(x))), typeId: t.id, label: t.label, planned: R(t.w * t.d, 1), flags: [...new Set([...(z.flags || []), 'edge'])] }); made.add(z); });
      break; } }
}

/** every loose piece of green gets an owner. `target` = the number of plots asked for: with that many no piece becomes one more plot */
export function ownGreens(L, lim, noPlots = [], types = [], target = 0) {
  const roads = () => L.roads.map((r) => r.polygon), loose = L.greens.filter((g) => g.kind === 'green' || g.kind === 'leftover'), rest = L.greens.filter((g) => !loose.includes(g));
  const full = () => target > 0 && L.plots.length >= target;
  if (!full()) splitWide(L, lim, types, roads());
  // land that lost its plot in the last measuring counts too
  const bare = diff([{ outer: L.site.outer, holes: L.site.holes || [] }], union([...L.roads, ...L.amenities, ...L.greens].map((x) => x.polygon).concat(L.plots.map(asPoly)))).filter((q) => polyArea(q) > 4 && offset([q], -0.4).length);
  const pieces = union(offset([...loose.map((g) => g.polygon), ...bare], 0.05)).flatMap((q) => offset([q], -0.05)).filter((q) => polyArea(q) > 0.5).sort((a, b) => polyArea(b) - polyArea(a)), left = [];
  const free = (grown, but) => interArea([grown], [...roads(), ...L.plots.filter((p) => p !== but && near(asPoly(p), grown)).map(asPoly), ...L.amenities.filter((a) => a !== but && near(a.polygon, grown)).map((a) => a.polygon)]) < 0.6;
  // the plots beside a piece each take what lies along their own width or depth; what is left is returned
  const give = (bits) => {
    for (let turn = 0; turn < 2 && bits.length; turn++) for (const p of L.plots.map((p) => ({ p, m: Math.max(...bits.map((e) => shared(e, asPoly(p)))) })).filter((x) => x.m >= 1.5).sort((x, y) => y.m - x.m).slice(0, 16).map((x) => x.p)) {
      if (!bits.length) break; const fe = p.frontEdge, an = fe?.length >= 2 ? Math.atan2(fe[1][1] - fe[0][1], fe[1][0] - fe[0][0]) : 0, bb = bbox(p.outer.map((v) => rotPt(v, -an))), was = shapeFlaw(p.outer), cap = 1.47 * (p.planned || p.area);
      const bands = [null, [bb[0], bb[1] - 60, bb[2], bb[3] + 60], [bb[0] - 60, bb[1], bb[2] + 60, bb[3]]].map((v) => (v ? inter(bits, [{ outer: rect(...v).outer.map((e) => rotPt(e, an)), holes: [] }]) : bits)); let best = null;
      for (const set of bands) { const near1 = set.filter((e) => polyArea(e) > 0.5 && shared(e, asPoly(p)) >= 1.2); if (!near1.length) continue; let g = asPoly(p); for (const e of near1) g = joined(g, e) || g; const add = polyArea(g) - polyArea(asPoly(p)); if (add < 0.5 || polyArea(g) > cap || g.outer.length > 14 || shapeFlaw(g.outer) > Math.max(0.5, was + 0.05) || !free(g, p)) continue; if (!best || add > best.add) best = { g, add }; }
      if (!best) continue; p.outer = round({ outer: simple(best.g.outer, 0.05) }).outer; p.area = R(polyArea(asPoly(p)), 1); p.flags = [...new Set([...(p.flags || []), 'edge'])]; bits = diff(bits, offset([asPoly(p)], 0.03)).filter((e) => polyArea(e) > 0.5);
    }
    return bits;
  };
  let made = 0;
  for (const q of pieces) {
    const A = polyArea(q), solid = !(q.holes || []).length, on = solid ? polysArea(inter(offset([q], 0.4), roads())) / 0.4 : 0;
    const beside = (kinds) => L.amenities.filter((a) => kinds.includes(a.kind)).map((a) => ({ a, m: shared(q, a.polygon) })).filter((x) => x.m >= 2.5).sort((x, y) => y.m - x.m);
    const take = (list) => list.some(({ a }) => { const grown = solid && joined(a.polygon, q); if (!grown || !free(grown, a)) return false; set(a, grown); return true; });
    // 1. a garden beside it; a play area beside it takes a small piece, a big one becomes the garden the play area stands in
    if (take(beside(['park']))) continue;
    if (A < OWN * 0.6 && take(beside(['kids']))) continue;
    if (solid && (A >= OWN || (A >= OWN * 0.6 && beside(['kids']).length)) && (on >= 6 || beside(['kids']).some(({ a }) => joined(a.polygon, q))) && polysArea(offset(offset([q], -3), 3)) > 0.6 * A) { L.amenities.push({ id: 'park-g' + (++made), kind: 'park', name: 'Garden', area: R(A, 1), polygon: round(q), anchor: ringCentroid(q.outer).map((v) => R(v)) }); continue; }
    // 2. a corner between roads is paved with them
    const round0 = q.outer.reduce((t, p, i) => t + Math.hypot(p[0] - q.outer[(i + 1) % q.outer.length][0], p[1] - q.outer[(i + 1) % q.outer.length][1]), 0);
    if (solid && ((A < 40 && on > 0.6 * round0) || (A < 75 && on > 0.72 * round0))) { const r = L.roads.map((x) => ({ x, m: shared(q, x.polygon) })).sort((x, y) => y.m - x.m)[0]; const u = r && offset(union(offset([r.x.polygon, q], 0.06)), -0.06).filter((e) => polyArea(e) > 0.5); if (u?.length === 1) { r.x.polygon = round(u[0]); continue; } }
    // 3. a piece with a road in front that holds a whole plot is one
    const barred = noPlots.some((z) => interArea([q], [z]) > 0.5);
    if (solid && !barred && !full() && on >= lim.minW && A >= lim.minA && types.length && shapeFlaw(q.outer) < 0.6) {
      const o = q.outer.length > 8 ? simple(q.outer, 0.25) : q.outer, edge = o.map((p, i) => [p, o[(i + 1) % o.length]]).filter(([p, e]) => dist(p, e) >= lim.minW).map((e) => ({ e, m: interArea(strip2(e), roads()) / dist(...e) })).filter((x) => x.m > 0.8).sort((x, y) => y.m - x.m || dist(...y.e) - dist(...x.e))[0]?.e;
      const t = types.filter((t) => t.w * t.d <= A * 1.12 && t.w * t.d >= A / 1.45).sort((x, y) => Math.abs(x.w * x.d - A) - Math.abs(y.w * y.d - A))[0];
      if (edge && t) { const c = ringCentroid(o), m = [(edge[0][0] + edge[1][0]) / 2, (edge[0][1] + edge[1][1]) / 2], ring = round({ outer: o }).outer; L.plots.push({ id: freeId(L), typeId: t.id, label: t.label, planned: R(t.w * t.d, 1), w: R(dist(...edge)), d: R(A / dist(...edge)), area: R(polyArea({ outer: ring, holes: [] }), 1), outer: ring, frontEdge: edge.map((p) => p.map((v) => R(v))), facing: facingOf([m[0] - c[0], m[1] - c[1]]), corner: false, block: 'E' + (++made), onPark: false, flags: ['edge', 'infill'] }); continue; }
    }
    // 4. the row beside it is divided again with the piece in it: the same number of plots (or one more), all a little wider
    if (solid && !barred && !full() && A >= 14 && redivide(L, q, lim, types, roads())) continue;
    // 5. the plots beside it: the whole piece to one, else each takes what lies along its own width or depth, while it stays a good shape and close to its size
    const bits = barred ? [q] : give([q]);
    if (!bits.length) continue; if (polysArea(bits) < A - 1) { left.push(...bits); continue; }
    // 6. the temple, court or service plot beside it
    if (A < 120 && take(beside(['temple', 'plaza', 'utility', 'substation', 'community', 'clubhouse']))) continue;
    // 7. still a real piece of land: with a plot or two beside it, it becomes a proper garden that opens on the road
    if (solid && !barred && A >= 85 && openUp(L, q, roads())) { made++; continue; }
    left.push(q);
  }
  // a thin gap between plots belongs to them: their common side simply moves over
  for (const g of rest) for (const slit of offset(offset([g.polygon], -0.08), 0.1)) {
    if (polyArea(slit) < 0.8 || (slit.holes || []).length || offset([slit], -0.75).length) continue;
    if (L.plots.filter((p) => shared(slit, asPoly(p)) >= 3).length > 1) give([slit]); // against the boundary or a road it stays a planted edge
  }
  // a plot that grew past the size it was planned as is sold as the size it holds
  for (const p of L.plots) if (p.area < 0.97 * p.planned && !p.flags?.includes('edge')) { const t = types.filter((t) => t.w * t.d <= p.area * 1.005 && t.w <= p.w + 0.1).sort((x, y) => y.w * y.d - x.w * x.d)[0]; if (t) { p.typeId = t.id; p.label = t.label; p.planned = R(t.w * t.d, 1); } }
  for (const p of L.plots) if (p.area > 1.44 * p.planned) { const t = types.filter((t) => t.w * t.d >= p.area / 1.44 && t.w * t.d <= p.area * 1.1).sort((x, y) => x.w * x.d - y.w * y.d)[0]; if (t) { p.typeId = t.id; p.label = t.label; p.planned = R(t.w * t.d, 1); } }
  const held = [...L.plots.map(asPoly), ...L.amenities.map((a) => a.polygon)], clear = (q) => { const on = held.filter((h) => near(h, q)); return on.length && interArea([q], on) > 0.05 ? diff([q], on) : [q]; };
  L.greens = [...rest.flatMap((g) => clear(g.polygon).filter((q) => polyArea(q) > 0.5).map((q, i) => ({ ...g, id: i ? g.id + '-' + i : g.id, polygon: q, area: R(polyArea(q), 1) }))), ...left.flatMap(clear).filter((q) => polyArea(q) > 0.5).map((q, i) => ({ id: 'G-B' + (i + 1), kind: 'green', accessible: false, area: R(polyArea(q), 1), polygon: round(q), note: 'Planted verge' }))];
}

/** gardens and play areas that touch are one garden: the biggest garden carries the whole outline, the others point to it */
export function joinGardens(L) {
  const all = L.amenities.filter((a) => a.kind === 'park' || a.kind === 'kids'), seen = new Set(); for (const a of all) { delete a.whole; delete a.partOf; }
  const groups = []; for (const a of all) { if (seen.has(a)) continue; const g = [a]; seen.add(a); for (let i = 0; i < g.length; i++) for (const b of all) if (!seen.has(b) && shared(g[i].polygon, b.polygon) >= 3) { seen.add(b); g.push(b); } groups.push(g); }
  const gone = new Set();
  for (const g of groups) {
    const parks = g.filter((a) => a.kind === 'park').sort((a, b) => b.area - a.area), kids = g.filter((a) => a.kind === 'kids'); if (!parks.length) continue;
    // two pieces of the same garden become one piece
    for (const b of parks.slice(1)) { const u = joined(parks[0].polygon, b.polygon); if (u) { set(parks[0], u); gone.add(b); } }
    const kept = [parks[0], ...parks.slice(1).filter((b) => !gone.has(b)), ...kids]; if (kept.length < 2) continue;
    const u = kept.reduce((p, a) => p && joined(p, a.polygon), { outer: parks[0].polygon.outer, holes: [] }); if (!u) continue;
    parks[0].whole = { polygon: round(u), area: R(polyArea(u), 1), members: kept.map((a) => a.id) }; for (const a of kept.slice(1)) a.partOf = parks[0].id;
  }
  L.amenities = L.amenities.filter((a) => !gone.has(a));
  // one run of names: Garden 1..n; a garden with a play area inside says so
  let n = 0, k = 0; for (const a of L.amenities) {
    if (a.kind === 'park' && /^(Garden|Pocket (park|garden)|Corner garden)( \d+)?( with play area)?$/.test(a.name)) a.name = 'Garden ' + (++n);
    if (a.kind === 'kids' && /^Kids play area/.test(a.name)) a.name = 'Kids play area ' + (++k);
  }
  for (const a of L.amenities) if (a.whole && !/with play area$/.test(a.name) && L.amenities.some((b) => b.partOf === a.id && b.kind === 'kids')) a.name += ' with play area';
}

/** what is selected when a part of a joined garden is pointed at: the garden as a whole */
export function wholeGarden(L, a) {
  const main = a?.partOf ? L.amenities.find((b) => b.id === a.partOf) : a;
  return main?.whole ? { ...main, polygon: main.whole.polygon, area: main.whole.area, parts: main.whole.members.map((id) => L.amenities.find((b) => b.id === id)).filter(Boolean) } : a;
}
