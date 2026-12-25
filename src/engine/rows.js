// Row-based layout generator: the way plotted colonies are really drawn.
//  1. straight streets at a fixed pitch, 2. between two streets a DOUBLE row of plots (back to back), each row facing its own street,
//  3. cross streets cut the strips into blocks, 4. every row is spread exactly over the block length (plots widen a little, never a leftover sliver),
//  5. the boundary cuts the last plot square (a four-sided plot), 6. amenities are whole columns of a block (a clean rectangle), so no crumbs exist.
// Output is the same layout object the rest of the app already understands (scoreLayout / checkCompliance / viewer).
import { VASTU_BEARING, bearingVector, samplePoints, serviceCentres, coverScore, catalogueOf } from './siting.js';
import { rect, inPoly, inPolys, inter, interArea, diff, union, offset, polyArea, polysBBox, bbox, rotPoly, rotPt, ensureCCW, minAreaRectAngle, ringCentroid, ringPerimeter, compass } from './geometry.js';
import { pickEntry, gateNorth, contextRoads, finalizePlotMeasures, carveEntrances, gateZoneSpec } from './layout.js';
import { reclaimLand, gateKeepClear, utilityClearance } from './reclaim.js';
import { tidyLayout, cleanOutlines, settleLand, settleShapes, evenOut } from './tidy.js';
import { makeBend, bowGardenRoads, findCircleSite, circleCore, makeSwing, SWING_WIDEN, addCircles } from './urban.js';
import { plotShape } from './plotShape.js';
import { trimToTarget } from './target.js';
import { ownGreens, joinGardens } from './gardens.js';
import { scoreLayout } from './score.js';
import { PROFILES, reqRoadWidth } from './norms.js';
import { pickCourt, COURTS, courtFootprint } from './courts.js';

const R = (v, n = 2) => +v.toFixed(n);
const U = (polys) => polys.length ? union(polys) : [];
// drops corners that lie within `tol` metres of the line between their neighbours (offset arcs and clipper slivers leave dozens of them)
const simpl = (ring, tol = 0.08) => { let r = ring.slice(); for (let ch = true; ch && r.length > 3;) { ch = false; for (let i = 0; i < r.length; i++) { const a = r[(i + r.length - 1) % r.length], b = r[i], c = r[(i + 1) % r.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1e-9, d = Math.abs((c[0] - a[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (c[1] - a[1])) / l; if (d < tol) { r.splice(i, 1); ch = true; break; } } } return r; };
const largest = (ps) => ps.slice().sort((a, b) => polyArea(b) - polyArea(a))[0];

export const ROW_STYLES = {
  centre: { name: 'Rows · central park', short: 'Straight double rows of plots, one central park cluster.', logic: 'Streets at a fixed pitch, plots in continuous double rows, the park and its amenities fill whole block columns around the middle of the site.' },
  spine: { name: 'Rows · park spine', short: 'Double rows, the park runs as a long green strip through the middle.', logic: 'As Rows, but the open space is one long strip along the middle street, so every row is near it.' },
  edge: { name: 'Rows · park at the gate', short: 'Double rows, the park sits next to the entrance.', logic: 'As Rows, but the park and the community amenities sit by the gate, services on the far side.' },
  hub: { name: 'Rows · central plaza', short: 'Double rows around one big central park that replaces a street crossing.', logic: 'As Rows, but two blocks and the street between them become one large park in the middle; the street ends against the park, plots face it on three sides, and the kids area and temple garden join it.' },
  split: { name: 'Rows · two parks', short: 'Double rows with two smaller parks, one on each half.', logic: 'As Rows, but the open space is split into two parks, so more plots are close to a garden.' },
};

export function buildRows(brief, styleKey = 'centre', params = {}) {
  const sty = ROW_STYLES[styleKey] || ROW_STYLES.centre;
  const types = brief.plotTypes, P = PROFILES[brief.profile] || PROFILES.SAFE;
  const lim = { n: 0, minW: P.minFrontage, minA: P.minPlotArea };
  const S0 = { outer: ensureCCW(brief.site.outer), holes: brief.site.holes || [] };
  const siteArea = polyArea(S0);
  const entry = pickEntry(brief.site, brief.entry, brief.roadSideEdges, gateNorth(brief), contextRoads(brief));
  // frame: long side of the site along x (rows run along x); params.turn rotates a further quarter turn
  const th = (params.frameAngle != null ? -params.frameAngle : params.north ? -(brief.northDeg || 0) * Math.PI / 180 : -minAreaRectAngle(S0.outer)) + (params.turn ? Math.PI / 2 : 0) + (params.angle ? params.angle * Math.PI / 180 : 0); // params.north: streets run true N-S / E-W
  // params.curve: the rows are planned on a straightened copy of the land and bent back, so the streets curve (see urban.js)
  const flatBox = params.curve ? polysBBox([rotPoly(S0, th)]) : null; let bend = flatBox ? makeBend(flatBox[0], flatBox[2], params.curve) : null;
  const fw = (p) => (bend ? bend.flat(rotPoly(p, th)) : rotPoly(p, th)), bk = (p) => rotPoly(bend ? bend.bend(p) : p, -th);
  const fwPt = (q) => { const r = rotPt(q, th); return bend ? [r[0], r[1] - bend.at(r[0])] : r; }, bkPt = (q) => rotPt(bend ? [q[0], q[1] + bend.at(q[0])] : q, -th);
  let S = fw(S0), [x0, y0, x1, y1] = polysBBox([S]);
  let gate = fwPt(entry.xy); const gn = rotPt([entry.normal[0], entry.normal[1]], th);
  const gateOnSide = Math.abs(gn[0]) > Math.abs(gn[1]); // gate on a left / right edge: the entry road is a street, else a cross street
  // where a state sizes a street by its whole run (not from the next wider road), streets and cross streets are made wide enough for the colony's own length
  const bySpan = (w, span) => (P.lenFromWider || brief.roads?.auto !== true ? w : Math.max(w, reqRoadWidth(P.roadByLen, span)));
  let wMain = bySpan(+brief.roads?.main || 12, Math.max(x1 - x0, y1 - y0)), wStreet = bySpan(+brief.roads?.street || 9, x1 - x0), wCross = bySpan(+brief.roads?.lane || 9, y1 - y0);
  if (bend) { wMain *= bend.widen; wStreet *= bend.widen; wCross *= bend.widen; }
  const avgW = types.reduce((s, t) => s + t.share * t.w, 0) / 100;
  const Lc = Math.max(150, (brief.options?.runPlots || 12) * avgW * 2.4) * (params.lbScale || 1.0); // cross street pitch (block length)
  const wantRows = []; // type deficits: area share targets
  const used = Object.fromEntries(types.map(t => [t.id, 0]));
  // typePerm rotates (and with an odd value also reverses) the order in which plot types are taken, so two variants put different plot sizes in different bands
  const tOrder = (() => { const k = params.typePerm || 0, n = types.length, r = types.map((_, i) => types[(i + k) % n]); return k % 2 ? r.reverse() : r; })();
  // The share rule (largest deficit first) fixes WHICH sizes are used how often; typePerm only changes the ORDER of the first bands: the first sizes in tOrder get a head start that fades after a few blocks, so the shares still come out right
  let picks = 0;
  const pickType = (maxD) => {
    const tot = Object.values(used).reduce((s, v) => s + v, 0) || 1, fade = Math.pow(0.7, picks++);
    const key = (t) => used[t.id] / tot - t.share / 100 - (params.typeBias?.[t.id] || 0) - (params.typePerm ? (tOrder.length - tOrder.indexOf(t)) * 0.09 * fade : 0);
    return tOrder.filter(t => !maxD || t.d <= maxD * 1.2).sort((a, b) => key(a) - key(b))[0] || types[0];
  };

  const pickTypeOf = (set) => { const tot = Object.values(used).reduce((s, v) => s + v, 0) || 1; return set.slice().sort((a, b) => (used[a.id] / tot - a.share / 100 - (params.typeBias?.[a.id] || 0)) - (used[b.id] / tot - b.share / 100 - (params.typeBias?.[b.id] || 0)))[0]; };
  const dAvg0 = types.reduce((q, t) => q + t.share * t.d, 0) / 100;
  // ---- horizontal streets: blocks of two rows, pitch fitted to the site height so the last block is not a sliver
  // params.round: a circular core first (urban.js): the streets above, below and through it are set by the circle, the rest of the colony is laid outwards from them
  let core = null;
  if (params.round) {
    if (params.swing !== false) { wMain *= SWING_WIDEN; wStreet *= SWING_WIDEN; wCross *= SWING_WIDEN; }
    const take = () => { const t = pickType(); used[t.id] += 2 * t.w * t.d; return t; }, a = [take(), take()], b = [take(), take()], ring = [take(), take()].sort((p, q) => p.d - q.d);
    const D = (r) => r[0].d + r[1].d, wAxis = gateOnSide ? wMain : wStreet;
    const size = (axis) => axis / 2 + D(a) + wStreet + D(b) + wStreet / 2, mainShift = (wMain - wStreet) / 2;
    let spot = findCircleSite({ site: S, rho: size(wAxis), reach: size(wAxis) + wStreet / 2, gate, gateOnSide, mainShift, alt: params.round === 2 ? 1 : 0 });
    if (!spot) return null; // no room for a whole circle on this land
    const axis = spot.gateStreet === 0 ? wMain : wStreet, rho = size(axis), re = rho - wStreet / 2, { cx: ccx, cy: ccy } = spot;
    if (params.swing !== false) { bend = makeSwing(x0, x1, ccx, re + wStreet, S, gateOnSide ? (gate[0] < ccx ? -1 : 1) : 0); S = fw(S0); [x0, y0, x1, y1] = polysBBox([S]); gate = fwPt(entry.xy); }
    const onAxis = !gateOnSide && Math.abs(ccx - gate[0]) < 0.1, toward = gateOnSide ? (gate[0] < ccx ? 2 : 0) : (gate[1] < ccy ? 3 : 1);
    const radials = [wStreet, wStreet, wStreet, wStreet]; if (spot.gateStreet === 0 || onAxis) radials[toward] = wMain;
    core = { cx: ccx, cy: ccy, rho, re, axis, a, b, gateStreet: spot.gateStreet, onAxis, box: rect(ccx - re, ccy - re, ccx + re, ccy + re), ...circleCore({ c: [ccx, ccy], re, w: wStreet, inner: ring[1], outer: ring[0], radials, minW: lim.minW, half: re }) };
  }
  // params.boulevard: the entry street becomes two carriageways with a long garden between them, so the plots on both sides look onto it
  const lane2 = params.boulevard && gateOnSide && !core ? Math.max(wStreet, bySpan(+brief.roads?.street || 9, x1 - x0)) : 0, mall = lane2 ? Math.max(12, Math.min(22, 0.06 * siteArea / (x1 - x0))) : 0;
  if (params.boulevard && !lane2) return null; // the entry road runs the other way here: the turned plan offers it
  const yAnchor = core ? core.cy : gateOnSide ? gate[1] : (params.fromTop ? y1 - dAvg0 * 1.0 - wStreet / 2 - (params.phase || 0) : y0 + dAvg0 * 1.0 + wStreet / 2 + (params.phase || 0)); // fromTop: the grid starts at the top edge, so the unavoidable remainder band ends up at the bottom
  const streets = [core ? { yc: yAnchor, w: core.axis, main: core.gateStreet === 0 } : { yc: yAnchor, w: mall ? 2 * lane2 + mall : gateOnSide ? wMain : wStreet, main: gateOnSide }]; // centre lines
  const blocks = []; // { ya, yb, tl, tu, k }
  const dAvg = types.reduce((q, t) => q + t.share * t.d, 0) / 100;
  const lay = (dir, from = null) => { // dir +1 up, -1 down from the anchor street (or from the edge of the last street round a circle)
    let edge = from ?? yAnchor + dir * streets[0].w / 2; const limit = dir > 0 ? y1 : y0;
    const rem = dir > 0 ? limit - edge : edge - limit; if (rem < 0.5 * dAvg) return;
    // n double blocks (each followed by a street) and then ONE single row that backs onto the boundary: pick n so the rows keep their depth within about +-20 %
    let best = null;
    for (let n = 0; n <= 14; n++) { const k = (rem - n * wStreet) / (dAvg * (2 * n + 1)); if (k < 0.985) break; if (k > 1.4) continue; const score = Math.abs(Math.log(k)); if (!best || score < best.score) best = { n, k, score }; }
    if (!best) return;
    const n = best.n, k = Math.min(best.k, params.kMax || 1.08); let e = edge; // rows keep their designed depth: the slack goes to the last row's back garden, not into every plot
    for (let g = 0; g <= n; g++) {
      const single = g === n;
      const tl = pickType(), tu = single ? null : pickType();
      const dl = tl.d * k, du = tu ? tu.d * k : 0, depth = dl + du;
      blocks.push({ ya: dir > 0 ? e : e - depth, yb: dir > 0 ? e + depth : e, tl, tu: tu || tl, dl, du, last: single });
      used[tl.id] += tl.w * dl; if (tu) used[tu.id] += tu.w * du;
      if (!single) { streets.push({ yc: dir > 0 ? e + depth + wStreet / 2 : e - depth - wStreet / 2, w: wStreet }); e = dir > 0 ? e + depth + wStreet : e - depth - wStreet; }
    }
  };
  if (core) for (const dir of [1, -1]) {
    let e = yAnchor + dir * core.axis / 2;
    [core.a, core.b].forEach((pair, i) => {
      const [near, far] = pair, depth = near.d + far.d, [tl, tu] = dir > 0 ? [near, far] : [far, near], w = i === 1 && core.gateStreet === dir ? wMain : wStreet;
      blocks.push({ ya: dir > 0 ? e : e - depth, yb: dir > 0 ? e + depth : e, tl, tu, dl: tl.d, du: tu.d, last: false }); e += dir * depth;
      streets.push({ yc: e + dir * w / 2, w, main: w === wMain && core.gateStreet === dir }); e += dir * w;
    });
    lay(dir, e);
  } else { lay(+1); lay(-1); }
  blocks.sort((a, b) => a.ya - b.ya);

  // ---- cross streets (vertical), evenly spaced so every block has the same length; the entry road is one of them when the gate is on a top / bottom edge
  const W = x1 - x0; const nb = Math.max(1, Math.round(W / Math.max(40, Lc)));
  const cx = []; // centre x
  if (core) { // the two cross streets beside the circle, the entry road, and more only where a stretch beside the circle is long
    const r = core.rho; cx.push({ xc: core.cx - core.re - wCross / 2, w: wCross }, { xc: core.cx + core.re + wCross / 2, w: wCross });
    if (!gateOnSide) cx.push({ xc: gate[0], w: wMain, main: true });
    for (const [from, to] of [[x0, core.cx - r], [core.cx + r, x1]]) { const n = Math.max(1, Math.round((to - from) / Math.max(40, Lc * 0.8))); for (let i = 1; i < n; i++) { const xc = from + (to - from) * i / n; if (!cx.some(c => Math.abs(c.xc - xc) < 36)) cx.push({ xc, w: wCross }); } }
  } else if (!gateOnSide) {
    cx.push({ xc: gate[0], w: wMain, main: true });
    for (const dir of [1, -1]) { let x = gate[0] + dir * (wMain / 2); for (;;) { const bay = W / nb; const nx = x + dir * (bay); if (dir > 0 ? nx > x1 - 18 : nx < x0 + 18) break; cx.push({ xc: nx + dir * wCross / 2 * 0, w: wCross }); x = nx; } }
  } else {
    // the entry street runs along x: the other streets only join the network through cross streets, so there are always at least two bays (one cross street)
    const nbS = Math.max(2, nb);
    for (let i = 1; i < nbS; i++) cx.push({ xc: x0 + (W * i) / nbS + (params.shiftX || 0), w: wCross });
  }
  // the road set for one choice of cross streets: every street clipped to the site, opened so none pinches out, and a piece cut off from the network is not a road
  const mkRoads = (cxs) => {
    const h = streets.map(s => ({ kind: s.main ? 'main' : 'street', width: s.w, polys: inter([S], [rect(x0 - 5, s.yc - s.w / 2, x1 + 5, s.yc + s.w / 2)]) }));
    const v = cxs.map(c => ({ kind: c.main ? 'main' : 'lane', width: c.w, polys: inter([S], [rect(c.xc - c.w / 2, y0 - 5, c.xc + c.w / 2, y1 + 5)]) }));
    for (const r of [...h, ...v]) { const e = r.width / 2 - 0.2; r.polys = r.polys.flatMap(p => { const a = offset([p], -e); return a.length ? offset(a, e) : []; }).filter(p => polyArea(p) > 20); } // opening: a road never pinches out against a slanted boundary
    if (core) { for (const r of [...h, ...v]) r.polys = diff(r.polys, [core.box]).filter(p => polyArea(p) > (r.kind === 'main' ? 20 : 2 * r.width * r.width)); v.push(...core.roads.map(r => ({ ...r, polys: r.polys.slice() }))); } // inside the circle's block only its own round roads
    const comps = U([...h, ...v].flatMap(r => r.polys)); if (comps.length > 1) { const big = largest(comps); for (const r of [...h, ...v]) r.polys = r.polys.filter(p => interArea([p], [big]) > 0.5 * polyArea(p)); }
    return { h, v, area: U([...h, ...v].flatMap(r => r.polys)).reduce((t, p) => t + polyArea(p), 0) };
  };
  let roadSet = mkRoads(cx);
  if (gateOnSide && !params.shiftX && !core) {
    // a concave boundary can leave the entry street (or others) out of reach of the one cross street: try other cross street positions and keep the one that joins the most road
    const base = cx.map(c => c.xc);
    for (const f of [-0.12, 0.12, -0.25, 0.25, -0.38, 0.38]) { const alt = mkRoads(cx.map((c, i) => ({ ...c, xc: base[i] + f * W }))); if (alt.area > roadSet.area * 1.04) { roadSet = alt; cx.forEach((c, i) => { c.xc = base[i] + f * W; }); } }
  }
  // Land no street comes near is wasted: a part of the site that the boundary (or the single cross street) cut off from the network
  // is joined back by one more cross street, as long as that opens clearly more land than the street itself takes.
  const reachD = dAvg * 1.15;
  const served = (set) => { const r = U([...set.h, ...set.v].flatMap(q => q.polys)); return r.length ? interArea(offset(r, reachD), [S]) - set.area : 0; };
  for (let more = 0, have = served(roadSet); more < 2 && have < 0.93 * (siteArea - roadSet.area); more++) {
    let pick = null;
    for (let f = 0.08; f < 0.95; f += 0.06) {
      const c = { xc: x0 + W * f, w: wCross }; if (cx.some(q => Math.abs(q.xc - c.xc) < 36)) continue;
      const set = mkRoads([...cx, c]), v = served(set);
      if (v > have + Math.max(Math.min(1200, 0.06 * siteArea), 0.025 * siteArea) && (!pick || v > pick.v)) pick = { c, set, v };
    }
    if (!pick) break;
    cx.push(pick.c); roadSet = pick.set; have = pick.v;
  }
  const hRoads = roadSet.h, vRoads = roadSet.v;
  const mallGreens = [];
  if (mall) { // the long garden: open at every cross street, clear of the gate and of the far end so cars can turn
    const yc = streets[0].yc, h = mall / 2 + lane2, gateBox = rect(gate[0] - 27, yc - h - 1, gate[0] + 27, yc + h + 1), up = (d) => ({ outer: S.outer.map(([x, y]) => [x, y + d]), holes: S.holes.map(r => r.map(([x, y]) => [x, y + d])) });
    const full = inter(inter([S], [up(h)]), [up(-h)]); // only where both carriageways have their whole width beside it
    for (const q of diff(inter(inter(full, [rect(x0, yc - mall / 2, x1, yc + mall / 2)]), offset([S], -lane2)), [...vRoads.flatMap(r => r.polys), rect(gate[0] - 34, yc - h, gate[0] + 34, yc + h)])) mallGreens.push(...offset(offset([q], -2), 2).filter(p => polyArea(p) > 150));
    if (!mallGreens.length) return null;
    vRoads.push({ kind: 'main', width: wMain, polys: inter(hRoads[0].polys, [gateBox]) }); // the forecourt behind the gate
    hRoads[0].polys = diff(hRoads[0].polys, [...mallGreens, gateBox]); hRoads[0].width = lane2;
  }
  let roadAll = U([...hRoads, ...vRoads].flatMap(r => r.polys));

  // ---- cells: block strip minus cross streets
  const cells = []; // { poly, ya, yb, blk }
  for (const b of blocks) {
    const strip = inter([S], [rect(x0 - 5, b.ya, x1 + 5, b.yb)]);
    for (const c of diff(strip, core ? [...roadAll, core.box] : roadAll)) if (polyArea(c) > 20) cells.push({ poly: c, blk: b, ya: b.ya, yb: b.yb, bb: bbox(c.outer) });
  }
  const need = (a) => a.area ?? (a.pct != null ? a.pct / 100 * siteArea : 0);
  const C0 = (() => { const c = ringCentroid(S.outer); return c; })();
  const amen = []; let nid = 0;
  const cellCentre = (c) => [(c.bb[0] + c.bb[2]) / 2, (c.ya + c.yb) / 2];
  const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const takenRects = [];
  // carve a column of a cell: full block height, width = area / height, from the left or the right end
  const carve = (cell, area, fromRight, oneRow = false) => {
    const bbc = bbox(cell.poly.outer), h = Math.max(...cell.poly.outer.map(p => p[1])) - Math.min(...cell.poly.outer.map(p => p[1]));
    const sb = streets.some(q => Math.abs(q.yc + q.w / 2 - cell.ya) < 0.5), top = oneRow && !sb, yLo = top ? cell.yb - cell.blk.dl : cell.ya, yTop = oneRow ? (top ? cell.yb : cell.ya + cell.blk.dl) : cell.yb, hh = yTop - yLo; let wcol = area / hh;
    const len = bbc[2] - bbc[0]; wcol = Math.min(len, Math.max(wcol, 6));
    if (len - wcol < 7 && len - wcol > 0 && !oneRow) wcol = len; // a sliver of less than 7 m would be left: take the whole cell
    const r = fromRight ? rect(bbc[2] - wcol, yLo, bbc[2] + 0.01, yTop) : rect(bbc[0] - 0.01, yLo, bbc[0] + wcol, yTop);
    const piece = inter([cell.poly], [r]); if (!piece.length) return null;
    const pp = largest(piece);
    const remains = diff([cell.poly], [r]).filter(p => polyArea(p) > 0.5).sort((a, b) => polyArea(b) - polyArea(a));
    cell.poly = remains[0] || { outer: [[0, 0], [0, 0], [0, 0]], holes: [] };
    // A clipped cell can split at a boundary notch. Keep the other buildable
    // pieces as cells; otherwise they silently become leftover green later.
    for (const p of remains.slice(1)) if (polyArea(p) > 60) cells.push({ poly: p, blk: cell.blk, ya: cell.ya, yb: cell.yb, bb: bbox(p.outer) });
    if (polyArea(cell.poly) < 30) cell.poly = { outer: [[0, 0], [0, 0], [0, 0]], holes: [] };
    return pp;
  };
  const live = () => cells.filter(c => polyArea(c.poly) > 60);
  const placeIn = (kind, name, area, prefer, extra, frac) => { // prefer(cell) -> score, lower = better; frac: the cut must reach this share of the wanted area (a cell clipped by the boundary gives a smaller piece)
    let cs = live().filter(c => (c.yb - c.ya) * Math.max(c.bb[2] - c.bb[0], 0) >= area * 0.9); if (extra.avoid) { const ok = cs.filter(c => !extra.avoid(c)); if (ok.length) cs = ok; } // avoid: cells this amenity must not use (kept only if nothing else is left)
    // an amenity is cut from one END of a cell, so it is judged where that column will stand, not by the middle of the (long) cell
    const colAt = (c, fr) => { const w = Math.min(c.bb[2] - c.bb[0], Math.max(area / Math.max(1, c.yb - c.ya), 6)); return { ...c, bb: fr ? [c.bb[2] - w, c.bb[1], c.bb[2], c.bb[3]] : [c.bb[0], c.bb[1], c.bb[0] + w, c.bb[3]] }; };
    const sc = new Map(), endR = new Map(); for (const c of cs) { const l = prefer(colAt(c, false)), r = prefer(colAt(c, true)); sc.set(c, Math.min(l, r)); endR.set(c, r < l); } cs.sort((a, b) => sc.get(a) - sc.get(b)); // the cut is made at whichever end of the cell suits the amenity better
    for (const c of cs) {
      const fromRight = endR.get(c);
      const keep = c.poly, beforeCells = cells.length, poly = carve(c, area, fromRight, extra.oneRow ?? (area < 520 && kind !== 'park')); if (!poly) continue;
      if (frac && polyArea(poly) < area * frac) { c.poly = keep; cells.length = beforeCells; continue; }
      if (kind !== 'park' && interArea(offset([poly], 0.9), roadAll) < 2) { c.poly = keep; cells.length = beforeCells; continue; } // every amenity must touch a road
      c.bb = bbox(c.poly.outer);
      const { oneRow: _o, avoid: _av, ...ex2 } = extra; amen.push({ id: kind + '-' + (++nid), kind, name, area: R(polyArea(poly), 1), polygon: poly, ...ex2 }); return amen[amen.length - 1];
    }
    return null;
  };
  const place = (kind, name, area, prefer, extra = {}) => placeIn(kind, name, area, prefer, extra, 0.88) || placeIn(kind, name, area, prefer, extra, 0);
  const toGate = (c) => dist2(cellCentre(c), gate), toC = (c) => dist2(cellCentre(c), C0), toEdge = (c) => -dist2(cellCentre(c), C0), farGate = (c) => -dist2(cellCentre(c), gate);
  const list = (() => { const seen = {}, o = []; for (const a of brief.amenities) { if (!(need(a) > 0 || a.count)) continue; if (['kids', 'substation', 'utility', 'ews', 'community', 'clubhouse', 'commercial'].includes(a.kind)) { const key = a.name.replace(/ (\d+) \d+$/, ' $1'), g = seen[a.kind]; if (g) { if (!g.keys.has(key)) { g.keys.add(key); g.n++; } continue; } const e = { ...a, n: 1, keys: new Set([key]) }; seen[a.kind] = e; o.push(e); } else o.push({ ...a, n: Math.max(1, a.count || 1) }); } for (const e of o) if (e.n === 1 && e.count > 1) e.n = e.count; return o; })();
  let parkNeed = (params.bow ? 0.006 * siteArea : 0) + Math.max(list.filter(a => a.kind === 'park').reduce((s, a) => s + need(a), 0), ((brief.greenMinPct || 10) + 1) / 100 * siteArea - list.filter(a => a.kind === 'kids' || a.kind === 'sports').reduce((s, a) => s + need(a) * (a.n || 1), 0),
    // a cap on saleable land (under two thirds) is met with more garden: roads take about 24 % here, the other amenities what they ask for
    P.saleableMax < 66 ? (0.77 - P.saleableMax / 100) * siteArea - list.filter(a => a.kind !== 'park').reduce((s, a) => s + need(a) * (a.n || 1), 0) : 0); // play areas and courts are open space too: the garden only makes up the rest of the minimum (+1 % margin)
  mallGreens.forEach((q, i) => { amen.push({ id: 'park-' + (++nid), kind: 'park', name: 'Boulevard garden ' + (i + 1), area: R(polyArea(q), 1), polygon: q }); parkNeed -= polyArea(q); });
  if (core) { // the round garden, and the four corners beside the ring road: play areas first, then small gardens
    amen.push({ id: 'park-' + (++nid), kind: 'park', name: 'Central round garden', area: R(polyArea(core.garden), 1), polygon: core.garden }); parkNeed -= polyArea(core.garden);
    const kidsAsk = list.find(a => a.kind === 'kids');
    for (const q of core.corners.sort((p, r) => polyArea(r) - polyArea(p))) {
      const A = polyArea(q), kid = kidsAsk && kidsAsk.n > 0 && A >= 0.85 * need(kidsAsk) && amen.filter(a => a.kind === 'kids').length < 2;
      if (kid) { kidsAsk.n--; amen.push({ id: 'kids-' + (++nid), kind: 'kids', name: 'Kids play area ' + (amen.filter(a => a.kind === 'kids').length + 1), area: R(A, 1), polygon: q }); parkNeed -= Math.max(0, A - need(kidsAsk)); }
      else { amen.push({ id: 'park-' + (++nid), kind: 'park', name: 'Corner garden ' + (amen.filter(a => /^Corner/.test(a.name)).length + 1), area: R(A, 1), polygon: q }); parkNeed -= A; }
    }
  }
  const emptyP = { outer: [[0, 0], [0, 0], [0, 0]], holes: [] };
  // A big amenity takes the two blocks on either side of a street plus the street piece between them (the street ends against it), so that it
  // stays compact instead of becoming one long strip in a single block.
  const superBlock = (want, target, kind, name, extra = {}, maxW = 66) => {
    let best = null;
    for (const s of streets) {
      if (s.main) continue;
      const As = cells.filter(q => Math.abs(q.yb - (s.yc - s.w / 2)) < 0.5 && polyArea(q.poly) > 200), Bs = cells.filter(q => Math.abs(q.ya - (s.yc + s.w / 2)) < 0.5 && polyArea(q.poly) > 200);
      for (const a of As) for (const b of Bs) {
        const H = b.yb - a.ya, w = Math.max(30, Math.min(maxW, want / H)), ox0 = Math.max(a.bb[0], b.bb[0]), ox1 = Math.min(a.bb[2], b.bb[2]);
        if (ox1 - ox0 < w + 30) continue;
        // it stands against a cross street (one end of the two blocks), so the shortened street still joins the network on the other side
        for (const xc of [ox0 + w / 2, ox1 - w / 2]) {
          const r = rect(xc - w / 2, a.ya, xc + w / 2, b.yb);
          if (polyArea(largest(inter([S], [r]).concat([emptyP]))) < 0.97 * w * H) continue;
          const sc = Math.abs(s.yc - target[1]) + Math.abs(xc - target[0]) * 0.7; if (best && sc >= best.sc) continue;
          const hr0 = hRoads[streets.indexOf(s)], cut = hr0.polys.flatMap(p => diff([p], [r])).filter(p => polyArea(p) > 20); // the shortened street must still join the road system
          if (U([...hRoads.filter(q => q !== hr0), ...vRoads].flatMap(q => q.polys).concat(cut)).length === 1) best = { s, a, b, r, sc, cut };
        }
      }
    }
    if (!best) return null;
    const { s, a, b, r, cut } = best;
    hRoads[streets.indexOf(s)].polys = cut; roadAll = U([...hRoads, ...vRoads].flatMap(q => q.polys));
    const pl = largest(inter([S], [r]));
    for (const q of [a, b]) { const rest = diff([q.poly], [r]).filter(p => polyArea(p) > 30).sort((p1, p2) => polyArea(p2) - polyArea(p1)); q.poly = rest[0] || emptyP; q.bb = bbox(q.poly.outer); for (const p of rest.slice(1)) cells.push({ poly: p, blk: q.blk, ya: q.ya, yb: q.yb, bb: bbox(p.outer) }); }
    amen.push({ id: kind + '-' + (++nid), kind, name, area: R(polyArea(pl), 1), polygon: pl, ...extra });
    return amen[amen.length - 1];
  };
  // ---- siting rules. Vastu directions apply once the north angle is confirmed; the temple always stays easy to reach from the gate
  const vastuOn = !!brief.northConfirmed && brief.options?.preferEastFacing !== false;
  // params.siteGate: this is one neighbourhood of a bigger colony, and what counts is the way from the colony's own gate
  const mainGate = params.siteGate ? fwPt(params.siteGate.xy) : gate, farD = params.siteGate ? params.siteGate.far : Math.max(...S.outer.map(p => dist2(p, gate)));
  const reach = (p, lim) => { const d = dist2(p, mainGate); return d <= lim * farD ? p : [mainGate[0] + (p[0] - mainGate[0]) * lim * farD / d, mainGate[1] + (p[1] - mainGate[1]) * lim * farD / d]; };
  const zone = (kind, k = 0.62) => { // the point of the site, from its middle, in the preferred compass direction of this amenity
    if (!vastuOn || VASTU_BEARING[kind] == null) return null;
    const v = rotPt(bearingVector(VASTU_BEARING[kind], brief.northDeg || 0), th), r = Math.max(...S.outer.map(p => (p[0] - C0[0]) * v[0] + (p[1] - C0[1]) * v[1]));
    return [C0[0] + v[0] * r * k, C0[1] + v[1] * r * k];
  };
  const toPoint = (pt) => (c) => dist2(cellCentre(c), pt);
  const homes = samplePoints(S.outer, p => inPoly(p, S), 20);
  const greenPts = () => amen.filter(a => a.kind === 'park' || a.kind === 'kids').map(a => ringCentroid(a.polygon.outer));
  const coverPref = (c) => coverScore(homes, greenPts(), cellCentre(c)); // the cell that brings a green closest to the most people
  let hubArea = 0;
  if (styleKey === 'hub') { const h = superBlock(parkNeed * (params.hubShare || 0.85), zone('park', 0.3) || C0, 'park', 'Central park'); if (h) hubArea = h.area; }
  const pref = styleKey === 'edge' ? toGate : toC;
  // park cluster: park, kids play, sports courts, temple garden are columns side by side (merge pattern: they share one green)
  const kids = list.find(a => a.kind === 'kids'), sports = list.filter(a => a.kind === 'sports'), temple = list.find(a => a.kind === 'temple');
  const templeAlone = vastuOn || (params.templeAlone ?? (styleKey === 'spine' || styleKey === 'split'));
  const nPark = Math.max(1, params.parks || (styleKey === 'split' ? 2 : 1));
  const centres = nPark > 1 ? serviceCentres(homes, nPark) : null; // several gardens: each serves its own part of the colony
  let parkKidsArea = 0; for (const a of list) if (a.kind === 'kids') parkKidsArea += need(a) * (a.count > 1 ? a.count : 1);
  for (let i = 0; i < (core || mall ? (parkNeed > 250 ? 1 : 0) : nPark); i++) {
    const share = parkNeed / nPark, pivot = centres ? toPoint(centres[i]) : zone('park', 0.35) ? toPoint(zone('park', 0.35)) : (styleKey === 'spine' ? (c) => Math.abs(cellCentre(c)[1] - C0[1]) + (c.bb[0] - x0) * 0.02 : pref);
    // one cell column of the park cluster = full block height; extras (kids, courts, temple garden) are placed in the neighbouring columns of the same cell
    let remain = styleKey === 'hub' && hubArea ? Math.max(0, share - hubArea)   : Math.max(core || mall ? parkNeed : share, 600); for (let g = 0; g < 4 && remain > 250; g++) { const maxCell = Math.max(...live().map(q => (q.yb - q.ya) * (q.bb[2] - q.bb[0]))); const a = place('park', 'Garden ' + (amen.filter(x => x.kind === 'park').length + 1), Math.min(remain, maxCell * 0.85), pivot); if (!a) break; remain -= a.area; }
  }
  const adj = (ref, area, kind, name, extra = {}) => { // a column right next to an existing amenity (same block) so the two read as one green
    const rb = bbox(ref.polygon.outer); let rowCells = live().filter(c => c.ya <= (rb[1] + rb[3]) / 2 && c.yb >= (rb[1] + rb[3]) / 2); if (!rowCells.length) rowCells = live().filter(c => c.yb > rb[1] + 5 && c.ya < rb[3] - 5 && Math.min(Math.abs(c.bb[0] - rb[2]), Math.abs(c.bb[2] - rb[0])) < 1.5); const nextTo = rowCells.filter(c => Math.min(Math.abs(c.bb[0] - rb[2]), Math.abs(c.bb[2] - rb[0])) < 1.5);
    const c = (extra.towardGate && nextTo.length > 1 ? nextTo.sort((a, b) => dist2(cellCentre(a), gate) - dist2(cellCentre(b), gate)) : rowCells.sort((a, b) => Math.min(Math.abs(a.bb[0] - rb[2]), Math.abs(a.bb[2] - rb[0])) - Math.min(Math.abs(b.bb[0] - rb[2]), Math.abs(b.bb[2] - rb[0]))))[0];
    if (!c) return place(kind, name, area, toC, extra);
    const fromRight = Math.abs(c.bb[2] - rb[0]) < Math.abs(c.bb[0] - rb[2]);
    const keepP = c.poly, keepB = c.bb, beforeCells = cells.length, poly = carve(c, area, fromRight, area < 520 && kind !== 'park'); if (!poly) return place(kind, name, area, toC, extra);
    if (['temple', 'kids', 'sports'].includes(kind) && polyArea(poly) < area * 0.85) { c.poly = keepP; c.bb = keepB; cells.length = beforeCells; return place(kind, name, area, toC, extra); } // the next cell gave far less than asked: place it whole elsewhere
    c.bb = bbox(c.poly.outer); const a = { id: kind + '-' + (++nid), kind, name, area: R(polyArea(poly), 1), polygon: poly, ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'towardGate')) }; amen.push(a); return a;
  };
  const park0 = amen.find(a => a.kind === 'park');
  const anchorAm = park0 || { polygon: { outer: [C0, C0, C0] } };
  // one play area beside the main garden, the others where people are still far from a green (params.kids === 'together' keeps them all at the park)
  if (kids && !(core && kids.n < 1)) for (let i = 0; i < Math.max(1, kids.n || 1); i++) (params.kids !== 'together' && i ? place('kids', 'Kids play area ' + (amen.filter(a => a.kind === 'kids').length + 1), need(kids), coverPref) : adj(i && amen.find(a => a.kind === 'kids') ? amen.find(a => a.kind === 'kids') : anchorAm, need(kids), 'kids', 'Kids play area ' + (amen.filter(a => a.kind === 'kids').length + 1)));
  for (const s of sports) for (let i = 0; i < Math.max(1, s.n || 1); i++) { const a = adj(anchorAm, need(s), 'sports', s.name || 'Sports court'); if (a && !/multi/i.test(s.name || '')) { const bb2 = bbox(a.polygon.outer), L2 = Math.max(bb2[2] - bb2[0], bb2[3] - bb2[1]), S2 = Math.min(bb2[2] - bb2[0], bb2[3] - bb2[1]), fit = COURTS.filter(k => courtFootprint(k).long <= L2 + 0.5 && courtFootprint(k).short <= S2 + 0.5), asked = COURTS.find(k => (s.name || '').toLowerCase().includes(k.id)), free = fit.filter(k => !amen.some(x => x.sport === k.id)), c = asked || free[(params.court || 0) % Math.max(1, free.length)] || pickCourt(L2, S2); a.sport = c.id; a.name = c.name; } }
  // a temple is easy to reach: in its Vastu direction (north-east) when north is confirmed, else where this design option puts it; never in a far corner
  if (temple) {
    const xr = [x0, x1].map(x => C0[0] + (x - C0[0]) * 0.55), midway = [gate[0] + (C0[0] - gate[0]) * 0.5, gate[1] + (C0[1] - gate[1]) * 0.5];
    const spot = reach(zone('temple') || (params.templeAt === 'centre' ? C0 : params.templeAt === 'left' ? [xr[0], C0[1]] : params.templeAt === 'right' ? [xr[1], C0[1]] : midway), 0.62);
    if (templeAlone) place('temple', 'Temple', need(temple), toPoint(spot));
    else { // the temple garden joins the park only when that puts it on the gate side of the colony; at the far end of a park it would be hard to reach
      const snap = cells.map(c => [c, c.poly, c.bb]), nA = amen.length, nId = nid, a = adj(anchorAm, need(temple), 'temple', 'Temple garden', { towardGate: true });
      if (a && a.kind === 'temple' && dist2(ringCentroid(a.polygon.outer), gate) > dist2(C0, gate) * 1.05) { cells.length = snap.length; for (const [c, p, b] of snap) { c.poly = p; c.bb = b; } amen.length = nA; nid = nId; place('temple', 'Temple', need(temple), toPoint(spot)); }
    }
  }
  const rest = list.filter(a => !['park', 'kids', 'sports', 'temple'].includes(a.kind));
  const subs = [];
  for (const a of rest) {
    const u = ['utility', 'substation', 'ews'].includes(a.kind);
    for (let i = 0; i < Math.max(1, a.n || 1); i++) {
      const away = subs.length ? (c) => -Math.min(...subs.map(s => dist2(cellCentre(c), ringCentroid(s.polygon.outer)))) : farGate;
      const t = amen.find(x => x.kind === 'temple');
      const own = a.kind === 'custom', where = own ? (a.place && a.place !== 'any' ? a.place : catalogueOf(a.name)?.place || 'centre') : null;
      const vz = own || (a.kind === 'substation' && i) || subs.some(z => z.kind === a.kind) ? null : zone(a.kind); // the first of each service takes the Vastu direction, further ones spread out
      const base = u ? (vz ? toPoint(vz) : away) : own ? (where === 'entry' ? toGate : where === 'far' ? farGate : where === 'edge' ? toEdge : toC) : vz ? toPoint(vz) : (a.kind === 'clubhouse' || a.kind === 'commercial' ? toGate : toC);
      const prefer = u && t ? (c) => (dist2(cellCentre(c), ringCentroid(t.polygon.outer)) < 90 ? 1e6 : 0) + base(c) : base;
      const nm = (a.kind === 'custom' ? a.name : a.name.replace(/\s*\d+$/, '')) + (a.n > 1 ? ' ' + (i + 1) : '');
      let am = null;
      if (u && a.kind !== 'ews') { // services stand at the edge of a green (park, play area, court): then at most one side of the compound meets plots, not three
        const gs = amen.filter(x => ['park', 'kids', 'sports'].includes(x.kind) && !(t && dist2(ringCentroid(x.polygon.outer), ringCentroid(t.polygon.outer)) < 90)).sort((p, q) => (subs.length ? Math.min(...subs.map(z => dist2(ringCentroid(q.polygon.outer), ringCentroid(z.polygon.outer)))) - Math.min(...subs.map(z => dist2(ringCentroid(p.polygon.outer), ringCentroid(z.polygon.outer)))) : dist2(ringCentroid(q.polygon.outer), gate) - dist2(ringCentroid(p.polygon.outer), gate)));
        if (vz) { gs.splice(0, gs.length, ...gs.filter(g => dist2(ringCentroid(g.polygon.outer), vz) < 90)); gs.sort((p, q) => dist2(ringCentroid(p.polygon.outer), vz) - dist2(ringCentroid(q.polygon.outer), vz)); }
        for (const g of gs.filter(g => !subs.some(z => dist2(ringCentroid(g.polygon.outer), ringCentroid(z.polygon.outer)) < 70))) { const before = amen.length, snapS = cells.map(q => [q, q.poly, q.bb]), nidS = nid; const r = adj(g, need(a), a.kind, nm); if (r && amen.length > before && r.area >= need(a) * 0.85 && !(t && dist2(ringCentroid(r.polygon.outer), ringCentroid(t.polygon.outer)) < 75) && !subs.some(z => dist2(ringCentroid(r.polygon.outer), ringCentroid(z.polygon.outer)) < 70) && interArea(offset([r.polygon], 0.9), roadAll) >= 2) { am = r; break; } if (amen.length > before) { cells.length = snapS.length; for (const [q, p, b] of snapS) { q.poly = p; q.bb = b; } amen.length = before; nid = nidS; } }
      }
      if (!am && own) { // bigger than 2.2 block depths long: two blocks across a street; "park" amenities stand beside a garden
        const depth = dAvg0 * 2;
        if (need(a) > 2.2 * depth * depth) for (const part of [1, 0.87]) am = am || superBlock(need(a) * part, where === 'entry' ? gate : where === 'far' ? [2 * C0[0] - gate[0], 2 * C0[1] - gate[1]] : C0, a.kind, nm, {}, 90);
        else if (where === 'park' && park0) am = adj(park0, need(a), a.kind, nm);
      }
      if (!am) am = place(a.kind, nm, need(a), prefer, u ? { avoid: (c) => (t && dist2(cellCentre(c), ringCentroid(t.polygon.outer)) < 75) || subs.some(z => dist2(cellCentre(c), ringCentroid(z.polygon.outer)) < 70) } : {});
      for (const part of [0.7, 0.45, 0.3]) if (!am && own) am = place(a.kind, nm, need(a) * part, prefer); // a smaller one beats a missing one; the layout says so in its warnings
      if (am && u) subs.push(am);
    }
  }

  // ---- plots: every cell, two rows. Rows are spread exactly over the row length.
  const plots = core ? core.plots.slice() : []; const leftovers = [];
  const rowsOf = (cell) => {
    const b = cell.blk; const out = [];
    if (b.du) { out.push({ ya: b.ya, yb: b.ya + b.dl, face: -1, t: b.tl }); out.push({ ya: b.yb - b.du, yb: b.yb, face: +1, t: b.tu }); }
    else out.push({ ya: b.ya, yb: b.yb, face: -1, t: b.tl });
    // the block is cut when an amenity column took a full height; rows are always full block height here
    if (b.ya < y0 + 0.01 || false) { /* bottom block: its lower row faces the street above when the street is above */ }
    return out;
  };
  const poly0 = { outer: [[0, 0], [0, 0], [0, 0]], holes: [] };
  const packPoly = (P, row, b) => {
        if (polyArea(P) < 25) return;
        const bb2 = bbox(P.outer); let xa = bb2[0], xb = bb2[2], w = row.t.w, d = row.yb - row.ya;
        for (let it = 0; it < 4; it++) {
          const len = xb - xa, n0 = Math.max(1, Math.floor((len + 0.05) / w)), n = n0 === 1 && len >= 1.8 * w && len / 2 >= lim.minW + 0.25 ? 2 : n0, wn = len / n; // spread exactly; a stretch of 1.8 to 2 plot widths becomes two slightly narrower plots (above the legal frontage), not one double-width plot
          if (wn < w * 0.8 && n > 1) { /* plots would be narrower than asked: use one fewer */ }
          const cols = Array.from({ length: n }, (_, i) => rect(xa + i * wn, row.ya, xa + (i + 1) * wn, row.yb));
          const cut = cols.map(c => { const q = inter([P], [c]); return q.length ? largest(q) : null; });
          const ok = (q, c) => q && polyArea(q) >= Math.max(lim.minA * 0.9, 0.55 * wn * d) && (bbox(q.outer)[2] - bbox(q.outer)[0]) >= Math.max(lim.minW * 0.9, 0.5 * wn) && (bbox(q.outer)[3] - bbox(q.outer)[1]) >= Math.max(lim.minW + 0.5, 0.62 * d);
          if (!ok(cut[0], cols[0]) && n > 1) { xa += wn; continue; }
          if (!ok(cut[n - 1], cols[n - 1]) && n > 1) { xb -= wn; continue; }
          cut.forEach((q, i) => {
            if (!q) return; if (!ok(q, cols[i])) { leftovers.push(q); return; }
            { const qb = bbox(q.outer), probe = row.face < 0 ? rect(qb[0], row.ya - 1.0, qb[2], row.ya - 0.15) : rect(qb[0], row.yb + 0.15, qb[2], row.yb + 1.0); if (interArea([probe], roadAll) < 0.6 * polyArea(probe)) { leftovers.push(q); return; } } // no street in front of it: not a plot
            const outer = q.outer.map(p => [R(p[0]), R(p[1])]);
            plots.push({ poly: { outer, holes: [] }, t: row.t, w: wn, d, face: row.face, row, bbk: b });
          });
          break;
        }
  };
  for (const cell of cells) {
    if (polyArea(cell.poly) < 60) continue;
    const b = cell.blk;
    // a block at the end of the site (a street only on one side): its single row faces that street
    let rows = rowsOf(cell);
    const streetBelow = streets.some(s => Math.abs(s.yc + s.w / 2 - b.ya) < 0.5), streetAbove = streets.some(s => Math.abs(s.yc - s.w / 2 - b.yb) < 0.5);
    if (!b.du) { rows = [{ ya: b.ya, yb: b.yb, face: streetBelow ? -1 : +1, t: b.tl }]; }
    else if (!streetBelow && streetAbove) rows = [{ ya: b.ya, yb: b.ya + b.dl, face: +1, t: b.tl }, { ya: b.yb - b.du, yb: b.yb, face: +1, t: b.tu }];
    for (const row of rows) {
      const strip = inter([cell.poly], [rect(x0 - 5, row.ya, x1 + 5, row.yb)]); // the row of this cell
      for (const P of strip) packPoly(P, row, b);
    }
    void poly0; void cell;
  }
  // ---- infill blocks: a big piece of land that no row reached (a gap where the plots got shallower, a wide notch) gets its own street and two plot rows, never a big green leftover
  if (!params.noInfillBlocks) for (let pass = 0; pass < 2; pass++) {
    const occ = U([...[...hRoads, ...vRoads].flatMap(r => r.polys), ...amen.map(a => a.polygon), ...plots.map(p => p.poly)]);
    const big = diff([S], occ).filter(q => polyArea(q) > 700).sort((a, b) => polyArea(b) - polyArea(a));
    for (const q of big) {
      const qb = bbox(q.outer), W = 9, fit = types.filter(x => qb[3] - qb[1] >= 2 * x.d + W - 1.5), t = fit.length ? pickTypeOf(fit) : pickType(), d = t.d; // the plot type that is most behind its share among those that fit two rows and a street into this piece
      if (qb[3] - qb[1] < 2 * d + W - 1.5 || qb[2] - qb[0] < 3 * t.w) continue;
      if (interArea(offset([q], 1.0), roadAll) / 1.0 < 14) continue; // the land must touch the street network
      // try several start offsets so the new street ends on an existing road; keep the first block that joins the network and gives plots.
      // When no offset joins the network (the land only touches it along one side), a connecting lane through the piece is tried: it carries the new streets back to the existing road
      let placed = false;
      for (const cn of qb[2] - qb[0] >= 4 * t.w + W ? [null, 0.5, 0.25, 0.75] : [null]) for (const shift of placed ? [] : [0, 3, 6, 9, 12, 15, 18, 21, -3, -6]) {
        const made = [], rows = [], mk = (ya, yb, face) => rows.push({ ya, yb, face, t });
        let y = qb[1] + Math.max(0, shift); if (shift < 0) y = qb[1];
        if (shift > 0 && shift < d) { y = qb[1]; made.push([y + shift, y + shift + W]); y += shift + W; } else mk(y, y + d, +1), y += d;
        if (shift > 0 && shift < d) mk(y, y + d, -1), y += d;
        while (qb[3] - y >= W + d - 0.5) { made.push([y, y + W]); y += W; mk(y, y + d, -1); y += d; if (qb[3] - y >= W + d + d - 0.5) { mk(y, y + d, +1); y += d; } else break; }
        if (!made.length) continue;
        const stPolys = made.flatMap(([a0, b0]) => inter([q], [rect(qb[0] - 1, a0, qb[2] + 1, b0)])).flatMap(p => { const e0 = W / 2 - 0.2, o = offset([p], -e0); return o.length ? offset(o, e0) : []; }).filter(p => polyArea(p) > 20); // opening: no pinched-out ends
        const conn = cn == null ? [] : inter([q], [rect(qb[0] + cn * (qb[2] - qb[0]) - W / 2, qb[1] - 1, qb[0] + cn * (qb[2] - qb[0]) + W / 2, qb[3] + 1)]).flatMap(p => { const e0 = W / 2 - 0.2, o = offset([p], -e0); return o.length ? offset(o, e0) : []; }).filter(p => polyArea(p) > 20);
        hRoads.push({ kind: 'street', width: W, polys: [...stPolys, ...conn] }); roadAll = U([...hRoads, ...vRoads].flatMap(r => r.polys));
        const fake = { ya: qb[1], yb: qb[3], dl: d, du: 0, tl: t, tu: t }, before = plots.length, lBefore = leftovers.length;
        for (const row of rows) for (const P of diff(inter([q], [rect(qb[0] - 1, row.ya, qb[2] + 1, row.yb)]), conn)) packPoly(P, row, fake);
        const one = U([...hRoads, ...vRoads].flatMap(r => r.polys)).length === 1; // the new street must join the road system, else the block is taken back
        if (plots.length - before >= 4 && one) { placed = true; for (const p of plots.slice(before)) used[p.t.id] += p.t.w * p.d; break; }
        plots.length = before; leftovers.length = lBefore; hRoads.pop(); roadAll = U([...hRoads, ...vRoads].flatMap(r => r.polys));
      }
    }
  }
  // ---- infill: wide leftover land that touches a street gets its own row of plots (instead of becoming a big green strip)
  for (let pass = 0; pass < 3; pass++) {
    const roadNow = U([...hRoads, ...vRoads].flatMap(r => r.polys));
    const rest0 = diff([S], U([...roadNow, ...amen.map(a => a.polygon), ...plots.map(p => p.poly)])).filter(q => polyArea(q) > 120);
    for (const q of rest0) {
      const qb = bbox(q.outer), fit = types.filter(t => t.d <= qb[3] - qb[1] + 0.5), t = fit.length ? pickTypeOf(fit) : types.slice().sort((a, b) => a.d - b.d)[0]; const fake = { ya: qb[1], yb: qb[3], dl: t.d, du: 0, tl: t, tu: t };
      for (const face of [-1, +1]) {
        const row = face < 0 ? { ya: qb[1], yb: Math.min(qb[3], qb[1] + t.d), face, t } : { ya: Math.max(qb[1], qb[3] - t.d), yb: qb[3], face, t };
        if (row.yb - row.ya < 0.8 * t.d) continue;
        const before = plots.length; for (const P of diff(inter([q], [rect(x0 - 5, row.ya, x1 + 5, row.yb)]), plots.map(p => p.poly))) packPoly(P, row, fake); // the second face of a shallow piece must not overlap the plots just placed
        if (plots.length > before) used[t.id] += t.w * t.d * (plots.length - before);
      }
    }
  }
  // ---- road-front rows: unused land that has a street along one side gets a row of plots that faces THAT street. The row sits at the street's own edge (not at the edge of the piece's
  // bounding box), so a piece that a slanted boundary left behind is filled from the street outwards. Repeats until no row of at least 3 plots fits.
  if (!params.noRoadFront) for (let guard = 0; guard < 40; guard++) {
    const occ = U([...[...hRoads, ...vRoads].flatMap(r => r.polys), ...amen.map(a => a.polygon), ...plots.map(p => p.poly)]);
    const free = diff([S], occ).filter(q => polyArea(q) > 60); if (!free.length) break;
    const roadPolys = [...hRoads, ...vRoads].flatMap(r => r.polys);
    let bestRow = null;
    for (const q of free) {
      const qb = bbox(q.outer), fit = types.filter(t => t.d <= qb[3] - qb[1] + 0.5), choices = fit.length ? fit : [types.slice().sort((a, b) => a.d - b.d)[0]]; const ys = new Set();
      for (const rp of roadPolys) for (const ring of [rp.outer, ...(rp.holes || [])]) for (const pt of ring) if (pt[1] > qb[1] - 0.3 && pt[1] < qb[3] + 0.3) ys.add(Math.round(pt[1] * 10) / 10);
      for (const t of choices) for (const y of ys) for (const face of [-1, +1]) {
        const row = face < 0 ? { ya: y, yb: y + t.d, face, t } : { ya: y - t.d, yb: y, face, t };
        const piece = diff(inter([q], [rect(x0 - 5, row.ya, x1 + 5, row.yb)]), plots.map(p => p.poly)).filter(P => polyArea(P) > 0.55 * t.w * t.d);
        if (!piece.length) continue;
        const n0 = plots.length, l0 = leftovers.length; for (const P of piece) packPoly(P, row, { ya: qb[1], yb: qb[3], dl: t.d, du: 0, tl: t, tu: t });
        const got = plots.length - n0, made = plots.splice(n0); leftovers.length = l0;
        if (got >= 3 && (!bestRow || got > bestRow.got)) bestRow = { got, made };
      }
    }
    if (!bestRow) break;
    plots.push(...bestRow.made); for (const p of bestRow.made) used[p.t.id] += p.t.w * p.d;
  }
  const nearBox = (q, r) => { const [ax0, ay0, ax1, ay1] = bbox(q.outer); return plots.filter(p => { const b = bbox(p.poly.outer); return b[0] <= ax1 + r && b[2] >= ax0 - r && b[1] <= ay1 + r && b[3] >= ay0 - r; }); };
  const touching = (q, r = 0.35) => { const g = offset([q], r); return nearBox(q, r).filter(p => interArea(g, [p.poly]) > 0.2); };
  // ---- deep boundary plots: a row backing onto a slanted boundary keeps the land behind it as a longer back garden (up to ~0.9 of its own depth) instead of a big green strip
  { const used0 = U([...hRoads, ...vRoads].flatMap(r => r.polys)), amenP = amen.map(a => a.polygon); let rest1 = diff([S], U([...used0, ...amenP, ...plots.map(p => p.poly)])).filter(q => polyArea(q) > 3);
    if (rest1.length) for (const p of plots) {
      const bb = bbox(p.poly.outer), dep = Math.min(p.t.d * (params.deepBack || 1.5), 24);
      const back = p.face < 0 ? rect(bb[0] + 0.02, bb[3] - 0.05, bb[2] - 0.02, bb[3] + dep) : rect(bb[0] + 0.02, bb[1] - dep, bb[2] - 0.02, bb[1] + 0.05);
      const ext = inter(rest1, [back]).filter(e => polyArea(e) > 3).sort((a, b) => polyArea(b) - polyArea(a))[0]; if (!ext) continue;
      const eb = bbox(ext.outer); if (eb[3] - eb[1] < 2.0 || eb[2] - eb[0] < 0.7 * (bb[2] - bb[0])) continue;
      const u = union([p.poly], [ext]); if (u.length !== 1 || (u[0].holes || []).length || u[0].outer.length > (params.growCorners || 8) || polyArea(u[0]) > (params.maxGrow || 1.3) * p.t.w * p.t.d) continue; // a plot keeps about its chosen size (never a 20x40 turned into a double-depth plot)
      p.poly = { outer: u[0].outer.map(q => [R(q[0]), R(q[1])]), holes: [] }; p.grown = true;
      rest1 = diff(rest1, [ext]); // the land is taken: the next plot must not grow into the same piece (that made overlapping plots)
    } }
  // ---- land the rows did not use (shallow strips at a slanted boundary, row ends): the plot it touches takes it, as long as the plot stays a plain, reasonable shape
  { const roadU = U([...hRoads, ...vRoads].flatMap(r => r.polys)), amenU = amen.map(a => a.polygon);
    for (let pass = 0; pass < 2; pass++) {
      const rest = diff([S], U([...roadU, ...amenU, ...plots.map(p => p.poly)])).filter(q => polyArea(q) > 0.8).sort((a, b) => polyArea(b) - polyArea(a));
      for (const q of rest) {
        const grow = offset([q], 0.35); let best = null, bs = 0.3;
        for (const p of nearBox(q, 0.35)) { const t = interArea(grow, [p.poly]); if (t > bs) { bs = t; best = p; } }
        if (!best) continue;
        const u = union([best.poly], [q]); if (u.length !== 1 || (u[0].holes || []).length) continue;
        const A = polyArea(u[0]), crumb = polyArea(q) < 130; if (A > (crumb ? 1.5 : 1.3) * best.t.w * best.t.d || u[0].outer.length > (crumb ? 10 : 7)) continue;
        best.poly = { outer: u[0].outer, holes: [] }; best.grown = true;
      }
    } }
  // ---- slivers along a slanted boundary, row ends and notches: each touching plot takes the piece of the land that lies in line with it
  // (the band of its own width, sideways at a row end, behind it at the back), as long as it stays one plain polygon of a sensible size
  { const roadU = U([...hRoads, ...vRoads].flatMap(r => r.polys)), amenU = amen.map(a => a.polygon);
    const rest = diff([S], U([...roadU, ...amenU, ...plots.map(p => p.poly)])).filter(q => polyArea(q) > 1.5 && polyArea(q) < 1400);
    for (const q of rest) {
      let left = [q]; const near = touching(q);
      for (const p of near) {
        const bb = bbox(p.poly.outer), bands = [rect(bb[0] - 60, bb[1] + 0.01, bb[2] + 60, bb[3] - 0.01), rect(bb[0] + 0.01, bb[1] - 60, bb[2] - 0.01, bb[3] + 60)];
        let best = null;
        for (const bd of bands) { const piece = inter(left, [bd]).filter(e => interArea(offset([e], 0.35), [p.poly]) > 0.2); if (!piece.length) continue; const ar = piece.reduce((t, e) => t + polyArea(e), 0); if (!best || ar > best.ar) best = { piece, ar }; }
        if (!best || best.ar < 0.5) continue;
        const u = union([p.poly], best.piece); if (u.length !== 1 || (u[0].holes || []).length) continue;
        const ring = simpl(u[0].outer), A = polyArea({ outer: ring }); if (A > (params.sliverCap || 2.0) * p.t.w * p.t.d || ring.length > 10) continue;
        p.poly = { outer: ring.map(c => [R(c[0]), R(c[1])]), holes: [] }; p.grown = true; left = diff(left, best.piece);
      }
    } }
  // ---- road-side pockets: land that lies along a slanted road cannot be filled by straight rows. It is cut into plots that front THAT road
  // (the frame is turned so the road edge is level), in the chosen sizes as far as the pocket allows.
  if (!params.noPockets) {
    const roadU = U([...hRoads, ...vRoads].flatMap(r => r.polys)), smallest = Math.min(...types.map(t => t.w * t.d));
    const free = diff([S], U([...roadU, ...amen.map(a => a.polygon), ...plots.map(p => p.poly)])).filter(q => polyArea(q) > 0.75 * smallest);
    for (const q of free) {
      const ring = ensureCCW(q.outer), edges = [];
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length], l = dist2(a, b); if (l < lim.minW) continue;
        const out = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; // outward normal of a counter-clockwise ring
        if ([0.25, 0.5, 0.75].filter(f => inPolys([a[0] + (b[0] - a[0]) * f + out[0] * 0.7, a[1] + (b[1] - a[1]) * f + out[1] * 0.7], roadU)).length >= 2) edges.push({ a, b, l });
      }
      edges.sort((e, f) => f.l - e.l);
      let best = null;
      for (const e of edges.slice(0, 3)) {
        const ang = -Math.atan2(e.b[1] - e.a[1], e.b[0] - e.a[0]), rot = (p) => rotPt(p, ang), back = (p) => rotPt(p, -ang); // the road edge becomes level, the pocket above it
        const qr = { outer: q.outer.map(rot), holes: (q.holes || []).map(h => h.map(rot)) }, // the holes stay: without them a plot was laid over whatever stands inside the pocket
           a = rot(e.a), b = rot(e.b), y = (a[1] + b[1]) / 2;
        for (const t of types) {
          const n = Math.floor((e.l + 0.3 * t.w) / t.w); if (n < 1) continue; const wn = e.l / n, made = [];
          for (let i = 0; i < n; i++) {
            const x = Math.min(a[0], b[0]) + i * wn, cut = inter([qr], [rect(x, y - 0.3, x + wn, y + t.d * 1.2)]); if (!cut.length) continue;
            const pc = largest(cut); if ((pc.holes || []).length) continue; const bb = bbox(pc.outer), A = polyArea(pc), ringP = simpl(pc.outer);
            if (A < Math.max(lim.minA, 0.75 * t.w * t.d) || A > 1.45 * t.w * t.d || bb[2] - bb[0] < Math.max(lim.minW, 0.75 * wn) || bb[3] - bb[1] < Math.max(lim.minW + 0.5, 0.6 * t.d) || A < 0.62 * (bb[2] - bb[0]) * (bb[3] - bb[1]) || ringP.length > 8) continue;
            const front = [back([x, y]), back([x + wn, y])], mid = back([x + wn / 2, y - 0.8]);
            if (!inPolys(mid, roadU)) continue;
            made.push({ poly: { outer: ringP.map(c => back(c).map(v => R(v))), holes: [] }, t, w: wn, d: bb[3] - bb[1], face: -1, front, out: [mid[0] - back([x + wn / 2, y])[0], mid[1] - back([x + wn / 2, y])[1]], row: null, bbk: { ya: y }, grown: true });
          }
          const got = made.reduce((u, p) => u + polyArea(p.poly), 0); if (made.length && (!best || got > best.got)) best = { got, made };
        }
      }
      if (best) for (const p of best.made) { plots.push(p); used[p.t.id] += p.t.w * p.d; }
    } }
  // ---- and what remains beside a plot joins it (second round: after the first piece is taken, the rest may now lie against the next plot)
  if (!params.noPockets) { const roadU = U([...hRoads, ...vRoads].flatMap(r => r.polys)), amenU = amen.map(a => a.polygon);
    for (let pass = 0; pass < 2; pass++) {
      for (const q of diff([S], U([...roadU, ...amenU, ...plots.map(p => p.poly)])).filter(q => polyArea(q) > 1.5)) {
        let left = [q]; const near = touching(q);
        for (const p of near) {
          const bb = bbox(p.poly.outer), bands = [rect(bb[0] - 60, bb[1] + 0.01, bb[2] + 60, bb[3] - 0.01), rect(bb[0] + 0.01, bb[1] - 60, bb[2] - 0.01, bb[3] + 60)];
          for (const bd of bands) {
            const piece = inter(left, [bd]).filter(e => polyArea(e) > 0.5 && interArea(offset([e], 0.35), [p.poly]) > 0.2); if (!piece.length) continue;
            const u = union([p.poly], piece); if (u.length !== 1 || (u[0].holes || []).length) continue;
            const ring = simpl(u[0].outer), A = polyArea({ outer: ring }); if (A > 1.5 * p.t.w * p.t.d || ring.length > 12) continue;
            p.poly = { outer: ring.map(c => [R(c[0]), R(c[1])]), holes: [] }; p.grown = true; left = diff(left, piece);
          }
        }
      }
    } }
  // ---- what is still free and touches a park: the park takes it (it is green anyway, and it is no longer a loose scrap)
  { const roadU = U([...hRoads, ...vRoads].flatMap(r => r.polys));
    for (let pass = 0; pass < 2; pass++) {
      const rest = diff([S], U([...roadU, ...amen.map(a => a.polygon), ...plots.map(p => p.poly)])).filter(q => polyArea(q) > 2).sort((a, b) => polyArea(b) - polyArea(a));
      for (const q of rest) {
        const qa = polyArea(q);
        // Only a small, usable piece with a real shared edge can enlarge a park.
        // A long boundary wedge attached at one corner is leftover land, not a garden.
        const core = offset([q], -2.5);
        if (!core.length || qa > 250) continue;
        const pk = amen.filter(a => a.kind === 'park' && qa <= a.area * 0.15 && interArea(offset([q], 0.35), [a.polygon]) / 0.35 >= 8).sort((a, b) => interArea(offset([q], 0.35), [b.polygon]) - interArea(offset([q], 0.35), [a.polygon]))[0]; if (!pk) continue;
        const u = union([pk.polygon], [q]); if (u.length !== 1 || (u[0].holes || []).length) continue;
        const ring = simpl(u[0].outer); if (ring.length > 14) continue;
        pk.polygon = { outer: ring.map(c => [R(c[0]), R(c[1])]), holes: [] }; pk.area = R(polyArea(pk.polygon), 1);
      }
    } }
  const bows = params.bow ? bowGardenRoads({ hRoads, streets, amen, plots, blocks, count: params.bow === true ? 1 : params.bow, spare: amen.filter(a => ['park', 'kids', 'sports'].includes(a.kind)).reduce((t, a) => t + a.area, 0) - (Math.max(P.openPct || 0, brief.greenMinPct || 0) + 0.15) / 100 * siteArea }) : 0; // one or two garden streets curve, the rest stay straight (urban.js)
  // ---- assemble the layout (rotated back to the world frame)
  const ru = U([...hRoads, ...vRoads].flatMap(r => r.polys));
  const roads = []; const add = (kind, width, polys) => polys.forEach((p, i) => roads.push({ id: `R-${kind}-${roads.filter(r => r.kind === kind).length + 1}`, kind, width: bend ? R(width / bend.widen, 1) : width, polygon: bk(p), length: R(polyArea(p) / width, 1) }));
  for (const r of hRoads) add(r.kind, r.width, r.polys.filter(p => polyArea(p) > 20));
  for (const r of vRoads) add(r.kind, r.width, r.polys.filter(p => polyArea(p) > 20));
  const outPlots = plots.map((p, i) => {
    const o = bk(p.poly).outer.map(q => [R(q[0]), R(q[1])]);
    const bb3 = bbox(p.poly.outer), fy = p.face < 0 ? bb3[1] : bb3[3];
    const fe = (p.front || [[bb3[0], fy], [bb3[2], fy]]).map(q => bkPt(q).map(v => R(v)));
    return { id: 'P-' + String(i + 1).padStart(3, '0'), typeId: p.t.id, label: p.t.label, planned: R(p.t.w * p.t.d, 1), w: R(p.w, 2), d: R(p.d, 2), area: R(polyArea(p.poly), 1), outer: o, frontEdge: fe, facing: compass(rotPt(p.out || [0, p.face], -th).map((v, k) => v - rotPt([0, 0], -th)[k])), corner: p.round ? p.corner : ((b) => [[b[0] - 0.9, (b[1] + b[3]) / 2], [b[2] + 0.9, (b[1] + b[3]) / 2]].some(q => inPolys(q, ru)))(bbox(p.poly.outer)), block: Math.round((bb3[0] + bb3[2]) / 2 / 50) + ':' + Math.round(p.bbk.ya), onPark: false, flags: (p.grown || p.poly.outer.length !== 4 || polyArea(p.poly) < 0.985 * p.w * p.d || polyArea(p.poly) < 0.985 * p.t.w * p.t.d || p.bowed || p.round) ? (p.bowed || p.round ? ['edge', 'curve'] : ['edge']) : [] };
  });
  const amenities = amen.map(a => ({ id: a.id, kind: a.kind, name: a.name, area: a.area, polygon: bk(a.polygon), anchor: bkPt(ringCentroid(a.polygon.outer)).map(v => R(v)), ...(a.sport ? { sport: a.sport } : {}) }));
  // Record every unallocated remnant after roads, plots and amenities are placed.
  const occupied = U([...ru, ...amen.map(a => a.polygon), ...plots.map(p => p.poly)]);
  const remain = diff([S], occupied).filter(p => polyArea(p) > 0.5);
  // Remaining land is a defect to allocate, not a park. Earlier code promoted
  // long boundary strips to named gardens, inflating the open-space score.
  const greens = remain.map((p, i) => ({ id: 'G-P' + (i + 1), kind: 'leftover', accessible: false, area: R(polyArea(p), 1), polygon: bk(p), note: 'Unallocated land left by the row layout; this is not a planned garden' }));
  const bow = bend && gateOnSide ? bend.slope(gate[0]) : 0, along = gateOnSide ? [(Math.sign(gn[0]) || 1) / Math.hypot(1, bow), (Math.sign(gn[0]) || 1) * bow / Math.hypot(1, bow)] : [0, Math.sign(gn[1]) || 1];
  const gateDir = rotPt(along, -th); // the gate faces along the entry ROAD (straight in the row frame), not along the possibly slanted boundary edge: the median and the booth then sit square on the road
  const gates = [{ xy: entry.xy.map(v => R(v)), normal: gateDir.map(v => R(v, 4)), edge: entry.edge, width: wMain, linked: true, primary: true, len: 0 }];
  const opt = [params.turn ? 'rows turned 90°' : null, params.parks > 1 && styleKey !== 'split' ? params.parks + ' gardens' : null, params.north ? 'streets true N-S / E-W' : null, (params.lbScale || 1) >= 1.3 ? 'airy blocks' : null, templeAliveText(params, styleKey, vastuOn), params.kids === 'together' ? 'kids play by the park' : null].filter(Boolean);
  const layout = {
    id: '', style: 'rows-' + styleKey, name: sty.name + (opt.length ? ' · ' + opt.join(' · ') : ''), short: sty.short + (opt.length ? ' ' + opt.join(', ') + '.' : ''), logic: sty.logic, moves: ['Plots in continuous double rows', 'Cross streets at an even pitch', 'Amenities are whole block columns'], tradeoff: 'Straight and tidy; irregular boundaries show as cut plots at the edge.',
    params: { dbgBlocks: blocks.map(b => [R(b.ya, 1), R(b.yb, 1), R(b.dl, 1), R(b.du, 1)]), dbgStreets: streets.map(s => R(s.yc, 1)), bbox: [R(x0, 0), R(y0, 0), R(x1, 0), R(y1, 0)], rawCount: outPlots.length, theta: R(-th, 5), lbScale: params.lbScale || 1, phase: params.phase || 0, north: !!params.north, turn: !!params.turn, vastu: vastuOn, fromTop: false, rows: true },
    site: { outer: S0.outer, holes: S0.holes, area: R(siteArea, 1), perimeter: R(ringPerimeter(S0.outer), 1), roadSideEdges: brief.roadSideEdges || [], context: brief.context || brief.site?.context || null, gates, entry: { xy: entry.xy.map(v => R(v)), normal: entry.normal.map(v => R(v, 4)), width: wMain } },
    roads, plots: outPlots, amenities, greens, deadEnds: [], warnings: [], facts: { medianOpenings: [], templeJunctionDist: null },
  };
  layout.params.bows = bows; if (core) layout.params.round = { c: bkPt([core.cx, core.cy]).map(v => R(v)), r: R(core.re + wStreet, 1), plots: core.plots.length };
  addExtraGates(layout, brief);
  if (params.circle) addCircles(layout, lim, params.circle === true ? 2 : params.circle);
  return finishLayout(layout, brief, { lim, types, curved: !!bend, params });
}

export const facingOf = (v) => compass(v);
/** The last steps every layout goes through: gates cut in, loose land given out, shapes tidied, target met, score. */
export function finishLayout(layout, brief, { lim, types, curved = false, params = {} }) {
  if (!params.skipEntrance) {
    carveEntrances(layout, { minA: lim.minA, minW: lim.minW });
    reclaimLand(layout, { types, lim, zones: gateKeepClear(layout, gateZoneSpec), profile: brief.profile });
  }
  finalizePlotMeasures(layout, lim.minA, lim.minW);
  // the finishing eye: beaks cut off, stacked plots evened out, and no land left bare (it goes to a garden, a neighbour, or is planted)
  if (!params.skipEntrance) { tidyLayout(layout, lim, [...gateKeepClear(layout, gateZoneSpec), ...utilityClearance(layout, brief.profile)]); if (curved) trimToCurves(layout); cleanOutlines(layout, lim); finalizePlotMeasures(layout, lim.minA, lim.minW);
    // a plot that had to be given up at the last measure leaves bare land: it is handed round once more
    if (layout.greens.some(g => g.kind === 'leftover' && g.area > 15)) { settleLand(layout, lim, [...gateKeepClear(layout, gateZoneSpec), ...utilityClearance(layout, brief.profile)]); cleanOutlines(layout, lim); finalizePlotMeasures(layout, lim.minA, lim.minW); } }
  // last of all the shapes: no plot keeps a tongue in its neighbour's land, a bite or a needle corner that another line between the two would cure
  if (!params.skipEntrance) { settleShapes(layout, lim, [...gateKeepClear(layout, gateZoneSpec), ...utilityClearance(layout, brief.profile)]); cleanOutlines(layout, lim); finalizePlotMeasures(layout, lim.minA, lim.minW); }
  // a plot that came out clearly smaller than the size it was planned as is sold as the size it really holds
  for (const p of layout.plots) if (!p.flags?.includes('edge') && p.area < 0.97 * p.planned) { const t = types.filter(x => x.w * x.d <= p.area * 1.005 && x.w <= p.w + 0.1).sort((x, y) => y.w * y.d - x.w * x.d)[0]; if (t) { p.typeId = t.id; p.label = t.label; p.planned = R(t.w * t.d, 1); } }
  trimToTarget(layout, brief.targetPlots);
  if (!params.skipEntrance) { for (let turn = 0; turn < 2; turn++) { ownGreens(layout, lim, [...gateKeepClear(layout, gateZoneSpec), ...utilityClearance(layout, brief.profile)], types, brief.targetPlots); cleanOutlines(layout, lim); finalizePlotMeasures(layout, lim.minA, lim.minW); } joinGardens(layout); finalizePlotMeasures(layout, lim.minA, lim.minW); }
  if (!params.skipEntrance && evenOut(layout, types, lim, brief.targetPlots)) finalizePlotMeasures(layout, lim.minA, lim.minW);
  return scoreLayout(layout, brief);
}

/** A plot's straight side can clip a curved road or garden by a few centimetres: that sliver is taken off, and plots on a curve are marked. */
function trimToCurves(L) {
  const solid = [...L.roads.map((r) => r.polygon), ...L.amenities.map((a) => a.polygon), ...L.greens.filter((g) => g.kind === 'green').map((g) => g.polygon)];
  for (const p of L.plots) {
    p.flags = [...new Set([...(p.flags || []), 'curve'])];
    const poly = { outer: p.outer, holes: [] };
    if (interArea([poly], solid) < 0.1) continue;
    const cut = diff([poly], solid).sort((a, b) => polyArea(b) - polyArea(a))[0];
    if (cut) { p.outer = cut.outer.map((q) => [R(q[0]), R(q[1])]); p.area = R(polyArea(cut), 1); }
  }
}

/** Secondary gates: where a street of the finished layout runs out through a boundary edge that is marked as public road (about one gate per 30,000 m2, never closer than 60 m to another gate). */
export function addExtraGates(L, brief) {
  const outer = brief.site.outer, n = outer.length, gates = L.site.gates, siteArea = L.site.area;
  const maxGates = Math.max(1, Math.min(10, Math.floor(siteArea / 9000), Math.floor(L.site.perimeter / 110)));
  const autoGates = siteArea < 12000 ? 1 : siteArea < 60000 ? 2 : siteArea < 120000 ? 3 : 4;
  const want = Math.max(1, Math.min((brief.entryCount | 0) || autoGates, maxGates)); L.params.gatesMax = maxGates;
  if (want <= gates.length) return;
  const roadsU = U(L.roads.map(r => r.polygon)), ccw = outer.reduce((t, p, i) => t + p[0] * outer[(i + 1) % n][1] - outer[(i + 1) % n][0] * p[1], 0) > 0, cands = [];
  for (const e of new Set(brief.roadSideEdges || [])) {
    if (e < 0 || e >= n) continue;
    const a = outer[e], b = outer[(e + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 12) continue;
    const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], nin = ccw ? [-d[1], d[0]] : [d[1], -d[0]]; let run = null;
    const close = () => { if (run && run.s1 - run.s0 >= 6) { const m = (run.s0 + run.s1) / 2; cands.push({ xy: [a[0] + d[0] * m, a[1] + d[1] * m].map(v => R(v)), normal: nin.map(v => R(v, 4)), edge: e, width: Math.min(12, R(run.s1 - run.s0 + 1, 1)) }); } run = null; };
    for (let s = 0.5; s <= len - 0.5; s += 1) { if (inPolys([a[0] + d[0] * s + nin[0] * 1.5, a[1] + d[1] * s + nin[1] * 1.5], roadsU)) run = run ? { s0: run.s0, s1: s } : { s0: s, s1: s }; else close(); }
    close();
  }
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  while (gates.length < want) {
    let best = null; for (const c of cands) { const dm = Math.min(...gates.map(g => dist(g.xy, c.xy))); if (dm >= 60 && (!best || dm > best.dm)) best = { c, dm }; }
    if (!best) break;
    // the gate faces along the ROAD that runs out here, not square to a slanted boundary: its median, booth and boom then sit straight on that road
    const c = best.c, [ea, eb] = [outer[c.edge], outer[(c.edge + 1) % n]], el = dist(ea, eb), d = [(eb[0] - ea[0]) / el, (eb[1] - ea[1]) / el], inside = [c.xy[0] + c.normal[0] * 1.5, c.xy[1] + c.normal[1] * 1.5];
    let xy = c.xy, normal = c.normal; const road = L.roads.find((r) => inPolys(inside, [r.polygon]));
    if (road) {
      const ring = road.polygon.outer; let long = 0, axis = null;
      ring.forEach((q, i) => { const w = ring[(i + 1) % ring.length], l = dist(q, w); if (l > long) { long = l; axis = [(w[0] - q[0]) / l, (w[1] - q[1]) / l]; } });
      const dot = axis[0] * c.normal[0] + axis[1] * c.normal[1];
      if (Math.abs(dot) > 0.5) {
        normal = (dot < 0 ? [-axis[0], -axis[1]] : axis).map((v) => R(v, 4));
        const slide = -1.5 * (normal[0] * d[0] + normal[1] * d[1]) / (normal[0] * c.normal[0] + normal[1] * c.normal[1]); // where the road's centre line crosses the edge
        xy = [c.xy[0] + d[0] * slide, c.xy[1] + d[1] * slide].map((v) => R(v));
      }
    }
    gates.push({ xy, normal, edge: c.edge, width: c.width, linked: true, primary: false, len: 0, role: 'exit' });
  }
}

function templeAliveText(params, styleKey, vastuOn) { return vastuOn ? 'temple to the north-east' : (params.templeAlone ?? (styleKey === 'spine' || styleKey === 'split')) ? 'temple on its own plot' : 'temple inside the park'; }
/** The design options a developer can choose between: each set is a different strategy, not a re-run of one template. */
export const ROW_OPTION_SETS = [
  // one straight grid is shown, so these are the ways of getting the best one: park strategy, order of plot sizes, length of the blocks
  ['centre', { kids: 'together' }], ['centre', { typePerm: 1, templeAlone: true, templeAt: 'centre', parks: 2 }], ['spine', { typePerm: 3 }], ['edge', { typePerm: 2 }],
  ['hub', {}], ['hub', { typePerm: 1, kids: 'together' }], ['split', { templeAt: 'left' }], ['split', { typePerm: 2, lbScale: 0.7, templeAt: 'right' }],
  // longer blocks, fewer cross streets
  ['split', { lbScale: 1.3, typePerm: 3 }], ['centre', { lbScale: 1.3, typePerm: 1, parks: 2 }], ['spine', { lbScale: 1.3, typePerm: 3 }], ['edge', { lbScale: 1.3, typePerm: 1 }],
];
