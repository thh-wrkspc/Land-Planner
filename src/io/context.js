// Outside-road ("context") extraction: pure JS, no DOM / WASM, works for DWG and DXF parse results.
//
//   extractContext(parsed, boundaryRing, opts) -> { roads:[{path,width,layer,source,length}], roadSideEdges:number[], notes:string[] }
//
// boundaryRing is in the APP frame (metres, translated). Drawing entities are converted into that frame with
//   p_app = p_drawing * opts.scale - opts.origin
// (opts.scale = metres per drawing unit, opts.origin = the [x, y] shift the app subtracted from the boundary).
// opts.block restricts DWG entities to the block that holds the boundary (DWG files often keep several
// unrelated copies of a layout in different blocks; only the boundary's own block shares its frame).
// Never throws: returns empty arrays when nothing credible is found.

const ROAD_RE = /road|(^|[^a-z])(row|rd|nh|sh|msh)([^a-z]|$)|r\.?o\.?w|street|carriageway|public|approach|existing|highway|(^|[^a-z])lane([^a-z]|$)|kerb|curb|pavement|asphalt|cent(re|er)[\s_-]?line|(^|[^a-z])cl([^a-z]|$)/i;
const EXCL_RE = /text|dim|anno|label|note|hatch|tree|elec|water|tank|sump|bldg|building|plot|defpoints|title|sheet|frame|grid|north|contour|level|manhole|tag|survey|boundary|area|garden|park|plc|trench|drain|sewer|pipe|cable|pole/i;
const CENTRE_RE = /cent(re|er)[\s_-]?line|(^|[^a-z])(cl|axis)([^a-z]|$)/i;
export const isRoadLayerName = (n) => ROAD_RE.test(String(n || '')) && !EXCL_RE.test(String(n || '').replace(/existing[\s_-]*(road|rd|street)/i, 'ROAD'));
const isExcludedLayer = (n) => EXCL_RE.test(String(n || ''));

const M_RE = /(\d+(?:\.\d+)?)\s*(?:m|mt|mtr|mtrs|mtr\.|meter|metre|meters|metres)\.?\s*(?:wide\s*)?(?:proposed\s*|public\s*|existing\s*|approach\s*|main\s*|bt\s*|cc\s*)?(?:road|rd|row|r\.?o\.?w|street|lane)/i;
const FT_RE = /(\d+(?:\.\d+)?)\s*(?:'|ft|feet|foot)\s*(?:wide\s*)?(?:road|rd|row|street|lane)/i;
const ROW_RE = /(?:r\.?o\.?w\.?|right of way)\s*[=:-]?\s*(\d+(?:\.\d+)?)\s*(?:m|mt|mtr|meter|metre)?/i;
const clean = (t) => String(t || '').replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '').trim();
/** Width in metres written in a text like "24 M WIDE ROAD" / "30 ft road" / "ROW 18 m"; null if none. */
export function roadWidthFromText(raw) {
  const t = clean(raw); let m;
  if ((m = t.match(M_RE))) return +m[1];
  if ((m = t.match(FT_RE))) return +m[1] * 0.3048;
  if ((m = t.match(ROW_RE))) return +m[1];
  return null;
}

/* ---------- small geometry kit ---------- */
const hyp = Math.hypot;
function pip(p, r) { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
function segNear(p, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy; let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t)); const qx = a[0] + t * dx, qy = a[1] + t * dy; return { d: hyp(p[0] - qx, p[1] - qy), q: [qx, qy], t }; }
function distRing(p, r) { let m = 1e18; for (let i = 0; i < r.length; i++) { const s = segNear(p, r[i], r[(i + 1) % r.length]); if (s.d < m) m = s.d; } return m; }
function nearestOnPath(p, path) {
  let best = { d: 1e18, q: null, tx: 1, ty: 0 };
  for (let i = 1; i < path.length; i++) {
    const s = segNear(p, path[i - 1], path[i]);
    if (s.d < best.d) { const dx = path[i][0] - path[i - 1][0], dy = path[i][1] - path[i - 1][1], l = hyp(dx, dy) || 1; best = { d: s.d, q: s.q, tx: dx / l, ty: dy / l }; }
  }
  return best;
}
const pathLen = (pts) => { let l = 0; for (let i = 1; i < pts.length; i++) l += hyp(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return l; };
function dp(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [i, j] = st.pop(); let md = 0, mi = -1;
    for (let k = i + 1; k < j; k++) { const d = segNear(pts[k], pts[i], pts[j]).d; if (d > md) { md = d; mi = k; } }
    if (md > tol && mi > 0) { keep[mi] = 1; st.push([i, mi], [mi, j]); }
  }
  return pts.filter((_, i) => keep[i]);
}
/** points every ~step metres along a path, with unit tangents. */
function sampleAlong(path, step) {
  const out = []; let next = 0, acc = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], L = hyp(b[0] - a[0], b[1] - a[1]); if (L < 1e-9) continue;
    const tx = (b[0] - a[0]) / L, ty = (b[1] - a[1]) / L;
    while (next <= acc + L + 1e-9) { const s = Math.min(L, next - acc); out.push({ p: [a[0] + tx * s, a[1] + ty * s], tx, ty }); next += step; }
    acc += L;
  }
  const z = path[path.length - 1], last = out[out.length - 1];
  if (path.length >= 2 && (!last || hyp(last.p[0] - z[0], last.p[1] - z[1]) > step * 0.4)) { const a = path[path.length - 2], l = hyp(z[0] - a[0], z[1] - a[1]) || 1; out.push({ p: z.slice(), tx: (z[0] - a[0]) / l, ty: (z[1] - a[1]) / l }); }
  return out;
}
function densify(pts, closed, maxStep) {
  const out = [], n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i]; out.push(a);
    if (i === n - 1 && !closed) break;
    const b = pts[(i + 1) % n], L = hyp(b[0] - a[0], b[1] - a[1]);
    if (L > maxStep) { const k = Math.min(400, Math.ceil(L / maxStep)); for (let s = 1; s < k; s++) out.push([a[0] + ((b[0] - a[0]) * s) / k, a[1] + ((b[1] - a[1]) * s) / k]); }
  }
  if (closed) out.push(pts[0]);
  return out;
}
const rnd = (v) => Math.round(v * 100) / 100;
const segInter = (a, b, c, d) => {
  const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0]; if (Math.abs(den) < 1e-12) return false;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
};
const pathsCross = (A, B) => { for (let i = 1; i < A.length; i++) for (let j = 1; j < B.length; j++) if (segInter(A[i - 1], A[i], B[j - 1], B[j])) return true; return false; };

/* ---------- main ---------- */
export function extractContext(parsed, boundaryRing, opts = {}) {
  const empty = () => ({ roads: [], roadSideEdges: [], notes: [] });
  try {
    const r = run(parsed, boundaryRing, opts) || empty(); if (r.roads.length) return r;
    // no road on a layer that is named like one: a pair of lines on any layer counts when the width written beside it ("30 M WIDE ROAD") is the width it is drawn with
    const any = run(parsed, boundaryRing, { ...opts, anyLayer: true }); return any?.roads.length ? any : r;
  } catch (e) { const r = empty(); r.notes.push('context extraction failed: ' + (e && e.message)); return r; }
}

function run(parsed, ring, opts) {
  const res = { roads: [], roadSideEdges: [], notes: [] };
  if (!parsed || !Array.isArray(ring) || ring.length < 3) return res;
  const R = opts.radius ?? 150, k = opts.scale ?? 1, [ox, oy] = opts.origin || [0, 0];
  const tf = (p) => [p[0] * k - ox, p[1] * k - oy];
  let bx0 = 1e18, by0 = 1e18, bx1 = -1e18, by1 = -1e18;
  for (const p of ring) { bx0 = Math.min(bx0, p[0]); by0 = Math.min(by0, p[1]); bx1 = Math.max(bx1, p[0]); by1 = Math.max(by1, p[1]); }
  const near = (p) => p[0] > bx0 - R && p[0] < bx1 + R && p[1] > by0 - R && p[1] < by1 + R;

  // 1. gather open lines (and closed polylines on road-named layers)
  let src = [];
  for (const l of parsed.lines || []) if (l.pts && l.pts.length >= 2) src.push({ layer: l.layer, block: l.block, pts: l.pts, closed: !!l.closed });
  for (const e of parsed.entities || []) if (e.kind === 'poly' && e.pts && e.pts.length >= 2 && (!e.closed || isRoadLayerName(e.layer))) src.push({ layer: e.layer, pts: e.pts, closed: !!e.closed });
  for (const p of parsed.polygons || []) if (p.ring && p.ring.length >= 3 && isRoadLayerName(p.layer)) src.push({ layer: p.layer, block: p.block, pts: p.ring, closed: p.closed !== false });
  if (opts.block != null && src.some((s) => s.block != null)) src = src.filter((s) => s.block === opts.block);
  let texts = (parsed.texts || []).filter((t) => t && t.xy && isFinite(t.xy[0]) && isFinite(t.xy[1]));
  if (opts.block != null && texts.some((t) => t.block != null)) texts = texts.filter((t) => t.block === opts.block);

  // 2. keep only the parts outside the boundary (not coincident with it) and within R metres of it
  const runs = [];
  for (const s of src) {
    if (!opts.anyLayer && isExcludedLayer(s.layer) && !isRoadLayerName(s.layer)) continue;
    const pts = s.pts.map(tf);
    if (!pts.some(near)) continue;
    const dense = densify(pts, s.closed, 3);
    let cur = [];
    const flush = () => { if (cur.length >= 2) runs.push({ layer: s.layer, pts: cur }); cur = []; };
    for (const p of dense) {
      const ok = near(p) && !pip(p, ring) && (() => { const d = distRing(p, ring); return d >= 0.6 && d <= R; })();
      if (ok) cur.push(p); else flush();
    }
    flush();
  }
  // stitch end-to-end pieces of one layer, simplify, drop short ones
  const byLayer = new Map();
  for (const r of runs) (byLayer.get(r.layer) || byLayer.set(r.layer, []).get(r.layer)).push(r.pts);
  const lines = [];
  for (const [layer, list] of byLayer) {
    let ch = list.slice(), merged = true;
    while (merged && ch.length > 1) {
      merged = false;
      outer: for (let i = 0; i < ch.length; i++) for (let j = i + 1; j < ch.length; j++) {
        const A = ch[i], B = ch[j], a0 = A[0], a1 = A[A.length - 1], b0 = B[0], b1 = B[B.length - 1];
        let m = null;
        if (hyp(a1[0] - b0[0], a1[1] - b0[1]) < 1.2) m = A.concat(B.slice(1));
        else if (hyp(a1[0] - b1[0], a1[1] - b1[1]) < 1.2) m = A.concat(B.slice(0, -1).reverse());
        else if (hyp(a0[0] - b1[0], a0[1] - b1[1]) < 1.2) m = B.concat(A.slice(1));
        else if (hyp(a0[0] - b0[0], a0[1] - b0[1]) < 1.2) m = B.slice().reverse().concat(A.slice(1));
        if (m) { ch.splice(j, 1); ch[i] = m; merged = true; break outer; }
      }
    }
    for (const c of ch) { const sp = dp(c, 0.35); const len = pathLen(sp); if (len >= 10) lines.push({ layer, pts: sp.map((p) => [rnd(p[0]), rnd(p[1])]), len, named: isRoadLayerName(layer) }); }
  }
  res.notes.push(`${lines.length} candidate outside line(s) within ${R} m`);
  if (!lines.length) return res;

  // text hints: widths written outside the boundary, e.g. "24 M WIDE ROAD"
  const hints = [];
  for (const t of texts) {
    const w = roadWidthFromText(t.text); if (w == null || w < 3 || w > 80) continue;
    const p = tf(t.xy); if (!near(p) || pip(p, ring)) continue;
    hints.push({ p, w });
  }

  // 3. parallel pairs -> centre line + width
  const cands = [];
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const A = lines[i], B = lines[j];
    const minLen = A.named || B.named ? 15 : 30;
    if (A.len < minLen || B.len < minLen) continue;
    const m = pairMatch(A, B);
    if (m) cands.push({ ...m, ai: i, bi: j });
  }
  cands.sort((x, y) => y.len - x.len);
  // share of a path already lying on an accepted road (within that road's half width + extra metres)
  const roads = [], covered = (path, extra) => { const sm = sampleAlong(path, 4); let c = 0; for (const s of sm) if (roads.some((r) => nearestOnPath(s.p, r.path).d <= r.width / 2 + extra)) c++; return sm.length ? c / sm.length : 0; };
  const usedLines = new Set();
  // the near side of a road is often the boundary itself: one line that runs along the land at the very width written between the two
  if (opts.anyLayer) for (const h of hints) {
    if (distRing(h.p, ring) > h.w) continue;
    const closed = [...ring, ring[0]], ends = [];   // ends of the pieces already taken: the same road goes on in the next line
    for (let first = true; ; first = false) {
      let best = null;
      lines.forEach((l, i) => {
        if (l.len < 30 || usedLines.has(i)) return;
        if (first ? nearestOnPath(h.p, l.pts).d > h.w : !ends.some((e) => [l.pts[0], l.pts[l.pts.length - 1]].some((q) => hyp(q[0] - e[0], q[1] - e[1]) < 12))) return;
        let cur = [], top = [], miss = 0;
        for (const q of sampleAlong(l.pts, 4)) { const n = nearestOnPath(q.p, closed); if (Math.abs(n.d - h.w) <= Math.min(6, 0.2 * h.w) && Math.abs(n.tx * q.tx + n.ty * q.ty) > 0.97) { miss = 0; cur.push([(q.p[0] + n.q[0]) / 2, (q.p[1] + n.q[1]) / 2]); if (cur.length > top.length) top = cur; } else if (++miss > 4) cur = []; }   // a small kink in the boundary does not end the road
        const len = pathLen(top); if (len >= 30 && (!best || len > best.len)) best = { i, len, path: dp(top, 0.6) };
      });
      if (!best) break;
      usedLines.add(best.i); const l = lines[best.i].pts; ends.push(l[0], l[l.length - 1]);
      if (covered(best.path, 3) > 0.5) continue;
      roads.push({ path: best.path, width: h.w, layer: lines[best.i].layer, source: 'edge-pair', length: best.len, hintWidth: h.w });
    }
  }
  for (const c of cands) {
    if (covered(c.center, c.width / 2 + 1) > 0.5) continue;
    if (Math.min(...c.center.map((p) => distRing(p, ring))) > 60) continue; // must run alongside the site
    // reject strips that are cut across by many other lines (cadastral parcels, plot rows)
    let cross = 0; for (let q = 0; q < lines.length; q++) if (q !== c.ai && q !== c.bi && pathsCross(c.center, lines[q].pts)) cross++;
    if (cross > Math.max(1, c.len / 80)) continue;
    const hint = hints.filter((h) => nearestOnPath(h.p, c.center).d < 40).sort((a, b) => nearestOnPath(a.p, c.center).d - nearestOnPath(b.p, c.center).d)[0];
    const width = Math.round(c.width * 2) / 2;
    if (opts.anyLayer && !(hint && Math.abs(hint.w - width) <= 0.2 * hint.w)) continue;
    roads.push({ path: c.center, width: Math.max(4, width), layer: lines[c.ai].named ? lines[c.ai].layer : lines[c.bi].named ? lines[c.bi].layer : lines[c.ai].layer, source: 'edge-pair', length: c.len, hintWidth: hint ? hint.w : undefined });
    usedLines.add(c.ai); usedLines.add(c.bi);
  }
  // 4. single lines on road-named layers = centre lines (width from nearby text, else 12)
  lines.forEach((l, i) => {
    if (!l.named || l.len < 15 || usedLines.has(i) || covered(l.pts, 3) > 0.5) return;
    const hint = hints.filter((h) => nearestOnPath(h.p, l.pts).d < 40)[0];
    roads.push({ path: l.pts, width: hint ? hint.w : 12, layer: l.layer, source: hint ? 'layer+text' : 'layer', length: l.len });
    usedLines.add(i);
  });
  // 5. unnamed lines next to a "NN m wide road" text
  if (!opts.anyLayer) for (const h of hints) {
    let best = null, bd = 35;
    lines.forEach((l, i) => { if (l.named || l.len < 25) return; const d = nearestOnPath(h.p, l.pts).d; if (d < bd) { bd = d; best = i; } });
    if (best == null || usedLines.has(best) || covered(lines[best].pts, 3) > 0.5) continue;
    roads.push({ path: lines[best].pts, width: h.w, layer: lines[best].layer, source: 'text', length: lines[best].len });
    usedLines.add(best);
  }
  mergeRoads(roads);
  roads.sort((a, b) => b.length - a.length);
  res.roads = roads.slice(0, 12).map((r) => ({ path: r.path.map((p) => [rnd(p[0]), rnd(p[1])]), width: r.width, layer: r.layer, source: r.source, length: Math.round(r.length * 10) / 10, ...(r.hintWidth ? { hintWidth: r.hintWidth } : {}) }));
  res.roadSideEdges = sideEdges(ring, res.roads);
  return res;
}

/** Join road pieces that continue each other (end gap <= 12 m, similar width, similar heading). Mutates the array. */
function mergeRoads(roads) {
  const end = (r, head) => { const p = r.path, n = p.length, a = head ? p[0] : p[n - 1], b = head ? p[1] : p[n - 2], l = hyp(a[0] - b[0], a[1] - b[1]) || 1; return { a, u: [(a[0] - b[0]) / l, (a[1] - b[1]) / l] }; };
  for (let guard = 0; guard < 50; guard++) {
    let best = null;
    for (let i = 0; i < roads.length; i++) for (let j = i + 1; j < roads.length; j++) {
      const A = roads[i], B = roads[j];
      if (Math.abs(A.width - B.width) > Math.max(2.5, 0.35 * Math.max(A.width, B.width))) continue;
      for (const ha of [false, true]) for (const hb of [false, true]) {
        const ea = end(A, ha), eb = end(B, hb), gx = eb.a[0] - ea.a[0], gy = eb.a[1] - ea.a[1], g = hyp(gx, gy);
        if (g > 12 || ea.u[0] * eb.u[0] + ea.u[1] * eb.u[1] > -0.5) continue;
        if (g > 2 && ea.u[0] * gx + ea.u[1] * gy < 0) continue;
        if (!best || g < best.g) best = { i, j, ha, hb, g };
      }
    }
    if (!best) return;
    const A = roads[best.i], B = roads[best.j];
    const pa = best.ha ? A.path.slice().reverse() : A.path, pb = best.hb ? B.path.slice() : B.path.slice().reverse();
    const w = (A.width * A.length + B.width * B.length) / (A.length + B.length);
    const path = dp(pa.concat(pb), 0.3);
    roads[best.i] = { ...A, path, width: Math.round(w * 2) / 2, length: pathLen(path), source: A.source, layer: A.length >= B.length ? A.layer : B.layer };
    roads.splice(best.j, 1);
  }
}

/** Two roughly parallel, laterally-offset lines -> centre line, width. null if not a credible pair. */
function pairMatch(A, B) {
  const [S, T] = A.len <= B.len ? [A, B] : [B, A];
  const sm = sampleAlong(S.pts, 3), ok = [];
  for (const s of sm) {
    const n = nearestOnPath(s.p, T.pts);
    if (!n.q || n.d < 5 || n.d > 50) { ok.push(null); continue; }
    const par = Math.abs(s.tx * n.tx + s.ty * n.ty); if (par < 0.93) { ok.push(null); continue; }
    const vx = (n.q[0] - s.p[0]) / n.d, vy = (n.q[1] - s.p[1]) / n.d;
    if (Math.abs(vx * s.tx + vy * s.ty) > 0.4) { ok.push(null); continue; } // nearest point must lie sideways, not along the line
    ok.push({ p: s.p, q: n.q, d: n.d });
  }
  // longest run of valid samples (tolerate one gap)
  let best = [], cur = [], gap = 0;
  for (const o of ok) {
    if (o) { cur.push(o); gap = 0; } else if (cur.length && ++gap <= 1) { /* bridge */ } else { if (cur.length > best.length) best = cur; cur = []; gap = 0; }
  }
  if (cur.length > best.length) best = cur;
  if (best.length < 9) return null; // ~27 m
  const ds = best.map((o) => o.d).sort((a, b) => a - b), w = ds[ds.length >> 1];
  if (ds[Math.floor(ds.length * 0.9)] - ds[Math.floor(ds.length * 0.1)] > Math.max(0.3 * w, 3)) return null; // width must be steady
  const center = dp(best.map((o) => [(o.p[0] + o.q[0]) / 2, (o.p[1] + o.q[1]) / 2]), 0.5);
  const len = pathLen(center);
  if (len < 25) return null;
  return { center, width: w, len };
}

/** Indices of ring edges that run along a road: roughly parallel, within max(width, 15) + 12 m of its centre line (the
 *  road edge may be a few metres off the boundary), in runs of at least 20 m. */
function sideEdges(ring, roads) {
  const n = ring.length; if (!n || !roads.length) return [];
  const flag = new Array(n).fill(false), len = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], L = hyp(b[0] - a[0], b[1] - a[1]); len[i] = L; if (L < 0.5) continue;
    const dx = (b[0] - a[0]) / L, dy = (b[1] - a[1]) / L, m = Math.max(3, Math.ceil(L / 2)); let hit = 0;
    for (let s = 0; s < m; s++) {
      const p = [a[0] + dx * L * ((s + 0.5) / m), a[1] + dy * L * ((s + 0.5) / m)];
      for (const r of roads) {
        const nn = nearestOnPath(p, r.path);
        if (nn.d <= Math.max(r.width, 15) + 12 && Math.abs(nn.tx * dx + nn.ty * dy) >= 0.866) { hit++; break; }
      }
    }
    flag[i] = hit / m >= 0.6;
  }
  // drop runs shorter than 20 m in total
  const out = []; let i0 = flag.findIndex((f) => !f); if (i0 < 0) i0 = 0;
  for (let c = 0; c < n;) {
    const i = (i0 + c) % n;
    if (!flag[i]) { c++; continue; }
    const run = []; let tot = 0;
    while (c < n && flag[(i0 + c) % n]) { run.push((i0 + c) % n); tot += len[(i0 + c) % n]; c++; }
    if (tot >= 20) out.push(...run);
  }
  return out.sort((a, b) => a - b);
}
