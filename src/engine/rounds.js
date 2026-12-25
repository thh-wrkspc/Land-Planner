// The whole colony laid out round one garden, designed from the land inwards.
//   1. the boundary comes first: a line of whole plots stands along it, and a loop road runs in front of them;
//   2. the garden and its ring roads (true circles round one centre) are sized to the land inside that loop, so the largest circle just meets the loop road;
//   3. where the land goes on beyond that circle, further rings run as arcs from loop road to loop road, so no ring is ever cut by the boundary;
//   4. the odd corners between a ring and the loop are known before any plot is drawn: they take the gardens, play areas and services.
// Arms of the land too narrow for a loop get rows of their own. Nothing here knows any particular site.
import { rect, inter, interArea, diff, union, offset, strip, polyArea, polysArea, bbox, ringPerimeter, ringCentroid, ensureCCW, inPolys, dist } from './geometry.js';
import { pickEntry, gateNorth, contextRoads } from './layout.js';
import { hullArea } from './tidy.js';
import { buildRows, addExtraGates, finishLayout, facingOf } from './rows.js';
import { PROFILES } from './norms.js';

const R = (v, n = 2) => +v.toFixed(n), TAU = Math.PI * 2, STEP = TAU / 720;
const norm = (a) => ((a % TAU) + TAU) % TAU, apart = (a, b) => { const d = Math.abs(norm(a) - norm(b)); return Math.min(d, TAU - d); };
const largest = (ps) => ps.slice().sort((a, b) => polyArea(b) - polyArea(a))[0];

/** where a ray from c lies inside the shapes, for 720 directions: a list of [from, to] distances each */
function raysIn(polys, c) {
  const rings = polys.flatMap((p) => [p.outer, ...(p.holes || [])]), out = [];
  for (let i = 0; i < 720; i++) { const dx = Math.cos(i * STEP + 1e-6), dy = Math.sin(i * STEP + 1e-6), hit = [];
    for (const r of rings) for (let k = 0, j = r.length - 1; k < r.length; j = k++) { const ax = r[j][0] - c[0], ay = r[j][1] - c[1], ex = r[k][0] - r[j][0], ey = r[k][1] - r[j][1], den = dx * ey - dy * ex; if (Math.abs(den) < 1e-9) continue; const t = (ax * ey - ay * ex) / den, u = (ax * dy - ay * dx) / den; if (t > 0 && u >= 0 && u < 1) hit.push(t); }
    hit.sort((a, b) => a - b); if (hit.length % 2) hit.unshift(0); const iv = []; for (let q = 0; q + 1 < hit.length; q += 2) iv.push([hit[q], hit[q + 1]]); out.push(iv); }
  return out;
}
const soft = (polys, r) => offset(offset(offset(polys, -r, 'round'), 2 * r, 'round'), -r, 'round'); // corners a car can turn, both ways

export function buildRounds(brief, styleKey = 'round', params = {}) {
  const types = brief.plotTypes, P = PROFILES[brief.profile] || PROFILES.SAFE, lim = { n: 0, minW: P.minFrontage, minA: P.minPlotArea };
  const S0 = { outer: ensureCCW(brief.site.outer), holes: brief.site.holes || [] }, siteArea = polyArea(S0);
  const entry = pickEntry(brief.site, brief.entry, brief.roadSideEdges, gateNorth(brief), contextRoads(brief)), gate = entry.xy, dir = entry.normal;
  const w = Math.max(+brief.roads?.street || 9, +brief.roads?.lane || 9), wMain = Math.max(+brief.roads?.main || 12, w);
  const dMean = types.reduce((s, t) => s + t.share * t.d, 0) / 100, dMin = Math.min(...types.map((t) => t.d)), e0 = Math.max(dMin * 0.92, lim.minA / Math.min(...types.map((t) => t.w)) * 0.98);
  // ---- 1. the edge: plots along the boundary, then the loop road, then the land inside
  const dEdge = types.slice().sort((a, b) => b.share - a.share)[0].d, narrow = params.narrow || 19;
  const inside = offset([S0], -(dEdge + w)); if (!inside.length) return null;
  const wideIn = offset(offset(inside, -narrow), narrow).sort((a, b) => polyArea(b) - polyArea(a)); if (!wideIn.length || polyArea(wideIn[0]) < 0.25 * siteArea) return null; // an arm too narrow for a loop of its own is left for rows
  const inner = largest(soft([wideIn[0]], 9)), loopOut = largest(offset([inner], w, 'round')); if (!inner || !loopOut || (inner.holes || []).length) return null;
  const I = { outer: simple(inner.outer, 0.12), holes: [] }, O = { outer: simple(loopOut.outer, 0.12), holes: [] };
  // ---- 2. the centre: where the largest circle fits inside the loop, on the line of the entry road if that costs little
  const fit = (q) => { let m = 1e9; const r = I.outer; for (let k = 0, j = r.length - 1; k < r.length; j = k++) { const ax = r[j][0], ay = r[j][1], ex = r[k][0] - ax, ey = r[k][1] - ay, t = Math.max(0, Math.min(1, ((q[0] - ax) * ex + (q[1] - ay) * ey) / (ex * ex + ey * ey || 1))); m = Math.min(m, Math.hypot(q[0] - ax - t * ex, q[1] - ay - t * ey)); } return m; };
  let best = null; for (const turn of [0, 0.06, -0.06, 0.12, -0.12, 0.2, -0.2]) for (let s = 30; s < 500; s += 4) { const co = Math.cos(turn), si = Math.sin(turn), c = [gate[0] + (dir[0] * co - dir[1] * si) * s, gate[1] + (dir[0] * si + dir[1] * co) * s]; if (!inPolys(c, [I])) continue; const r = fit(c), v = r - Math.abs(turn) * 40; if (!best || v > best.v) best = { c, r, v }; }
  const block = w + 2 * dMean * (params.pitch || 1), core = params.core || 'circle';
  if (core === 'fan') { best = null; const g0 = 22 * (params.garden || 1); for (let s = 30; s < 260 && !best; s += 2) { const c = [gate[0] + dir[0] * s, gate[1] + dir[1] * s]; if (inPolys(c, [I]) && fit(c) >= g0) best = { c, r: g0 }; } } // the garden stands just inside the entrance and the arcs open out from it
  if (!best || (core === 'circle' && best.r < 16 + block * 0.8)) return null; // no room for a ring of plots round a garden
  const c = best.c, at = (r, a) => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)], idx = (a) => Math.round(norm(a) / STEP) % 720, aGate = norm(Math.atan2(gate[1] - c[1], gate[0] - c[0]));
  // the garden and the rings share the circle out exactly: the last full ring road meets the loop road
  const usualG = Math.max(18, Math.min(46, Math.sqrt(0.05 * siteArea / Math.PI))) * (params.garden || 1); let plan = null;
  for (let n = 1; n < 9; n++) for (let q = 0.9; q <= 1.121; q += 0.02) { const b = w + 2 * dMean * q, g = best.r - n * b; if (g < 14 || g > 52) continue; const v = Math.abs(g - usualG) / 10 + Math.abs(q - (params.pitch || 1)) * 14; if (!plan || v < plan.v) plan = { v, n, g, b }; }
  if (core !== 'circle') plan = { n: 0, g: core === 'fan' ? best.r : 0, b: block };
  if (!plan) return null; const { g, b: pitch } = plan, land = raysIn([I], c), far = Math.max(...land.map((iv) => (iv.length ? iv[iv.length - 1][1] : 0)));
  const used = Object.fromEntries(types.map((t) => [t.id, 0])), order = types.map((_, i) => types[(i + (params.typePerm || 0)) % types.length]);
  const pick = (depth) => { const tot = Object.values(used).reduce((a, b) => a + b, 0) || 1, set = order.filter((t) => t.d <= depth * 1.06), close = set.filter((t) => t.d > 0.74 * depth), from = close.length ? close : set.length ? [set.slice().sort((a, b) => b.d - a.d)[0]] : [order.slice().sort((a, b) => a.d - b.d)[0]]; return from.slice().sort((a, b) => (used[a.id] / tot - a.share / 100) - (used[b.id] / tot - b.share / 100))[0]; };

  // ---- 3. rings: radius of the inner road edge, and the directions where the ring runs (it ends on the loop road)
  const within = (i, r) => land[i].some(([a, b]) => r >= a && r <= b), rings = [];
  if (core !== 'loop') for (let k = 0; g + k * pitch < far; k++) { const r = g + k * pitch, on = land.map((_, i) => k <= plan.n || within(i, r + w / 2)); if (k > plan.n) for (const run of arcs(on.map((v) => (v ? 1 : NaN)))) if (run.len * STEP * r < 46) for (let q = 0; q < run.len; q++) on[(run.from + q) % 720] = false; if (!on.some(Boolean)) continue; rings[k] = { r, on }; }
  const K = rings.length, ringOn = (k, i) => !!rings[k]?.on[(i + 720) % 720];
  // radial roads: the entry road and a few more from the garden to the loop, then short ones so that no block is longer than a short walk
  const radials = [], exitOf = (i) => land[i].find(([a]) => a < g)?.[1] ?? far, addRad = (a, k0, k1, width = w, extra = {}) => radials.push({ a: norm(a), k0, k1, width, ...extra });
  if (core === 'loop') addRad(aGate, 0, 0, wMain, { gate: true });
  const spokes = core === 'loop' ? 0 : params.spokes || (core === 'fan' ? 8 : plan.n > 1 ? 6 : 4); for (let q = 0; q < spokes; q++) addRad(aGate + q * TAU / spokes, 0, K, q ? w : wMain, q ? {} : { gate: true });
  const longest = params.block || 120;
  for (let k = 1; k < K; k++) if (rings[k]) for (const run of arcs(rings[k].on.map((v) => (v ? 1 : NaN)))) { // between ring k and what lies beyond it
    const r = rings[k].r + w, start = run.from * STEP, stops = radials.filter((q) => q.k0 <= k && k < q.k1 && exitOf(idx(q.a)) > r + 8).map((q) => norm(q.a - start)).filter((a) => run.len === 720 || a < run.len * STEP).sort((x, y) => x - y), ends = run.len === 720 ? [stops[0] ?? 0, ...stops.slice(1), (stops[0] ?? 0) + TAU] : [0, ...stops, run.len * STEP];
    for (let q = 0; q + 1 < ends.length; q++) { const len = (ends[q + 1] - ends[q]) * r, n = Math.round(len / longest); for (let u = 1; u < n; u++) { const a = start + ends[q] + (ends[q + 1] - ends[q]) * u / n, i = idx(a); if ([-6, 0, 6].every((d) => within((i + d + 720) % 720, r + 2 * dMean))) addRad(a, k, k + 1); } } }
  // where a road runs outside along the boundary, up to three spokes go on through the edge plots as further gates
  const sideEdges = new Set(brief.roadSideEdges || []), toRoad = (p) => { const o = brief.site.outer; for (const e of sideEdges) { const A = o[e], B = o[(e + 1) % o.length], l = dist(A, B), t = ((p[0] - A[0]) * (B[0] - A[0]) + (p[1] - A[1]) * (B[1] - A[1])) / (l * l); if (t > 0.03 && t < 0.97 && Math.abs((p[0] - A[0]) * (B[1] - A[1]) - (p[1] - A[1]) * (B[0] - A[0])) / l < 1.5) return [(B[0] - A[0]) / l, (B[1] - A[1]) / l]; } return null; };
  // a further gate stands well away from the entry, and its road meets the boundary nearly square: a slanted one so close only spoils the plots beside it
  const fitGate = (i, a) => { const p = at(rim(i) - 0.1, a), e = toRoad(p), g0 = at(rim(idx(aGate)), aGate); return e && dist(p, g0) > 90 && Math.abs(e[0] * Math.cos(a) + e[1] * Math.sin(a)) < 0.5; };
  const siteRays = raysIn([S0], c), rim = (i) => siteRays[i].find(([a]) => a < g)?.[1] ?? 0; let exits = 0;
  const bars = radials.map((r) => { const i = idx(r.a), ext = core === 'loop' ? land[i][0]?.[1] ?? 0 : exitOf(i), r0 = core === 'loop' ? ext + w / 2 : rings[r.k0].r + w / 2; let r1 = r.k1 >= K ? ext + w / 2 : Math.min(rings[r.k1] && ringOn(r.k1, i) ? rings[r.k1].r + w / 2 : 1e9, ext + w / 2); r.out = !!r.gate; if (!r.gate && r.k1 >= K && exits < 2 && rim(i) - ext < 60 && fitGate(i, r.a)) { r.out = true; exits++; } if (r.out) r1 = (core === 'loop' ? siteRays[i][0]?.[1] ?? 0 : rim(i)) + 30; return r1 - r0 < w ? null : { r, poly: strip2(at(r0, r.a), at(r1, r.a), r.width) }; }).filter(Boolean);
  const roads = [{ kind: 'street', width: w, polys: diff([O], [I]) }], disc = (r) => ({ outer: Array.from({ length: 180 }, (_, i) => at(r, i * TAU / 180)), holes: [] });
  if (core !== 'loop') roads.push({ kind: 'street', width: w, polys: [{ outer: disc(g + w).outer, holes: [disc(g).outer.slice().reverse()] }] });
  for (let k = 1; k < K; k++) if (rings[k]) for (const run of arcs(rings[k].on.map((v) => (v ? 1 : NaN)))) { const r = rings[k].r, full = run.len === 720; let poly; if (full) poly = { outer: disc(r + w).outer, holes: [disc(r).outer.slice().reverse()] }; else { const l = []; for (let q = -8; q <= run.len + 8; q += 3) l.push((run.from + q) * STEP); poly = { outer: [...l.map((a) => at(r + w, a)), ...l.reverse().map((a) => at(r, a))], holes: [] }; } roads.push({ kind: 'street', width: w, polys: full ? [poly] : inter([poly], [O]).filter((q) => polyArea(q) > 60) }); }
  for (const b of bars) roads.push({ kind: b.r.gate ? 'main' : 'street', width: b.r.width, polys: [largest(inter([b.poly], b.r.out ? [S0] : [O]))].filter(Boolean) });
  // where two roads meet at a slant the thin wedge between them is paved, as at any real junction
  { const all = union(roads.flatMap((r) => r.polys)), flare = diff(inter(offset(offset(all, 2, 'round'), -2, 'round'), [O]), all).filter((q) => polyArea(q) > 1.5); roads[0].polys = union([...roads[0].polys, ...flare.flatMap((q) => offset([q], 0.05))]).filter((q) => polyArea(q) > 60); }
  const roadU = union(roads.flatMap((r) => r.polys)), barPolys = bars.map((b) => b.poly);

  // ---- 4. plots. Between two rings (or a ring and the loop) every direction knows how deep the land is: two rows, one row, or an odd corner
  const plots = [], runs = [];
  const addRow = (n, t, quad, run) => { for (let i = 0; i < n; i++) { const q = quad(i), body = largest(diff(inter([{ outer: ensureCCW(q.ring), holes: [] }], [S0]), roadU)); if (!body || (body.holes || []).length || polyArea(body) < lim.minA * 0.7) continue; run.list.push({ poly: { outer: simple(body.outer, 0.03), holes: [] }, t, w: dist(...q.front), d: t.d, front: q.front, out: q.out, corner: i === 0 || i === n - 1, mid: q.mid, run }); used[t.id] += polyArea(body); } if (run.list.length) runs.push(run); };
  for (let k = 0; k < K; k++) {
    if (!rings[k]) continue; const lo = rings[k].r + w, hi = lo + pitch - w;
    const cell = Array.from({ length: 720 }, (_, i) => { const iv = land[i].map(([a, b]) => [Math.max(a, lo), Math.min(b, hi)]).filter(([a, b]) => b - a > 1).sort((p, q) => q[1] - q[0] - p[1] + p[0])[0]; if (!iv) return null; const low = iv[0] > lo + 0.05 || ringOn(k, i), high = iv[1] < hi - 0.05 || ringOn(k + 1, i); return { A: iv[0], B: iv[1], low, high }; });
    const cls = cell.map((q) => (!q || !(q.low || q.high) ? 0 : q.B - q.A >= 1.9 * e0 && q.low && q.high ? 2 : q.B - q.A >= e0 ? 1 : 0));
    const cuts = bars.filter((b) => b.r.k0 <= k && k < b.r.k1).map((b) => ({ a: b.r.a, h: b.r.width / 2 })), key = cls.map((v, i) => (v ? v + (v === 1 && cell[i].low ? 0.25 : 0) : NaN));
    for (const run of arcs(key)) {
      const s0 = run.from * STEP, len = run.len * STEP, inRun = cuts.map((q) => ({ ...q, a: norm(q.a - s0) })).filter((q) => run.len === 720 || q.a < len + 0.12 || q.a > TAU - 0.12).map((q) => (run.len !== 720 && q.a > len + 0.13 ? { ...q, a: q.a - TAU } : q)).sort((x, y) => x.a - y.a);
      const marks = run.len === 720 ? (inRun.length ? [...inRun, { ...inRun[0], a: inRun[0].a + TAU }] : [{ a: 0, h: 0 }, { a: TAU, h: 0 }]) : [{ a: 0, h: 0 }, ...inRun, { a: len - STEP, h: 0 }].sort((x, y) => x.a - y.a);
      for (let m = 0; m + 1 < marks.length; m++) {
        const m0 = marks[m], m1 = marks[m + 1], side0 = (r) => s0 + m0.a + (m0.h ? Math.asin(Math.min(0.9, m0.h / r)) : 0), side1 = (r) => s0 + m1.a - (m1.h ? Math.asin(Math.min(0.9, m1.h / r)) : 0), mid = s0 + (m0.a + m1.a) / 2; if (m1.a - m0.a < 0.02 || !cell[idx(mid)]) continue;
        const get = (a, f) => { const x = norm(a) / STEP, i = Math.floor(x) % 720, j = (i + 1) % 720, u = x - Math.floor(x), p = cell[i], q = cell[j]; return p && q && Math.abs(p[f] - q[f]) < 6 ? p[f] + (q[f] - p[f]) * u : (p || q || cell[idx(mid)])[f]; }, A = (a) => get(a, 'A'), B = (a) => get(a, 'B');
        const depth = B(mid) - A(mid), two = run.v === 2, t1 = two ? pick(depth * 0.55) : pick(depth), t2 = two ? pick(depth - t1.d) : null, share = two ? t1.d / (t1.d + t2.d) : 1, M = (a) => A(a) + (B(a) - A(a)) * share, low = cell[idx(mid)]?.low;
        const row = (t, f, b, s) => { const rm = (f(mid) + b(mid)) / 2, rs = Math.min(f(mid), b(mid)), span = (r) => r * (side1(r) - side0(r)), n = Math.min(Math.round(span(rm) / t.w), Math.floor(span(rs) / (lim.minW + 0.05))); if (n < 1) return; const run2 = { k, a0: s0 + m0.a, s, two, outer: false, list: [] };
          const pt = (fn, j) => { let r = fn(mid), a = 0; for (let q = 0; q < 3; q++) { a = side0(r) + (side1(r) - side0(r)) * j / n; r = fn(a); } return at(r, a); };
          addRow(n, t, (i) => { const f0 = pt(f, i), f1 = pt(f, i + 1), a = side0(rm) + (side1(rm) - side0(rm)) * (i + 0.5) / n; return { ring: [f0, f1, pt(b, i + 1), pt(b, i)], front: [f0, f1], out: [-s * Math.cos(a), -s * Math.sin(a)], mid: a }; }, run2); };
        if (two) { row(t1, A, M, 1); row(t2, B, M, -1); } else if (low) row(t1, A, B, 1); else row(t1, B, A, -1);
      }
    }
  }
  // the edge plots: along the outside of the loop road, side lines square to it, backs on the boundary
  { const o = O.outer, cum = [0]; for (let i = 0; i < o.length; i++) cum.push(cum[i] + dist(o[i], o[(i + 1) % o.length])); const total = cum[o.length], on = (s) => { s = ((s % total) + total) % total; let lo = 0, hi = o.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (cum[m] <= s) lo = m; else hi = m - 1; } const a = o[lo], b = o[(lo + 1) % o.length], u = (s - cum[lo]) / (cum[lo + 1] - cum[lo] || 1); return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]; };
    const normal = (s) => { const a = on(s - 5), b = on(s + 5), l = dist(a, b) || 1; return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; }, N = Math.floor(total), free = Array.from({ length: N }, (_, i) => { const p = on(i), n = normal(i), q = (d) => [p[0] + n[0] * d, p[1] + n[1] * d]; return !inPolys(q(2), barPolys) && inPolys(q(e0 * 0.62), [S0]) && !inPolys(q(dEdge * 1.75), [S0]) ? 1 : NaN; });
    for (const run of arcsN(free)) { if (run.len < lim.minW) continue; let s = run.from, left = run.len; const list = { k: 'e', a0: run.from, s: 1, two: false, outer: true, list: [] };
      // sizes change a few times along the edge, not from plot to plot
      const bays = Math.max(1, Math.round(run.len / 75)); for (let y = 0; y < bays; y++) { const t = pick(dEdge * 1.02), len = left / (bays - y), n = Math.max(1, Math.round(len / t.w)), step = len / n; const s0 = s; addRow(n, t, (i) => { const a = s0 + i * step, b = a + step, p0 = on(a), p1 = on(b), n0 = normal(a), n1 = normal(b), D = dEdge * 2.3, m = normal(a + step / 2); return { ring: [p0, p1, [p1[0] + n1[0] * D, p1[1] + n1[1] * D], [p0[0] + n0[0] * D, p0[1] + n0[1] * D]], front: [p0, p1], out: [-m[0], -m[1]], mid: Math.atan2(p0[1] + p1[1] - 2 * c[1], p0[0] + p1[0] - 2 * c[0]) }; }, { ...list, a0: s0, list: [] }); s += len; left -= len; }
    } }
  // two edge plots at a tight corner may claim the same ground: the first keeps it
  { const seen = []; for (const r of runs) r.list = r.list.filter((p) => { const b = bbox(p.poly.outer), near = seen.filter((q) => !(q.b[0] > b[2] || b[0] > q.b[2] || q.b[1] > b[3] || b[1] > q.b[3])).map((q) => q.poly); if (near.length && interArea([p.poly], near) > 0.05) { const cut = largest(diff([p.poly], near)); if (!cut || (cut.holes || []).length || polyArea(cut) < lim.minA) return false; p.poly = { outer: simple(cut.outer, 0.03), holes: [] }; } seen.push({ poly: p.poly, b }); return true; }); }
  // the odd corners inside the loop, kept for what the colony needs besides plots
  const odd = core === 'loop' ? [] : diff([O], [...roadU, disc(g), ...runs.flatMap((r) => r.list.map((p) => p.poly))]).flatMap((q) => offset(offset([q], -0.4), 0.4)).filter((q) => polyArea(q) > 12);
  // the smaller ones belong to the plot at the end of the row beside them: whatever takes that plot takes the corner with it
  const solidOne = (a, b) => { const u = offset(union(offset([a, b], 0.1)), -0.1); return u.length === 1 && !(u[0].holes || []).length ? { outer: u[0].outer, holes: [] } : null; };
  for (const q of odd) if (polyArea(q) < 420) { let top = null; for (const r of runs) for (const p of r.list) { const m = interArea(offset([q], 0.5), [p.poly]) / 0.5; if (m > 3 && (!top || m > top.m)) top = { p, m }; } const u = top && solidOne(top.p.deep || top.p.poly, q); if (u) top.p.deep = u; }
  const pockets = odd.flatMap((q) => offset(offset([q], -2.2), 2.2)).filter((q) => polyArea(q) > 110 && interArea(offset([q], 0.6), roadU) / 0.6 > 9).map((q) => ({ poly: { outer: simple(q.outer, 0.1), holes: [] }, A: polyArea(q) }));

  // ---- what the brief asks for: each takes whole neighbouring plots of a row, so everything round it stays regular
  const amen = [], garden = { outer: Array.from({ length: 96 }, (_, i) => at(g, i * TAU / 96)), holes: [] };
  if (core !== 'loop') amen.push({ kind: 'park', name: core === 'fan' ? 'Entrance round garden' : 'Central round garden', polygon: garden }); let seq = 0;
  const centre = (l) => { const q = l.map((p) => ringCentroid(p.poly.outer)); return [q.reduce((t, v) => t + v[0], 0) / q.length, q.reduce((t, v) => t + v[1], 0) / q.length]; }, amenAt = (kinds) => amen.filter((a) => kinds.includes(a.kind)).map((a) => ringCentroid(a.polygon.outer)), farthest = Math.max(...S0.outer.map((p) => dist(p, gate)));
  // a substation needs open sides: not more than half of its outline against plots
  const hemmed = (q, set) => interArea(offset([q], 0.5), runs.flatMap((r) => r.list.filter((p) => !set.includes(p)).map((p) => p.poly))) / 0.5 > 0.5 * ringPerimeter(q.outer);
  const place = (item, area, prefer, whole = area > 480) => {
    // an odd corner of about the right size is the first choice; a court needs a straight row
    if (item.kind !== 'sports') { const hit = pockets.filter((q) => q.A >= 0.86 * area && q.A <= (item.kind === 'park' ? 4 : 1.7) * area + 60 && prefer(ringCentroid(q.poly.outer), { k: 1, outer: true }, true) > -1e5 && !(item.kind === 'substation' && hemmed(q.poly, []))).sort((a, b) => a.A - b.A)[0]; if (hit) { pockets.splice(pockets.indexOf(hit), 1); for (const r of runs) for (const p of r.list) if (p.deep && interArea([p.deep], [hit.poly]) > 5) delete p.deep; const a = { kind: item.kind, name: item.name, polygon: hit.poly }; amen.push(a); return a; } }
    let top = null;
    for (const run of runs) for (let i = 0; i < run.list.length; i++) { let sum = 0; for (let j = i; j < run.list.length; j++) {
      let set = run.list.slice(i, j + 1); if (whole && run.two) { const mate = runs.find((r) => r !== run && r.two && r.k === run.k && r.a0 === run.a0); if (run.s < 0) break; const from = set[0].mid - 0.55 * Math.abs((run.list[1]?.mid ?? set[0].mid + 0.08) - run.list[0].mid), to = set[set.length - 1].mid + 0.55 * Math.abs((run.list[1]?.mid ?? set[0].mid + 0.08) - run.list[0].mid); set = [...set, ...(mate?.list || []).filter((p) => p.mid > from && p.mid < to)]; }
      const land = (p) => p.deep || p.poly, extra = set.reduce((t, p) => t + (p.deep ? polyArea(p.deep) - polyArea(p.poly) : 0), 0);
      sum = set.reduce((t, p) => t + polyArea(land(p)), 0); if (sum < 0.96 * area) continue; if (sum > (extra > 20 ? 2.1 : 1.55) * area + 60) break;
      const at0 = centre(set), end = i === 0 || j === run.list.length - 1, v = prefer(at0, run, end) - Math.abs(sum - area) / area * 12 + (extra > 20 ? 45 + Math.min(70, extra / 3) : 0); // land no plot can use is used first
         if (v > -1e5 && (!top || v > top.v)) { const u = union(offset(set.map(land), 0.03)); if (u.length === 1 && !(u[0].holes || []).length && polyArea(u[0]) > 0.5 * hull(u[0]) && !(item.kind === 'substation' && hemmed(u[0], set))) top = { v, set, poly: largest(offset(u, -0.03)) }; }
      break; } }
    if (!top) return null; for (let i = pockets.length - 1; i >= 0; i--) if (interArea([pockets[i].poly], [top.poly]) > 5) pockets.splice(i, 1);
    for (const r of runs) r.list = r.list.filter((p) => !top.set.includes(p)); for (let i = runs.length - 1; i >= 0; i--) { const r = runs[i], gaps = []; r.list.forEach((p, q) => { if (q && p.mid - r.list[q - 1].mid > 2.4 * (p.w / dist(centre([p]), c))) gaps.push(q); }); if (gaps.length) { const cuts = [0, ...gaps, r.list.length]; runs.splice(i, 1, ...cuts.slice(1).map((e, q) => ({ ...r, list: r.list.slice(cuts[q], e) }))); } }
    const a = { kind: item.kind, name: item.name, polygon: top.poly, ...(item.sport ? { sport: item.sport } : {}) }; amen.push(a); return a; };
  const away = (q, kinds, m) => { const l = amenAt(kinds); return l.length ? Math.min(m, ...l.map((v) => dist(v, q))) : m; };
  const areaOf = (a) => a.area ?? (a.pct != null ? a.pct / 100 * siteArea : 0), want = core === 'loop' ? [] : brief.amenities.filter((a) => a.kind !== 'park' && areaOf(a) > 0), rankOf = { temple: 0, utility: 1, substation: 2, sports: 3, kids: 4 };
  const ne = brief.northConfirmed || brief.northDeg != null ? Math.PI / 4 - (brief.northDeg || 0) * Math.PI / 180 : Math.PI / 4;
  for (const item of want.slice().sort((a, b) => (rankOf[a.kind] ?? 3) - (rankOf[b.kind] ?? 3))) { const A = areaOf(item);
    if (item.kind === 'temple') place(item, A, (q, run) => (dist(q, gate) > 0.62 * farthest ? -1e6 : 0) + (run.k === 0 ? 40 : 0) - 14 * apart(Math.atan2(q[1] - c[1], q[0] - c[0]), ne));
    else if (item.kind === 'utility' || item.kind === 'substation') place(item, A, (q, run, end) => (away(q, ['temple'], 95) < 92 ? -1e6 : 0) + (run.outer ? 40 : -20) + (end ? 45 : -60) + away(q, ['substation', 'utility'], 170) / 4 + Math.min(80, dist(q, gate)) / 10, false);
    else if (item.kind === 'kids') place(item, A, (q, run) => away(q, ['kids', 'park'], 160) / 3 + (run.outer ? 0 : 8));
    else place(item, A, (q, run) => away(q, ['temple'], 60) / 4 + away(q, ['sports'], 90) / 5 + (run.outer ? 6 : 0)); }
  // open space up to what the law and the brief ask, as sector gardens spread over the colony
  const goal = Math.max((P.openPct || 0) + 0.9, brief.greenMinPct || 0, 0) / 100 * siteArea; if (core !== 'loop') for (let i = 0; i < 4; i++) { const has = amen.filter((a) => ['park', 'kids', 'sports'].includes(a.kind)).reduce((t, a) => t + polyArea(a.polygon), 0); if (goal - has < 60) break; const A = Math.max(420, Math.min(1700, goal - has)); if (!place({ kind: 'park', name: 'Garden ' + (i + 2) }, A, (q, run) => away(q, ['park'], 220) / 3 + (run.k > 0 ? 10 : 0))) break; }
  for (const q of pockets) if (q.A > 260) amen.push({ kind: 'park', name: 'Garden', polygon: q.poly });
  for (const r of runs) plots.push(...r.list);

  // ---- the legs the garden does not see: rows of their own, entered from the radial past the corner
  const legs = [];
  if (core === 'loop') { // the land inside the loop is laid out in straight rows of its own, with everything the colony needs in it
    const o = I.outer, q = at((land[idx(aGate)][0]?.[1] ?? 0), aGate), e = o.map((a, i) => { const b = o[(i + 1) % o.length], l = dist(a, b) || 1, t = Math.max(0.05, Math.min(0.95, ((q[0] - a[0]) * (b[0] - a[0]) + (q[1] - a[1]) * (b[1] - a[1])) / (l * l))); return { i, t, l, d: dist(q, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]) }; }).filter((v) => v.l > 12).sort((a, b) => a.d - b.d)[0];
    const k = siteArea / polyArea(I), inside = brief.amenities.map((a) => ({ ...a, ...(a.pct != null && a.area == null ? { pct: a.pct * k } : {}) })); let top = null;
    for (const sk of ['centre', 'split']) for (const [phase, turn] of [[0, false], [6, false], [0, true], [6, true]]) { let X; try { X = buildRows({ ...brief, site: { outer: o, holes: [], context: null }, roadSideEdges: [], amenities: inside, greenMinPct: (brief.greenMinPct || P.openPct || 0) * k, targetPlots: null, entry: { edge: e.i, t: e.t } }, sk, { phase, turn, skipEntrance: true, typePerm: params.typePerm }); } catch { continue; } if (!X?.plots.length) continue; const v = X.plots.length - X.greens.reduce((s, z) => s + z.area, 0) / 60 - 15 * brief.amenities.filter((a) => areaOf(a) > 0 && !X.amenities.some((b) => b.kind === a.kind)).length; if (!top || v > top.v) top = { v, X }; }
    if (!top) return null; legs.push(top.X);
  }
  const taken = () => union([...roadU, ...plots.map((p) => p.poly), ...amen.map((a) => a.polygon), ...(core === 'loop' ? [I] : [])]);
  for (const q of diff([S0], taken()).flatMap((e) => inter(offset(offset([e], -5), 5.0), [e])).filter((e) => polyArea(e) > 1100)) {
    const o = ensureCCW(q.outer), e = o.map((a, i) => ({ i, l: dist(a, o[(i + 1) % o.length]), on: interArea([...stripe(a, o[(i + 1) % o.length])], roadU) })).sort((a, b) => b.on - a.on)[0]; if (!e || e.on < 6) continue;
    let top = null; for (const t of [0.5]) for (const turn of [false, true]) for (const phase of [0, 6]) { let X; try { X = buildRows({ ...brief, site: { outer: o, holes: q.holes || [], context: null }, roadSideEdges: [], amenities: [], targetPlots: null, entry: { edge: e.i, t } }, 'centre', { turn, phase, skipEntrance: true, typePerm: params.typePerm }); } catch { continue; } if (!X?.plots.length) continue; const v = X.plots.length - X.greens.reduce((s, g) => s + g.area, 0) / 60 - X.amenities.length * 5; if (!top || v > top.v) top = { v, X }; }
    if (top) legs.push(top.X);
  }

  // ---- one layout
  const outRoads = [], count = {}; const addRoad = (kind, width, polygon) => outRoads.push({ id: `R-${kind}-${(count[kind] = (count[kind] || 0) + 1)}`, kind, width, polygon, length: R(polyArea(polygon) / width, 1) });
  const solid = plots.map((p) => p.poly), round2 = (q) => ({ outer: q.outer.map((v) => [R(v[0]), R(v[1])]), holes: (q.holes || []).map((h) => h.map((v) => [R(v[0]), R(v[1])])) });
  for (const r of roads) for (const q of diff(r.polys, solid).filter((e) => polyArea(e) > 20)) addRoad(r.kind, r.width, round2(q));
  for (const X of legs) for (const r of X.roads) addRoad('street', r.width, r.polygon);
  const all = union(outRoads.map((r) => r.polygon)), outPlots = plots.map((p) => { const o = round2(p.poly).outer; return { id: '', typeId: p.t.id, label: p.t.label, planned: R(p.t.w * p.t.d, 1), w: R(p.w), d: R(p.d), area: R(polyArea(p.poly), 1), outer: o, frontEdge: p.front.map((v) => v.map((x) => R(x))), facing: facingOf(p.out), corner: p.corner, block: p.run.k + ':' + Math.round(p.run.a0 * 100), onPark: false, flags: ['edge', 'curve'] }; });
  for (const X of legs) for (const p of X.plots) outPlots.push({ ...p, block: 'L' + p.block }); outPlots.forEach((p, i) => { p.id = 'P-' + String(i + 1).padStart(3, '0'); });
  const amenities = [...amen.map((a) => ({ id: a.kind + '-' + (++seq), kind: a.kind, name: a.name, area: R(polyArea(a.polygon), 1), polygon: round2(a.polygon), anchor: ringCentroid(a.polygon.outer).map((v) => R(v)), ...(a.sport ? { sport: a.sport } : {}) })), ...legs.flatMap((X, i) => X.amenities.map((a) => ({ ...a, id: a.id + '-l' + i })))];
  for (const kd of ['kids', 'substation', 'park']) { let n = 0; for (const a of amenities) if (a.kind === kd && !/round garden$/.test(a.name)) a.name = a.name.replace(/(\s+\d+)+$/, '') + ' ' + (++n); }
  const greens = diff([S0], union([...all, ...outPlots.map((p) => ({ outer: p.outer, holes: [] })), ...amenities.map((a) => a.polygon)])).filter((q) => polyArea(q) > 0.5).map((q, i) => ({ id: 'G-P' + (i + 1), kind: 'leftover', accessible: false, area: R(polyArea(q), 1), polygon: q, note: 'Unallocated land; not a planned garden' }));
  const inward = [-Math.cos(aGate), -Math.sin(aGate)];
  const layout = { id: '', style: 'rows-rounds', name: 'Full circular colony', short: 'Every road runs round one central garden.', logic: 'Whole plots stand along the boundary with a loop road in front; the garden and its ring roads are sized to the land inside that loop.', moves: ['Whole plots along the boundary', 'A loop road in front of them', 'Ring roads round one garden, sized to the land inside'], tradeoff: 'Fewer plots than a straight grid: curved streets take more land.',
    params: { rawCount: outPlots.length, theta: 0, lbScale: 1, phase: 0, rows: true, rounds: { c: c.map((v) => R(v)), g: R(g, 1), rings: K, legs: legs.length, radials: radials.length }, ...(core === 'circle' ? { round: { c: c.map((v) => R(v)), r: R(g + w, 1), plots: plots.length } } : {}) },
    site: { outer: S0.outer, holes: S0.holes, area: R(siteArea, 1), perimeter: R(ringPerimeter(S0.outer), 1), roadSideEdges: brief.roadSideEdges || [], context: brief.context || brief.site?.context || null, gates: [{ xy: gate.map((v) => R(v)), normal: inward.map((v) => R(v, 4)), edge: entry.edge, width: wMain, linked: true, primary: true, len: 0 }], entry: { xy: gate.map((v) => R(v)), normal: entry.normal.map((v) => R(v, 4)), width: wMain } },
    roads: outRoads, plots: outPlots, amenities, greens, deadEnds: [], warnings: [], facts: { medianOpenings: [], templeJunctionDist: null } };
  addExtraGates(layout, brief);
  return finishLayout(layout, brief, { lim, types, curved: true, params });
}

/** stretches of one ring that run at the same radius v, round the circle */
function arcs(arr) { const n = arr.length, out = [], same = (a, b) => (Number.isFinite(a) ? Math.abs(a - b) < 0.01 : !Number.isFinite(b)); let s = 0; while (s < n && same(arr[s], arr[(s + n - 1) % n])) s++; if (s === n) return Number.isFinite(arr[0]) ? [{ from: 0, len: n, v: arr[0] }] : []; let cur = null; for (let q = 0; q < n; q++) { const i = (s + q) % n, v = arr[i]; if (!Number.isFinite(v)) { cur = null; continue; } if (cur && same(cur.v, v)) cur.len++; else out.push(cur = { from: i, len: 1, v }); } return out; }
/** the same for a loop of any length: runs of 1 */
function arcsN(arr) { return arcs(arr); }
/** drops corners that lie within tol of the line between their neighbours */
function simple(ring, tol) { const r = ring.slice(); for (let i = 0; r.length > 3 && i < r.length;) { const a = r[(i + r.length - 1) % r.length], b = r[i], d = r[(i + 1) % r.length], l = dist(a, d) || 1e-9; if (Math.abs((d[0] - a[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (d[1] - a[1])) / l < tol) { r.splice(i, 1); i = Math.max(0, i - 1); } else i++; } return r; }
const hull = (q) => hullArea(q.outer);
function strip2(a, b, w) { const l = dist(a, b) || 1, n = [-(b[1] - a[1]) / l * w / 2, (b[0] - a[0]) / l * w / 2]; return { outer: ensureCCW([[a[0] - n[0], a[1] - n[1]], [b[0] - n[0], b[1] - n[1]], [b[0] + n[0], b[1] + n[1]], [a[0] + n[0], a[1] + n[1]]]), holes: [] }; }
const stripe = (a, b) => (dist(a, b) < 2 ? [] : [strip2(a, b, 2)]);
