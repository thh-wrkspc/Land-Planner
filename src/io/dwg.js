// DWG reader (AutoCAD up to 2018+) via LibreDWG WASM. Node + browser. Returns boundary candidates in drawing units.
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { isRoadLayerName } from './context.js';
import { findLand } from './land.js';
import { scanString } from './textscan.js';
export { extractContext, roadWidthFromText } from './context.js';

const ringArea = r => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return a / 2; };

function tessellate(vs, closed) {
  const out = [];
  const n = vs.length;
  for (let i = 0; i < n; i++) {
    const a = vs[i], b = vs[(i + 1) % n];
    out.push([a.x, a.y]);
    if (!closed && i === n - 1) break;
    const bulge = a.bulge || 0;
    if (Math.abs(bulge) > 1e-9) {
      const dx = b.x - a.x, dy = b.y - a.y, c = Math.hypot(dx, dy);
      const theta = 4 * Math.atan(bulge), r = c / (2 * Math.sin(theta / 2));
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, h = r * Math.cos(theta / 2);
      const cx = mx - (dy / c) * h * Math.sign(1), cy = my + (dx / c) * h;
      const a0 = Math.atan2(a.y - cy, a.x - cx), steps = Math.max(2, Math.ceil(Math.abs(theta) / (Math.PI / 24)));
      for (let k = 1; k < steps; k++) { const t = a0 + theta * k / steps; out.push([cx + Math.abs(r) * Math.cos(t), cy + Math.abs(r) * Math.sin(t)]); }
    }
  }
  return out;
}

export async function parseDWG(arrayBuffer) {
  const lib = await LibreDwg.create(typeof window !== 'undefined' ? './wasm' : undefined);
  const data = lib.dwg_read_data(arrayBuffer, Dwg_File_Type.DWG);
  const db = lib.convert(data);
  const polygons = [], texts = [], lines = [], dims = [], layerCount = {};
  const pushLine = (layer, block, pts, closed) => { if (pts.length >= 2 && pts.every((p) => isFinite(p[0]) && isFinite(p[1]))) lines.push({ layer, block, pts, closed }); };
  for (const b of db.tables.BLOCK_RECORD.entries) {
    for (const e of b.entities || []) {
      layerCount[e.layer] = (layerCount[e.layer] || 0) + 1;
      if ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') && e.vertices && e.vertices.length >= 3) {
        const closed = !!(e.flag & 1) || !!(e.flag & 512);
        const ring = tessellate(e.vertices, closed);
        const a = Math.abs(ringArea(ring));
        if (closed && a > 0) polygons.push({ layer: e.layer, block: b.name, ring: ringArea(ring) < 0 ? ring.reverse() : ring, closed, area: a });
        if (!closed) pushLine(e.layer, b.name, ring, false); // open polylines: outside-road candidates (see extractContext)
      } else if ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') && e.vertices && e.vertices.length === 2) {
        pushLine(e.layer, b.name, tessellate(e.vertices, false), false);
      } else if (e.type === 'LINE' && e.startPoint && e.endPoint) {
        pushLine(e.layer, b.name, [[e.startPoint.x, e.startPoint.y], [e.endPoint.x, e.endPoint.y]], false);
      } else if (e.type === 'ARC' && e.center && e.radius > 0 && isFinite(e.startAngle) && isFinite(e.endAngle)) {
        let a0 = e.startAngle, a1 = e.endAngle; while (a1 <= a0) a1 += Math.PI * 2;
        const n = Math.max(2, Math.ceil((a1 - a0) / (Math.PI / 24))), pts = [];
        for (let i = 0; i <= n; i++) { const t = a0 + ((a1 - a0) * i) / n; pts.push([e.center.x + e.radius * Math.cos(t), e.center.y + e.radius * Math.sin(t)]); }
        pushLine(e.layer, b.name, pts, false);
      } else if (e.type === 'DIMENSION' && e.measurement > 0) {
        dims.push({ measured: e.measurement, text: String(e.text || ''), block: e.name });   // the written size is in the text of its own block
      } else if ((e.type === 'TEXT' || e.type === 'MTEXT') && e.text) {
        texts.push({ layer: e.layer, block: b.name, text: String(e.text), xy: [(e.insertionPoint || e.startPoint || {}).x, (e.insertionPoint || e.startPoint || {}).y] });
      }
    }
  }
  const whole = placed(db.tables.BLOCK_RECORD.entries, { polygons, lines, texts });
  return { whole, insUnits: db.header?.INSUNITS, layers: Object.entries(layerCount).map(([name, count]) => ({ name, count })), polygons, texts, lines, dims };
}

/** The model as it is seen on screen: what lies in the model itself plus every block that is placed in it, moved, turned and scaled as placed (blocks inside blocks too).
 *  A plan is often drawn half in the model and half in such a block. `from` = the same shape in its own block, when it is only moved or turned. null when no block is placed. */
function placed(records, own) {
  const by = new Map(records.map((r) => [r.name, r])), model = records.find((r) => /^\*model_space$/i.test(r.name)); if (!model) return null;
  const sort = (list) => { const m = new Map(); for (const x of list) { if (!m.has(x.block)) m.set(x.block, []); m.get(x.block).push(x); } return m; };
  const P = sort(own.polygons), L = sort(own.lines), T = sort(own.texts), out = { polygons: [], lines: [], texts: [] }; let blocks = 0;
  const walk = (name, to, size, depth) => {
    for (const p of P.get(name) || []) { const ring = p.ring.map(to); out.polygons.push({ ...p, block: undefined, ring: ringArea(ring) < 0 ? ring.reverse() : ring, area: p.area * size * size, ...(depth && Math.abs(size - 1) < 1e-3 && { from: p }) }); }
    for (const l of L.get(name) || []) out.lines.push({ ...l, block: undefined, pts: l.pts.map(to) });
    for (const t of T.get(name) || []) out.texts.push({ ...t, block: undefined, xy: to(t.xy) });
    if (depth > 5) return;
    for (const e of by.get(name)?.entities || []) {
      const b = e.type === 'INSERT' && by.get(e.name); if (!b || !e.insertionPoint || out.lines.length + out.polygons.length > 40000) continue;
      const o = b.basePoint || { x: 0, y: 0 }, a = e.rotation || 0, c = Math.cos(a), s = Math.sin(a), sx = e.xScale || 1, sy = e.yScale || 1; blocks++;
      walk(e.name, ([x, y]) => { const u = (x - o.x) * sx, v = (y - o.y) * sy; return to([e.insertionPoint.x + u * c - v * s, e.insertionPoint.y + u * s + v * c]); }, size * Math.sqrt(Math.abs(sx * sy)), depth + 1);
    }
  };
  walk(model.name, (p) => p, 1, 0);
  return blocks ? out : null;
}
/** What surrounds this outline, in the same position: the whole model for one that was found there, otherwise the drawing as it is stored. */
export const around = (parsed, c) => (c?.whole ? { ...parsed, ...parsed.whole } : parsed);

/** Work out the real drawing unit from annotation pairs such as "6.10" next to "[20']" (decimal metres vs feet-inch text).
 *  INSUNITS in Indian drawings is often wrong, so annotations win. Returns {unit:'m'|'ft'|null, evidence}. */
export function detectUnits(parsed) {
  const pairs = pairedNotes(parsed); if (pairs.unit) return pairs;
  // a dimension knows the length it measures in the drawing, and its text says what that is in feet: 9.14 measured, "[30']" written = metres
  const wrote = new Map(); for (const t of parsed.texts || []) if (/^\*D/.test(t.block || '')) wrote.set(t.block, t.text);
  const k = []; for (const d of parsed.dims || []) { const m = String(wrote.get(d.block) || d.text).match(/(\d+(?:\.\d+)?)\s*'(?:\s*-?\s*(\d+(?:\.\d+)?)\s*")?/); if (m) k.push((+m[1] + (m[2] ? m[2] / 12 : 0)) * 0.3048 / d.measured); }
  if (k.length >= 5) {
    k.sort((a, b) => a - b); const mid = k[k.length >> 1];
    for (const [unit, v] of [['m', 1], ['ft', 0.3048], ['in', 0.0254], ['cm', 0.01], ['mm', 0.001]]) if (Math.abs(mid / v - 1) < 0.05) return { unit, evidence: `${k.length} dimensions with their length in feet` };
  }
  return pairs;
}
function pairedNotes(parsed) {
  const clean = t => String(t).replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '').trim();
  const dec = [], ft = [];
  for (const t of parsed.texts || []) {
    const x = clean(t.text), [px, py] = t.xy; if (!isFinite(px) || !isFinite(py)) continue;
    let m;
    if ((m = x.match(/^\[?\s*(\d+)\s*'(?:\s*-?\s*(\d+(?:\.\d+)?)\s*")?\s*\]?$/))) ft.push({ v: +m[1] + (m[2] ? +m[2] / 12 : 0), x: px, y: py });
    else if (/^\d{1,3}\.\d{1,2}$/.test(x)) dec.push({ v: +x, x: px, y: py });
  }
  if (ft.length < 5 || dec.length < 5) return { unit: null, evidence: 'no paired annotations' };
  const ratios = [];
  for (const f of ft) {
    let best = null, bd = 1e18;
    for (const d of dec) { const dd = Math.hypot(d.x - f.x, d.y - f.y); if (dd < bd) { bd = dd; best = d; } }
    if (best && bd < 8 && f.v > 3) ratios.push(best.v / f.v);
  }
  if (ratios.length < 5) return { unit: null, evidence: 'too few pairs' };
  ratios.sort((a, b) => a - b);
  const med = ratios[ratios.length >> 1];
  if (Math.abs(med - 0.3048) < 0.03) return { unit: 'm', evidence: `${ratios.length} annotation pairs: decimal value \u2248 0.3048 \u00d7 feet text` };
  if (Math.abs(med - 1) < 0.08) return { unit: 'ft', evidence: `${ratios.length} annotation pairs: decimal value \u2248 feet text` };
  return { unit: null, evidence: 'ratio ' + med.toFixed(3) };
}

/** The outlines that can be the land, best first (see land.js). */
export const boundaryCandidates = (parsed) => (parsed.land ||= findLand(parsed));

/** Facts the architect wrote in the drawing itself: plot sizes (20'x50'), road widths ("9 meter road"), gardens, STP.
 *  Counted from the text entities, so they change with every DWG that is loaded. */
/** Test for "inside the box of the best-match land boundary" (drawing units). Without a boundary everything counts. */
function insideBest(parsed) {
  const best = boundaryCandidates(parsed)[0]?.ring; if (!best) return () => true;
  const x0 = Math.min(...best.map(q => q[0])), x1 = Math.max(...best.map(q => q[0])), y0 = Math.min(...best.map(q => q[1])), y1 = Math.max(...best.map(q => q[1]));
  return (p) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1;
}

/** Counts real plots from the plot divider lines. A label such as 20'x50' is written once per plot OR once per row, so label counts are not plot counts.
 *  Dividers with the same extent form one strip; the gap between two dividers is a plot width; the extent is the strip depth, which is one plot, or two plots back to back
 *  (100 ft = 2 x 50 ft, 85 ft = 40 + 45 ft). Widths and depths are only accepted when the drawing labels such a size, so street gaps and odd lines are not counted.
 *  `toM` = metres per drawing unit. Returns Map 'WxD' (feet) -> plot count, or null when the drawing has no divider layer. */
function countPlotsFromDividers(parsed, labelTypes, toM) {
  const FT = 0.3048, lines = [];
  const inside = insideBest(parsed); // only dividers inside the land boundary: a drawing can hold a copy or a detail of the layout elsewhere
  for (const l of parsed.lines || []) {
    if (!/plot ?line/i.test(l.layer || '')) continue;
    for (let i = 0; i + 1 < (l.pts || []).length; i++) {
      if (!inside(l.pts[i]) || !inside(l.pts[i + 1])) continue;
      const [a, b] = [l.pts[i].map(v => v * toM), l.pts[i + 1].map(v => v * toM)], dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]);
      if (dy < 0.05 * dx && dx > 3) lines.push({ o: 'h', c: (a[1] + b[1]) / 2, a: Math.min(a[0], b[0]), b: Math.max(a[0], b[0]) });
      else if (dx < 0.05 * dy && dy > 3) lines.push({ o: 'v', c: (a[0] + b[0]) / 2, a: Math.min(a[1], b[1]), b: Math.max(a[1], b[1]) });
    }
  }
  if (!lines.length || !labelTypes.length) return null;
  const out = new Map(), seen = [];
  // the same plot is often drawn by two groups of lines (a long divider through both back-to-back plots, and short ones): a plot whose centre is already taken is not counted twice
  const add = (w, d, n, o, along, across) => {
    for (let q = 0; q < n; q++) {
      const m = o === 'h' ? [along.a + (q + 0.5) * (along.b - along.a) / n, across] : [across, along.a + (q + 0.5) * (along.b - along.a) / n];
      if (seen.some(p => Math.hypot(p[0] - m[0], p[1] - m[1]) < 1.5)) continue;
      seen.push(m); const k = w + 'x' + d; out.set(k, (out.get(k) || 0) + 1);
    }
  };
  for (const o of ['h', 'v']) {
    const groups = [];
    for (const l of lines) if (l.o === o) { let g = groups.find(g => Math.abs(g.a - l.a) < 0.6 && Math.abs(g.b - l.b) < 0.6); if (!g) groups.push(g = { a: l.a, b: l.b, cs: [] }); g.cs.push(l.c); }
    for (const g of groups) {
      g.cs.sort((x, y) => x - y); const D = (g.b - g.a) / FT;
      for (let i = 1; i < g.cs.length; i++) {
        const w = (g.cs[i] - g.cs[i - 1]) / FT, ds = [...new Set(labelTypes.filter(t => Math.abs(t.w - w) <= 1.2).map(t => t.d))]; if (!ds.length) continue;
        const wl = labelTypes.find(t => Math.abs(t.w - w) <= 1.2).w, near = (x, y, tol) => Math.abs(x - y) <= tol;
        const mid = (g.cs[i] + g.cs[i - 1]) / 2, one = ds.find(d => near(D, d, 2.5)); if (one) { add(wl, one, 1, o, { a: g.a, b: g.b }, mid); continue; }
        const eq = ds.find(d => near(D, 2 * d, 3)); if (eq) { add(wl, eq, 2, o, { a: g.a, b: g.b }, mid); continue; }
        let pair = null; for (const d1 of ds) for (const d2 of ds) if (d1 <= d2 && near(D, d1 + d2, 3)) pair = pair || [d1, d2];
        if (pair) { const cut = g.a + pair[0] * FT; add(wl, pair[0], 1, o, { a: g.a, b: cut }, mid); add(wl, pair[1], 1, o, { a: cut, b: g.b }, mid); }
      }
    }
  }
  return out.size ? out : null;
}

export function extractDwgFacts(read, toM = 1) {
  const best = boundaryCandidates(read)[0], parsed = { ...around(read, best), land: read.land };
  const clean = t => String(t).replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '').trim();
  const plots = new Map(), plotsIn = new Map(), roads = new Map(), gardens = new Set(); let stp = null; const inB = insideBest(parsed);
  for (const t of parsed.texts || []) {
    const x = clean(t.text), here = !t.xy || inB(t.xy); // road labels outside the land boundary belong to another copy / detail in the drawing and are not counted (garden numbers are a set, so a copy cannot inflate them)
    let m = x.match(/^(\d{2})'\s*x\s*(\d{2,3})'(?:\s*0")?\s*(?:\(avg\.?\))?$/i);
    if (m) { const k = m[1] + 'x' + m[2]; plots.set(k, (plots.get(k) || 0) + 1); if (t.xy && inB(t.xy)) plotsIn.set(k, (plotsIn.get(k) || 0) + 1); continue; }
    m = x.match(/^(\d+(?:\.\d+)?)\s*(?:m|meter|metre)s?\s*(?:wide\s*)?(?:road|circulation)/i);
    if (m && !here) continue;
    if (m) { const w = +m[1]; roads.set(w, (roads.get(w) || 0) + 1); continue; }
    m = x.match(/^garden\s*(\d+)/i); if (m) { gardens.add(m[1]); continue; }
    m = x.match(/STP\s*\(?\s*([\d,]+)\s*sq\s*ft/i); if (m) stp = +m[1].replace(/,/g, '');
  }
  // label sizes (every size written in the drawing) tell WHICH sizes exist; the divider lines tell HOW MANY plots of each
  const labelTypes = [...plots.keys()].map(k => { const [w, d] = k.split('x').map(Number); return { w, d }; });
  const counted = countPlotsFromDividers(parsed, labelTypes, toM);
  const src = counted || (plotsIn.size ? plotsIn : plots), total = [...src.values()].reduce((a, n) => a + n, 0);
  const plotTypes = [...src.entries()].filter(([, n]) => counted ? n >= 0.02 * total : n >= 3).sort((a, b) => b[1] - a[1]).map(([k, n]) => { const [w, d] = k.split('x').map(Number); return { wft: w, dft: d, rows: n, plots: !!counted }; });
  if (!counted) { // the plots could not be counted: every size written inside the land, however it is written ("50' X 100'", "66'-6'' X 95'-6''", "PLOT SIZE - 7.62 X 18.29"); the short side is the front, in whole feet
    const n = new Map(), ft = (v, u) => Math.round(u === 'ft' ? v : v / 0.3048), inches = (x) => x.replace(/(\d+)\s*'\s*-?\s*(\d+(?:\.\d+)?)\s*(?:''|")/g, (_, f, i) => `${Math.round((+f + i / 12) * 100) / 100}'`);
    const read = (all) => { for (const t of parsed.texts || []) if (all || !t.xy || inB(t.xy)) for (const p of scanString(inches(clean(t.text))).plotSizes) { const s = [ft(p.w, p.unit), ft(p.d, p.unit)].sort((a, b) => a - b), k = s.join('x'); if (s[0] >= 10 && s[1] <= 200) n.set(k, (n.get(k) || 0) + 1); } };
    read(false); if (!n.size) read(true);
    const often = [...n].filter((e) => e[1] > 1);   // a size written once is an odd corner plot
    if (n.size) { plotTypes.length = 0; for (const [k, c] of (often.length ? often : [...n]).sort((a, b) => b[1] - a[1])) { const [w, d] = k.split('x').map(Number); plotTypes.push({ wft: w, dft: d, rows: c, plots: false }); } }
  }
  const roadWidths = [...roads.entries()].sort((a, b) => b[1] - a[1]).map(([w, n]) => ({ width: w, count: n }));
  return { plotTypes, roadWidths, gardens: gardens.size, stpSqft: stp };
}
