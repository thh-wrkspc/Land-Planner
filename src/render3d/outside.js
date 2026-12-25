// 2D planning of everything OUTSIDE the colony boundary for the 3D model: gates, the public / outside road,
// the gate aprons that join them, and a deterministic ring of pale city blocks, trees and small parks.
// Pure data (metres, y-up layout space); the viewer turns it into batched meshes.
import ClipperLib from 'clipper-lib';
import * as GM from './geom.js';

const S = GM.S;
const { inRing, inPoly, distToSeg, bbox, makeRng, hashStr } = GM;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const toP = ([x, y]) => ({ X: Math.round(x * S), Y: Math.round(y * S) });
const ringPath = r => r.map(toP);
export const footW = row => clamp(row * 0.14, 1.0, 2.4);
const finite2 = p => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);

// ------------------------------------------------------------------ gates
/** Every entrance of the site as {xy, normal (into site), out (unit, away from site), width, primary, linked, label}. */
export function gatesOf(site) {
  let list = (site.gates || []).filter(g => g && finite2(g.xy)).map(g => ({ ...g }));
  if (!list.length && site.entry && finite2(site.entry.xy)) list = [{ xy: site.entry.xy, normal: site.entry.normal, width: site.entry.width, primary: true, linked: true }];
  if (list.length && !list.some(g => g.primary)) {
    let k = 0;
    if (site.entry && finite2(site.entry.xy)) { let best = Infinity; list.forEach((g, i) => { const d = Math.hypot(g.xy[0] - site.entry.xy[0], g.xy[1] - site.entry.xy[1]); if (d < best) { best = d; k = i; } }); }
    list[k].primary = true;
  }
  let n = 2;
  return list.map(g => {
    let nx = g.normal && Number.isFinite(g.normal[0]) ? g.normal[0] : 0, ny = g.normal && Number.isFinite(g.normal[1]) ? g.normal[1] : 1;
    const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
    return { xy: [g.xy[0], g.xy[1]], normal: [nx, ny], out: [-nx, -ny], width: Math.max(5, +g.width || 10), primary: !!g.primary, linked: g.linked !== false, edge: g.edge, label: g.primary ? 'Entry' : 'Gate ' + (n++) };
  });
}

// ------------------------------------------------------------------ clipper helpers
function polysToPaths(polys) {
  const out = [];
  for (const p of polys) { out.push(ringPath(GM.ccw(p.outer))); for (const h of p.holes || []) out.push(ringPath(GM.cw(h))); }
  return out;
}
function strokePaths(path, half, closed) {
  const co = new ClipperLib.ClipperOffset(2, 0.25 * S);
  co.AddPath(path.map(toP), ClipperLib.JoinType.jtRound, closed ? ClipperLib.EndType.etClosedLine : ClipperLib.EndType.etOpenButt);
  const out = new ClipperLib.Paths(); co.Execute(out, half * S);
  return closed ? out : out.map(p => (ClipperLib.Clipper.Orientation(p) ? p : p.reverse()));
}
function boolPaths(subj, clip, type) {
  const c = new ClipperLib.Clipper();
  if (subj.length) c.AddPaths(subj, ClipperLib.PolyType.ptSubject, true);
  if (clip && clip.length) c.AddPaths(clip, ClipperLib.PolyType.ptClip, true);
  const tree = new ClipperLib.PolyTree();
  c.Execute(type, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return GM.treeToPolys(tree).filter(p => GM.polyArea(p) > 0.3);
}
const rectRing = (cx, cy, ux, uy, hu, hv) => {
  const vx = -uy, vy = ux;
  return [[-hu, -hv], [hu, -hv], [hu, hv], [-hu, hv]].map(([a, b]) => [cx + ux * a + vx * b, cy + uy * a + vy * b]);
};

function insideAny(pt, polys, bbs) {
  for (let i = 0; i < polys.length; i++) {
    const b = bbs[i];
    if (pt[0] < b[0] || pt[0] > b[2] || pt[1] < b[1] || pt[1] > b[3]) continue;
    if (inPoly(pt, polys[i])) return true;
  }
  return false;
}
const bbsOf = polys => polys.map(p => bbox(p.outer));
function distToPolys(pt, polys, bbs, cap) {
  let d = Infinity;
  for (let i = 0; i < polys.length; i++) {
    const b = bbs[i];
    if (pt[0] < b[0] - cap || pt[0] > b[2] + cap || pt[1] < b[1] - cap || pt[1] > b[3] + cap) continue;
    d = Math.min(d, GM.distToPoly(pt, polys[i]));
  }
  return d;
}

// ------------------------------------------------------------------ road chains along the boundary
export function sideChains(site, row, ext = 16) {
  const o = site.outer, n = o.length;
  const sel = new Set((site.roadSideEdges || []).filter(i => Number.isInteger(i) && i >= 0 && i < n && Math.hypot(o[(i + 1) % n][0] - o[i][0], o[(i + 1) % n][1] - o[i][1]) > 0.5));
  if (!sel.size) return [];
  const ccw = GM.signedArea(o) > 0, d = 0.5 + row / 2;
  const edge = i => {
    const a = o[i], b = o[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l;
    let nx = ccw ? uy : -uy, ny = ccw ? -ux : ux;                       // outward normal
    const mid = [(a[0] + b[0]) / 2 + nx * 1.2, (a[1] + b[1]) / 2 + ny * 1.2];
    if (inRing(mid, o)) { nx = -nx; ny = -ny; }                         // trust geometry over winding
    return { a, b, ux, uy, nx, ny };
  };
  const chainsIdx = [];
  if (sel.size === n) chainsIdx.push({ idx: [...Array(n).keys()], closed: true });
  else {
    for (let i = 0; i < n; i++) {
      if (!sel.has(i) || sel.has((i - 1 + n) % n)) continue;
      const idx = []; let k = i; while (sel.has(k) && idx.length < n) { idx.push(k); k = (k + 1) % n; }
      chainsIdx.push({ idx, closed: false });
    }
  }
  return chainsIdx.map(({ idx, closed }) => {
    const E = idx.map(edge), pts = [];
    const first = E[0], last = E[E.length - 1];
    if (!closed) pts.push([first.a[0] + first.nx * d - first.ux * ext, first.a[1] + first.ny * d - first.uy * ext]);
    const verts = closed ? E.length : E.length - 1;
    const vertexAt = (e0, e1, b) => {
      const dot = e0.nx * e1.nx + e0.ny * e1.ny, mx = e0.nx + e1.nx, my = e0.ny + e1.ny, k = d / (1 + dot);
      if (1 + dot > 0.35 && Math.hypot(mx, my) * k < 3 * d) return [[b[0] + mx * k, b[1] + my * k]];
      return [[b[0] + e0.nx * d, b[1] + e0.ny * d], [b[0] + e1.nx * d, b[1] + e1.ny * d]];
    };
    if (closed) { for (let k = 0; k < verts; k++) pts.push(...vertexAt(E[(k + E.length - 1) % E.length], E[k], E[k].a)); }
    else {
      for (let k = 0; k < verts; k++) pts.push(...vertexAt(E[k], E[k + 1], E[k].b));
      pts.push([last.b[0] + last.nx * d + last.ux * ext, last.b[1] + last.ny * d + last.uy * ext]);
    }
    return { path: pts, row, closed, kind: 'side' };
  });
}

const pathLen = p => { let s = 0; for (let i = 1; i < p.length; i++) s += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return s; };
function pointAlong(path, s) {
  for (let i = 1; i < path.length; i++) {
    const l = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    if (s <= l || i === path.length - 1) { const t = l ? clamp(s / l, 0, 1) : 0; return { x: path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t, y: path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t, ang: Math.atan2(path[i][1] - path[i - 1][1], path[i][0] - path[i - 1][0]) }; }
    s -= l;
  }
  return null;
}
const distToPath = (p, path, closed) => { let d = Infinity; for (let i = 1; i < path.length; i++) d = Math.min(d, distToSeg(p, path[i - 1], path[i])); if (closed && path.length > 2) d = Math.min(d, distToSeg(p, path[path.length - 1], path[0])); return d; };

// ------------------------------------------------------------------ outside roads
/** Outside road network: boundary-side roads, DWG context roads, gate aprons (+ a short local road in front of any gate
 *  that has none nearby). Returns flat polygons for asphalt / footpath, centre-line dashes and label anchors. */
export function planOutside(L, { town = true } = {}) {
  const site = L.site, outer = site.outer;
  const [x0, y0, x1, y1] = bbox(outer);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, R = Math.hypot(x1 - x0, y1 - y0) / 2;
  const ROW = clamp(R * 0.045, 9, 12);
  const gates = gatesOf(site);
  // 1) the peripheral road: ONE continuous closed band right around the whole colony (never cut into pieces)
  const ctxRoads = ((site.context && site.context.roads) || []).map(r => ({ path: (r && r.path || []).filter(finite2), w: Number.isFinite(+r.width) && +r.width > 2 ? clamp(+r.width, 4, 40) : 12 })).filter(r => r.path.length >= 2);
  const ringRow = ctxRoads.length ? clamp(Math.max(...ctxRoads.map(r => r.w)) + 1.5, ROW, 14) : ROW;
  const strokes = [];
  const ringPath0 = (() => {
    const co = new ClipperLib.ClipperOffset(2, 0.25 * S);
    co.AddPath(ringPath(GM.ccw(outer)), ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
    const out = new ClipperLib.Paths(); co.Execute(out, (0.5 + ringRow / 2) * S);
    let best = null, ba = 0; for (const p of out) { const a = Math.abs(ClipperLib.Clipper.Area(p)); if (a > ba) { ba = a; best = p; } }
    return best ? best.map(q => [q.X / S, q.Y / S]) : null;
  })();
  if (ringPath0) strokes.push({ path: ringPath0, row: ringRow, closed: true, kind: 'ring' });
  // 2) roads drawn in the DWG: only the parts that run away from the ring (the rest is the ring itself)
  if (town) for (const r of ctxRoads) {
    const pts = []; for (let i = 1; i < r.path.length; i++) { const a = r.path[i - 1], b = r.path[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.ceil(l / 4)); for (let j = 0; j < k; j++) pts.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]); }
    pts.push(r.path[r.path.length - 1]);
    let run = [];
    const flush = () => { if (run.length >= 3) strokes.push({ path: run, row: Math.max(r.w, ROW), closed: false, kind: 'ctx' }); run = []; };
    for (const p of pts) { if (!ringPath0 || distToPath(p, ringPath0, true) > ringRow * 1.1) run.push(p); else flush(); }
    flush();
  }
  // 3) the neighbourhood street grid (same grid as the surrounding blocks) so blocks sit between real streets
  const GRID = surrGrid(outer), gridStart = strokes.length;
  if (town) for (let k = -GRID.N - 1; k <= GRID.N; k++) {
    const u = (k + 0.5) * GRID.P, h = Math.sqrt(Math.max(0, GRID.lim * GRID.lim - u * u)); if (h < 20) continue;
    for (const horiz of [false, true]) {
      const A = horiz ? [-h, u] : [u, -h], B = horiz ? [h, u] : [u, h];
      const w = q => [GRID.cx + q[0] * GRID.ct - q[1] * GRID.st, GRID.cy + q[0] * GRID.st + q[1] * GRID.ct];
      strokes.push({ path: [w(A), w(B)], row: 9, closed: false, kind: 'grid' });
    }
  }
  const nGrid = strokes.length - gridStart;
  const siteClip = polysToPaths([{ outer }]);
  const W3 = Math.max(3 * R + 60, GRID.lim + 20), worldClip = [ringPath([[cx - W3, cy - W3], [cx + W3, cy - W3], [cx + W3, cy + W3], [cx - W3, cy + W3]])];

  const compute = (strs, aprons) => {
    const fpP = [], asP = [], keepP = [];
    for (const s of strs) {
      for (const p of strokePaths(s.path, s.row / 2, s.closed)) { fpP.push(p); if (s.kind !== 'grid') keepP.push(p); }
      for (const p of strokePaths(s.path, Math.max(0.8, s.row / 2 - footW(s.row)), s.closed)) asP.push(p);
    }
    for (const a of aprons) { fpP.push(ringPath(GM.ccw(a.fp))); asP.push(ringPath(GM.ccw(a.as))); }
    const clip = paths => {
      let u = boolPaths(paths, null, ClipperLib.ClipType.ctUnion);
      u = boolPaths(polysToPaths(u), siteClip, ClipperLib.ClipType.ctDifference);
      return boolPaths(polysToPaths(u), worldClip, ClipperLib.ClipType.ctIntersection);
    };
    const row = clip(fpP), asph = clip(asP);
    const foot = asph.length ? boolPaths(polysToPaths(row), polysToPaths(asph), ClipperLib.ClipType.ctDifference) : row;
    return { row, asph, foot, keep: keepP.length ? clip(keepP) : [] };
  };

  let sets = compute(strokes, []);
  // gates with no road nearby get a short local road across their front
  let added = 0;
  {
    const rb = bbsOf(sets.row);
    for (const g of gates) {
      let hit = false;
      for (let t = 0.5; t <= 45 && !hit; t += 1) hit = insideAny([g.xy[0] + g.out[0] * t, g.xy[1] + g.out[1] * t], sets.row, rb);
      if (hit) continue;
      const c = [g.xy[0] + g.out[0] * (0.5 + ROW / 2), g.xy[1] + g.out[1] * (0.5 + ROW / 2)], tx = -g.out[1], ty = g.out[0], half = 55;
      strokes.push({ path: [[c[0] - tx * half, c[1] - ty * half], [c[0] + tx * half, c[1] + ty * half]], row: ROW, closed: false, kind: 'gate' }); added++;
    }
  }
  if (added) sets = compute(strokes, []);
  // aprons: gate -> outside road
  const ab = bbsOf(sets.asph), fpA = 1.3;
  const aprons = gates.map(g => {
    let len = 12;
    for (let t = 0.5; t <= 80; t += 0.5) if (insideAny([g.xy[0] + g.out[0] * t, g.xy[1] + g.out[1] * t], sets.asph, ab)) { len = t + 1.2; break; }
    const half = Math.max(g.width, 6) / 2, hu = (len + 0.6) / 2, sc = (len - 0.6) / 2;
    const c = [g.xy[0] + g.out[0] * sc, g.xy[1] + g.out[1] * sc];
    return { gate: g, len, as: rectRing(c[0], c[1], g.out[0], g.out[1], hu, half), fp: rectRing(c[0], c[1], g.out[0], g.out[1], hu, half + fpA) };
  });
  sets = compute(strokes, aprons);

  // centre-line dashes (skip crossings, aprons and anything inside the site)
  const dashes = [];
  strokes.forEach((s, si) => {
    if (s.kind === 'grid') return;
    const total = pathLen(s.path);
    for (let d = 4; d < total - 2; d += 8) {
      const q = pointAlong(s.path, d); if (!q) continue;
      const p = [q.x, q.y];
      if (Math.abs(q.x - cx) > W3 || Math.abs(q.y - cy) > W3 || inRing(p, outer)) continue;
      let skip = false;
      for (let k = 0; k < strokes.length && !skip; k++) if (k !== si && distToPath(p, strokes[k].path, strokes[k].closed) < strokes[k].row / 2 + 1.2) skip = true;
      for (let k = 0; k < aprons.length && !skip; k++) if (inRing(p, aprons[k].fp)) skip = true;
      if (!skip) dashes.push({ x: q.x, y: q.y, ang: q.ang });
    }
  });

  // label anchors: the longest few real roads (synthetic gate roads only if nothing else)
  const real = strokes.filter(s => s.kind === 'ctx' || s.kind === 'ring'), pool = real.length ? real : strokes;
  const labels = pool.map(s => ({ s, len: pathLen(s.path) })).sort((a, b) => b.len - a.len).slice(0, 3).map(({ s, len }) => {
    const q = pointAlong(s.path, len / 2); return { x: q.x, y: q.y, text: 'Outside road' };
  });
  return { gates, strokes, ROW: ringRow, nGrid, keep: sets.keep, row: sets.row, asph: sets.asph, foot: sets.foot, aprons, dashes, labels, center: [cx, cy], R };
}

// ------------------------------------------------------------------ surroundings
/** how far the town goes: well past the point where it has faded into the paper (see the haze in viewer.js), so no edge is ever seen */
export const surrReach = (R, P) => Math.max(3.4 * R, R + SURR.siteClear + 6 * P); 
/** The grid shared by the neighbourhood streets and the surrounding lots. */
export function surrGrid(outer) {
  const [x0, y0, x1, y1] = bbox(outer), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, R = Math.hypot(x1 - x0, y1 - y0) / 2;
  const P = clamp(R * 0.2, 46, 110), lim = surrReach(R, P), N = Math.ceil(lim / P) + 1;
  const th = GM.obb(outer).ang;
  return { cx, cy, R, P, lim, N, th, ct: Math.cos(th), st: Math.sin(th) };
}
function segHitsBox(ax, ay, bx, by, hu, hv) {
  let t0 = 0, t1 = 1; const dx = bx - ax, dy = by - ay;
  const clip = (p, q) => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
    return true;
  };
  return clip(-dx, ax + hu) && clip(dx, hu - ax) && clip(-dy, ay + hv) && clip(dy, hv - ay);
}
function segBoxDist(ax, ay, bx, by, hu, hv) {
  if (segHitsBox(ax, ay, bx, by, hu, hv)) return 0;
  const pd = (x, y) => Math.hypot(Math.max(Math.abs(x) - hu, 0), Math.max(Math.abs(y) - hv, 0));
  let d = Math.min(pd(ax, ay), pd(bx, by));
  for (const [qx, qy] of [[hu, hv], [-hu, hv], [hu, -hv], [-hu, -hv]]) d = Math.min(d, distToSeg([qx, qy], [ax, ay], [bx, by]));
  return d;
}
function makeObstacle(polys, clear) {
  return { clear, polys: polys.map(p => ({ outer: p.outer, holes: p.holes || [], rings: [p.outer, ...(p.holes || [])], bb: bbox(p.outer) })) };
}
/** Distance from an oriented rectangle {cx,cy,c,s,hu,hv} to an obstacle (0 when overlapping / containing). */
export function rectDist(r, ob) {
  const rad = Math.hypot(r.hu, r.hv); let best = Infinity;
  for (const p of ob.polys) {
    const b = p.bb, m = rad + ob.clear + 1;
    if (r.cx < b[0] - m || r.cx > b[2] + m || r.cy < b[1] - m || r.cy > b[3] + m) continue;
    if (inRing([r.cx, r.cy], p.outer) && !p.holes.some(h => inRing([r.cx, r.cy], h))) return 0;
    for (const ring of p.rings) {
      for (let i = 0, n = ring.length; i < n; i++) {
        const a = ring[i], c = ring[(i + 1) % n];
        const ax = (a[0] - r.cx) * r.c + (a[1] - r.cy) * r.s, ay = -(a[0] - r.cx) * r.s + (a[1] - r.cy) * r.c;
        const bx = (c[0] - r.cx) * r.c + (c[1] - r.cy) * r.s, by = -(c[0] - r.cx) * r.s + (c[1] - r.cy) * r.c;
        if (Math.min(ax, bx) > r.hu + ob.clear || Math.max(ax, bx) < -r.hu - ob.clear || Math.min(ay, by) > r.hv + ob.clear || Math.max(ay, by) < -r.hv - ob.clear) continue;
        const d = segBoxDist(ax, ay, bx, by, r.hu, r.hv); if (d < best) best = d; if (best === 0) return 0;
      }
    }
  }
  return best;
}

export const SURR = { siteClear: 16, roadClear: 6, lotY: 0.12 };

/** how far the plain town runs on beyond the detailed one: past every edge of the screen, whatever the zoom */
export const farReach = (R) => 9 * R;
/** The town beyond the detailed part: one plain block to a lot and straight streets on the same grid, light enough to run to the horizon. */
export function planFar(site) {
  const g = surrGrid(site.outer), far = farReach(g.R), N = Math.ceil(far / g.P) + 1, blocks = [], ways = [], w = (u, v) => [g.cx + u * g.ct - v * g.st, g.cy + u * g.st + v * g.ct], half = g.P / 2 - 6.5;
  for (let j = -N; j <= N; j++) for (let i = -N; i <= N; i++) {
    const d = Math.hypot(i, j) * g.P; if (d <= g.lim || d > far) continue;
    const r = makeRng(hashStr('far|' + i + ',' + j)); r(); r(); if (r() < 0.14) continue;
    const a = 2 * half * (0.6 + 0.3 * r()), b = 2 * half * (0.6 + 0.3 * r()), h = 5 + 17 * Math.pow(r(), 2.6), [x, y] = w(i * g.P + (r() - 0.5) * 6, j * g.P + (r() - 0.5) * 6), s = 0.9 + 0.1 * r(); blocks.push({ x, y, w: a, d: b, h, ang: g.th, s });
  }
  const chord = (rad, u) => Math.sqrt(Math.max(0, rad * rad - u * u));
  for (let k = -N - 1; k <= N; k++) {
    const u = (k + 0.5) * g.P, a = chord(g.lim, u), b = chord(far, u); if (b < 20) continue;
    for (const horiz of [false, true]) for (const [p, q] of a > 20 ? [[-b, -a], [a, b]] : [[-b, b]]) { const m = (p + q) / 2, [x, y] = horiz ? w(m, u) : w(u, m); ways.push({ x, y, len: q - p, ang: horiz ? g.th : g.th + Math.PI / 2 }); }
  }
  return { blocks, ways };
}

/** Loose grid of pale blocks / parks / tree clusters around the site, outside the site and the outside roads. */
export function planSurroundings(site, outside) {
  const outer = site.outer, [x0, y0, x1, y1] = bbox(outer);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, R = Math.hypot(x1 - x0, y1 - y0) / 2;
  const seed = [x0, y0, x1, y1, outer.length].map(v => Math.round(v)).join(',');
  const P = clamp(R * 0.2, 46, 110);
  const lim = surrReach(R, P), near = 1.7 * R;   // beyond `near` the town only stands for distance: one plain block on a lot
  const N = Math.ceil(lim / P) + 1;
  const th = GM.obb(outer).ang, ct = Math.cos(th), st = Math.sin(th);
  const obs = [makeObstacle([{ outer }], SURR.siteClear)];
  const keepRoads = outside && (outside.keep || outside.row);
  if (keepRoads && keepRoads.length) obs.push(makeObstacle(keepRoads, SURR.roadClear));
  const clearOf = r => obs.every(ob => rectDist(r, ob) >= ob.clear);

  const lots = [], blocks = [], trees = [], ponds = [];
  const baseHalf = P / 2 - 6.5;
  const place = (u, v) => [lotCx + u * ct - v * st, lotCy + u * st + v * ct];
  let lotCx = 0, lotCy = 0;
  const treeIn = (cr, hu, hv, n, minD, avoid) => {
    const pts = [];
    for (let k = 0, tries = 0; k < n && tries < n * 14; tries++) {
      const u = (cr() * 2 - 1) * (hu - 3), v = (cr() * 2 - 1) * (hv - 3);
      if (avoid && Math.abs(u - avoid.u) < avoid.hu + 2.5 && Math.abs(v - avoid.v) < avoid.hv + 2.5) continue;
      if (pts.some(q => Math.hypot(q[0] - u, q[1] - v) < minD)) continue;
      pts.push([u, v]); k++;
    }
    for (const [u, v] of pts) { const [x, y] = place(u, v); trees.push({ x, y, s: 2.3 + cr() * 2.0, y0: SURR.lotY, pick: cr() }); }
  };

  for (let j = -N; j <= N; j++) for (let i = -N; i <= N; i++) {
    const gx = i * P, gy = j * P, ccx = cx + gx * ct - gy * st, ccy = cy + gx * st + gy * ct;
    const dc = Math.hypot(ccx - cx, ccy - cy); if (dc > lim) continue;
    const cr = makeRng(hashStr(seed + '|' + i + ',' + j)); cr(); cr(); cr();
    const kind = cr(), jx = (cr() - 0.5) * 1.6, jy = (cr() - 0.5) * 1.6;
    let hu = baseHalf * (0.85 + 0.15 * cr()), hv = baseHalf * (0.85 + 0.15 * cr());
    if (kind < 0.06) continue;                                           // empty cell
    lotCx = ccx + jx * ct - jy * st; lotCy = ccy + jx * st + jy * ct;
    let ok = false;
    for (const f of [1, 0.7, 0.5]) {
      if (hu * f < 8 || hv * f < 8) break;
      if (clearOf({ cx: lotCx, cy: lotCy, c: ct, s: st, hu: hu * f, hv: hv * f })) { hu *= f; hv *= f; ok = true; break; }
    }
    if (!ok) continue;
    const fall = clamp((dc - (R + SURR.siteClear)) / Math.max(1, lim - R - SURR.siteClear), 0, 1);
    if (kind < 0.16) {                                                    // small park / tree cluster
      const park = kind < 0.11;
      lots.push({ x: lotCx, y: lotCy, hu, hv, ang: th, park: true });
      let avoid = null;
      if (park && cr() < 0.45 && hu > 14 && hv > 14) {
        const pu = (cr() - 0.5) * hu * 0.5, pv = (cr() - 0.5) * hv * 0.5, phu = hu * (0.22 + 0.1 * cr()), phv = hv * (0.18 + 0.1 * cr()), [px, py] = place(pu, pv);
        ponds.push({ x: px, y: py, hu: phu, hv: phv, ang: th }); avoid = { u: pu, v: pv, hu: phu, hv: phv };
      }
      treeIn(cr, hu, hv, park ? 3 + Math.floor(cr() * 5) : 1 + Math.floor(cr() * 3), 10, avoid); // a few trees at random spots (context only, no rows)
      continue;
    }
    lots.push({ x: lotCx, y: lotCy, hu, hv, ang: th, park: false });
    let h = 6 + 24 * Math.pow(cr(), 2.6); h = Math.max(6, h * (1 - 0.35 * fall));
    if (cr() < 0.05) h = Math.max(h, 20 + cr() * 10);
    h = Math.round(h * 2) / 2;
    const shade = () => 0.9 + 0.1 * cr();
    const box = (u, v, w, d, hh, y0b = SURR.lotY) => {
      const [x, y] = place(u, v), s = shade();
      blocks.push({ x, y, w, d, h: hh, y0: y0b, ang: th, col: [s, s, s * (0.985 + 0.015 * cr())] });
    };
    const variant = dc > near ? 0 : cr();
    if (variant < 0.5) {
      const w = 2 * hu * (0.62 + 0.28 * cr()), d = 2 * hv * (0.62 + 0.28 * cr());
      const u = (cr() - 0.5) * (2 * hu - w - 3), v = (cr() - 0.5) * (2 * hv - d - 3);
      box(u, v, w, d, h);
      if (dc <= near && h > 14 && cr() < 0.6) box(u, v, w * 0.6, d * 0.6, 2 + h * 0.2, SURR.lotY + h);
    } else if (variant < 0.8) {
      const alongU = hu >= hv, hh2 = Math.max(6, Math.round(h * (0.5 + 0.5 * cr()) * 2) / 2);
      const L1 = 2 * (alongU ? hu : hv) * 0.44, T = 2 * (alongU ? hv : hu) * (0.6 + 0.28 * cr()), gap = 4, off = (L1 + gap) / 2;
      if (alongU) { box(-off, 0, L1, T, h); box(off, 0, L1, T, hh2); } else { box(0, -off, T, L1, h); box(0, off, T, L1, hh2); }
    } else {
      const hh2 = Math.max(6, Math.round(h * 0.75 * 2) / 2), sx = cr() < 0.5 ? 1 : -1, sy = cr() < 0.5 ? 1 : -1;
      const wA = 2 * hu * 0.86, dA = 2 * hv * 0.36, wB = 2 * hu * 0.36, dB = 2 * hv * 0.86;
      box(0, sy * (hv * 0.86 - dA / 2), wA, dA, h);
      box(sx * (hu * 0.86 - wB / 2), 0, wB, dB - dA * 0.9, hh2);
    }
  }

  // (no street-tree rows along the outside roads: evenly spaced dots read as noise on a context map)
  if (false && outside) {
    const rb = bbsOf(outside.row), sitePoly = { outer };
    let count = 0;
    for (const s of outside.strokes) {
      const total = pathLen(s.path), off = s.row / 2 + 2.4;
      for (let d = 6, k = 0; d < total - 4 && count < 900; d += 13 + (k++ % 3) * 2) {
        const q = pointAlong(s.path, d); if (!q) continue;
        for (const side of [-1, 1]) {
          const p = [q.x - Math.sin(q.ang) * side * off, q.y + Math.cos(q.ang) * side * off];
          if (Math.abs(p[0] - cx) > lim + 40 || Math.abs(p[1] - cy) > lim + 40) continue;
          if (inPoly(p, sitePoly) || GM.distToPoly(p, sitePoly) < 4) continue;
          if (distToPolys(p, outside.row, rb, 3) < 1.6) continue;
          count++; trees.push({ x: p[0], y: p[1], s: 1.9 + ((hashStr(p[0].toFixed(1) + p[1].toFixed(1)) % 100) / 100) * 1.0, y0: 0.18, pick: ((hashStr('t' + p[0].toFixed(1)) % 100) / 100) });
        }
      }
    }
  }
  const cap = 2600; if (trees.length > cap) trees.length = cap;
  const bounds = [cx - lim, cy - lim, cx + lim, cy + lim];
  return { lots, blocks, trees, ponds, bounds, lim, pitch: P, angle: th, stats: { lots: lots.length, blocks: blocks.length, trees: trees.length } };
}
