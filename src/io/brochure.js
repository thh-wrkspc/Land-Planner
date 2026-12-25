// The brochure for the client: A4 pages, each filled by one picture or one plan. Pictures come from the 3D view (JPEG), plans and words are vector.
import { Page, SHEET_W as W, SHEET_H as H, textWidth, wrapText, toPdf, round } from './pdfsheet.js';
import { open, planInto, northArrow, TINT } from './drawingset.js';

const INK = '#1c1b1f', DIM = '#6b6870', GO = '#7b1e3a', SOFT = '#f8f1f2', PAPER = '#ffffff', M = 18;
const FT = 0.3048, int = (v) => Math.round(v || 0).toLocaleString('en-IN');
const title = (pg, t, sub) => { pg.text(M, 27, t, 12, { bold: true, color: INK }); if (sub) pg.text(M, 36, sub, 5, { color: DIM }); };
const fitText = (s, size, width, bold) => Math.min(size, (size * width) / Math.max(1, textWidth(s, size, bold)));
const card = (pg, x, y, w, h, fill = SOFT) => pg.rings([round(x, y, w, h, 5)], { fill });

/** which close look stands where, so that the lines from the places to them cross no other line and no other place. `spots` = the places, `xs` = the middles of the looks at height `y` */
export function lineUp(spots, xs, y) {
  const dist = (p, a, b) => { const x = b[0] - a[0], z = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * z) / (x * x + z * z || 1))); return Math.hypot(p[0] - a[0] - t * x, p[1] - a[1] - t * z); }, side = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const wide = Math.abs(xs[xs.length - 1] - xs[0]) || 1, end = (i) => [xs[i], y]; let best = null, low = Infinity;
  const cost = (o) => { let c = 0; o.forEach((s, i) => { c += Math.abs(spots[s][0] - xs[i]) / wide; o.forEach((q, j) => { if (j === i) return; if (dist(spots[q], spots[s], end(i)) < wide * 0.035) c += 20; if (j > i && side(spots[s], end(i), spots[q]) * side(spots[s], end(i), end(j)) < 0 && side(spots[q], end(j), spots[s]) * side(spots[q], end(j), end(i)) < 0) c += 50; }); }); return c; };
  const go = (o, rest) => { if (!rest.length) { const c = cost(o); if (c < low) { low = c; best = o; } return; } rest.forEach((s) => go([...o, s], rest.filter((q) => q !== s))); }; go([], spots.map((_, i) => i)); return best;
}
/** @param {{project:string, northDeg:number, northConfirmed:boolean, metric:boolean, hero:object, shots:{img:object,title:string,text:string}[]}} o */
export function brochurePages(L, o) {
  const set = open(L, o), { reg } = set, st = L.stats, pages = [], add = () => { const p = new Page(); pages.push(p); return p; }, area = (m2) => (o.metric ? `${int(m2)} sq m` : `${int(m2 / 0.09290304)} sq ft`), size = (w, d) => (o.metric ? `${+w.toFixed(1)} x ${+d.toFixed(1)} m` : `${Math.round(w / FT)} x ${Math.round(d / FT)} ft`), types = st.byType.filter((t) => t.achieved), T = new Map((o.types || []).map((t) => [t.id, t]));

  const figures = (pg, list, x, y, w, big = 6.4) => { const need = list.map(([a, b]) => Math.max(textWidth(a, big, true), textWidth(b, 4, false)) + 4), k = w / need.reduce((p, q) => p + q, 0); let at = x; list.forEach(([a, b], i) => { const cw = need[i] * k; pg.text(at, y, a, fitText(a, big, cw - 4, true), { bold: true, color: GO }); pg.text(at, y + big * 0.95, b, fitText(b, 4, cw - 4, false), { color: DIM }); at += cw; }); };

  // 1 the colony
  let pg = add(); pg.image(o.hero, 0, 0, W, 232); pg.rect(0, 226, W, H - 226, { fill: PAPER });
  const name = set.o.project; pg.text(M, 256, name, fitText(name, 19, 190, true), { bold: true, color: INK }); pg.text(M, 270, L.name, 6.5, { color: DIM });
  const open_ = Math.round(st.pct.open), four = [[int(reg.plots.length), 'plots'], [(st.siteArea / 4046.8564).toFixed(2), 'acres'], [`${open_} %`, 'gardens and play'], [String(L.site.gates?.length || 1), (L.site.gates?.length || 1) === 1 ? 'gate' : 'gates']];
  four.forEach(([n, t], i) => { const x = 222 + i * 51; pg.line(x - 7, 243, x - 7, 272, { stroke: '#e0dbd8', w: 0.3 }); pg.text(x, 257, n, 12, { bold: true, color: GO }); pg.text(x, 268, t, 4.6, { color: DIM }); });

  // 2 from the air: every place with its close look, joined by a line
  if (o.air) {
    pg = add(); pg.image(o.air.img, 0, 0, W, H); title(pg, 'Everything in one look'); const R = 27, cy = H - 48, of = o.air.looks.filter((s) => s.spot), step = of.length > 1 ? (W - 2 * M - 2 * R - 8) / (of.length - 1) : 0, X = (i) => (of.length > 1 ? M + 4 + R + i * step : W / 2), all = lineUp(of.map((s) => [s.spot[0] * W, s.spot[1] * H]), of.map((_, i) => X(i)), cy - R - 14).map((k) => of[k]);
    all.forEach((s, i) => { const a = s.spot[0] * W, b = s.spot[1] * H, cx = X(i), low = cy - R, turn = Math.max(b + 6, low - 14); for (const [c, w] of [['#ffffff', 1.7], [GO, 0.7]]) { pg.line(a, b, cx, turn, { stroke: c, w }); pg.line(cx, turn, cx, low, { stroke: c, w }); } pg.circle(a, b, 2.5, { fill: '#ffffff' }); pg.circle(a, b, 1.6, { fill: GO }); });
    all.forEach((s, i) => { const cx = X(i); pg.circle(cx, cy, R + 1.6, { fill: '#ffffff' }); pg.image(s.img, cx - R, cy - R, 2 * R, 2 * R, { r: R }); const w = textWidth(s.title, 5.4, true) + 12; pg.rings([round(cx - w / 2, cy + R - 3, w, 10, 5)], { fill: '#ffffff' }); pg.text(cx, cy + R + 4, s.title, 5.4, { bold: true, align: 'c' }); });
  }

  // the plan
  pg = add(); title(pg, 'The plan'); const side = 96, box = { x: M, y: 44, w: W - 2 * M - side - 10, h: H - 44 - M }; planInto(set, pg, box);
  let x = W - M - side, y = 52; if (set.o.northConfirmed) northArrow(pg, W - M - 10, 28, set.o.northDeg, set);
  pg.text(x, y, 'Plot sizes', 6, { bold: true }); y += 6; const rh = Math.min(13, 100 / types.length);
  types.forEach((t, i) => { pg.rings([round(x, y + 1, 8, rh - 4, 1.4)], { fill: TINT[i % TINT.length] }); const s = T.get(t.typeId); pg.text(x + 12, y + rh * 0.55, s ? size(s.w, s.d) : t.label, 4.6, { bold: true }); pg.text(x + side, y + rh * 0.55, `${int(t.achieved)} plots`, 4.4, { align: 'r', color: DIM }); y += rh; });
  const kinds = new Map(); for (const a of reg.places) { if (/utility|substation|plaza/.test(a.kind)) continue; const k = a.name.replace(/\s+\d+( \d+)*$/, '').replace(/^Garden .*/, 'Garden').replace(/^Commercial$/, 'Shops'), e = kinds.get(k) || { n: 0, nos: [] }; e.n++; e.nos.push(a.no); kinds.set(k, e); }
  y += 12; pg.text(x, y, 'In the colony', 6, { bold: true }); y += 5; const list = [...kinds], lh = Math.min(9.5, (H - M - y) / Math.max(1, list.length));
  for (const [k, e] of list) { const t = e.n > 1 ? `${e.n} ${k.toLowerCase()}${/s$/.test(k) ? '' : 's'}` : k; y += lh; pg.circle(x + 1.6, y - 1.6, 1.3, { fill: GO }); pg.text(x + 7, y, t, fitText(t, 4.6, side - 8, false)); }

  // what it is like to live there
  if (o.shots.length) { pg = add(); title(pg, 'Life in the colony'); const first = o.shots.length === 6 ? 4 : 5, s = o.shots.slice(0, first), top = 44, h = H - top - M, gap = 8, cap = 22, big = s.length < 3 ? (W - 2 * M - gap) / s.length : 214;
    const put = (q, bx, by, bw, bh) => { pg.image(q.img, bx, by, bw, bh - cap, { r: 5 }); pg.text(bx, by + bh - 14, q.title, 5.4, { bold: true }); pg.text(bx, by + bh - 8, wrapText(q.text, 4, bw - 2)[0], 4, { color: DIM }); const f = q.figs || []; if (bw > 150) figures(pg, f, bx + bw * 0.46, by + bh - 11, bw * 0.54); else if (f.length) { const t = f.slice(0, 2).map(([a, b], i) => (i ? `${a} ${b}` : a)).join(', '); pg.text(bx, by + bh - 1.5, t, fitText(t, 4.2, bw - 1, true), { bold: true, color: GO }); } };
    if (s.length < 3) s.forEach((q, i) => put(q, M + i * (big + gap), top, big, h)); else { put(s[0], M, top, big, h); const rest = s.slice(1), cols = rest.length > 2 ? 2 : 1, rows = Math.ceil(rest.length / cols), rw = (W - 2 * M - big - gap - (cols - 1) * gap) / cols, rr = (h - (rows - 1) * gap) / rows; rest.forEach((q, i) => put(q, M + big + gap + (i % cols) * (rw + gap), top + Math.floor(i / cols) * (rr + gap), rest.length === 3 && i === 2 ? rw * 2 + gap : rw, rr)); }
    // the other places, each with its figures
    const more = o.shots.slice(first); if (more.length) { pg = add(); title(pg, 'More for every day'); const cols = more.length === 4 ? 2 : more.length, rows = Math.ceil(more.length / cols), cw = (W - 2 * M - (cols - 1) * 10) / cols, ch = (h - (rows - 1) * 10) / rows, low = rows > 1 ? 32 : 46;
      more.forEach((q, i) => { const bx = M + (i % cols) * (cw + 10), by = top + Math.floor(i / cols) * (ch + 10); pg.image(q.img, bx, by, cw, ch - low, { r: 5 }); pg.text(bx, by + ch - low + 10, q.title, fitText(q.title, 7, cw - 2, true), { bold: true }); if (rows > 1) { pg.text(bx, by + ch - low + 17, wrapText(q.text, 4.4, cw * 0.4)[0], 4.4, { color: DIM }); figures(pg, q.figs || [], bx + cw * 0.44, by + ch - low + 11, cw * 0.56, 5.6); } else { pg.text(bx, by + ch - low + 18, wrapText(q.text, 4.6, cw - 2)[0], 4.6, { color: DIM }); figures(pg, q.figs || [], bx, by + ch - 8, cw, 6.4); } }); } }

  // one large picture to a page
  for (const s of o.wide || []) { pg = add(); pg.image(s.img, 0, 0, W, 232); pg.text(M, 258, s.title, 15, { bold: true, color: INK }); pg.text(M, 272, s.text, 6, { color: DIM }); if (s.figs?.length) figures(pg, s.figs, W - M - s.figs.length * 62, 259, s.figs.length * 62 + 5, 11); }

  // a home on every size of plot
  if (o.homes?.length) {
    pg = add(); title(pg, 'Your home here'); const hs = o.homes, cols = hs.length === 4 ? 2 : Math.min(3, hs.length), rows = Math.ceil(hs.length / cols), gap = 10, cw = (W - 2 * M - (cols - 1) * gap) / cols, ch = (H - 44 - M - (rows - 1) * gap) / rows, about = (id) => { const ps = reg.plots.filter((p) => p.typeId === id), n = (f) => ps.filter(f).length, c = n((p) => p.corner), g = n((p) => p.onPark); return [c && `${c} on a corner`, g && `${g} beside a garden`].filter(Boolean).join(', '); };
    hs.forEach((q, i) => { const bx = M + (i % cols) * (cw + gap), by = 44 + Math.floor(i / cols) * (ch + gap), s = T.get(q.typeId), t = types.find((k) => k.typeId === q.typeId); const say = q.note ? (s ? area(s.w * s.d) : '') : about(q.typeId); pg.image(q.img, bx, by, cw, ch - 31, { r: 5 }); if (say) pg.text(bx, by + ch - 2, say, fitText(say, 4.8, cw - 2, false), { color: DIM }); pg.text(bx, by + ch - 18, s ? size(s.w, s.d) : t.label, 8, { bold: true, color: GO }); pg.text(bx, by + ch - 9.5, `${q.note || `${s ? `${area(s.w * s.d)}, ` : ''}${int(t?.achieved)} plots`}`, 4.8, { bold: true }); });
  }

  // the plots
  pg = add(); title(pg, 'Choose your plot'); const north = set.o.northConfirmed && reg.plots.some((p) => /E/.test(p.facing || ''));
  const picks = [['Corner plots', 'Open on two sides', (p) => p.corner], ['Beside a garden', 'Green in front or next door', (p) => p.onPark], ['On the main road', 'Seen first, easy to reach', (p) => p.plc?.tags?.includes('road')], ...(north ? [['East side facing', 'Morning sun at the door', (p) => ['E', 'NE', 'SE'].includes(p.facing)]] : [])].map((q) => [...q, reg.plots.filter(q[2]).length]).filter((q) => q[3] > 0).slice(0, 4), pw = (W - 2 * M - (picks.length - 1) * 8) / Math.max(1, picks.length);
  const few = types.length < 3 && o.homes?.length;       // one or two sizes were already told on the page of homes
  if (few) picks.forEach(([t, s, f, n], i) => { const cw = (W - 2 * M - 10) / 2, ch = (H - 44 - M - 10) / 2, bx = M + (i % 2) * (cw + 10), by = 44 + Math.floor(i / 2) * (ch + 10), tx = bx + cw * 0.6; card(pg, bx, by, cw, ch); planInto(set, pg, { x: bx + 6, y: by + 6, w: cw * 0.6 - 14, h: ch - 12 }, { lit: f, names: false }); pg.text(tx, by + ch / 2 - 4, `${int(n)}`, 16, { bold: true, color: GO }); pg.text(tx, by + ch / 2 + 8, t, 6.2, { bold: true }); pg.text(tx, by + ch / 2 + 16, s, fitText(s, 4.4, cw * 0.4 - 8, false), { color: DIM }); });
  else picks.forEach(([t, s, f, n], i) => { const bx = M + i * (pw + 8); card(pg, bx, 44, pw, 132); planInto(set, pg, { x: bx + 6, y: 50, w: pw - 12, h: 84 }, { lit: f, names: false }); pg.text(bx + 8, 152, `${int(n)}`, 11, { bold: true, color: GO }); pg.text(bx + 8, 162, t, 5.2, { bold: true }); pg.text(bx + 8, 169, s, 4, { color: DIM }); });
  if (!few) { pg.text(M, 194, 'Plot sizes', 7, { bold: true }); const cw = Math.min(124, (W - 2 * M - (types.length - 1) * 6) / types.length), dm = Math.max(...types.map((t) => T.get(t.typeId)?.d || 18)), wide = Math.max(...types.map((t) => T.get(t.typeId)?.w || 12)), k = Math.min(38 / dm, Math.min(cw * 0.34, 32) / wide);
  types.forEach((t, i) => { const bx = M + i * (cw + 6), s = T.get(t.typeId) || { w: 9, d: 15 }, top = 200, stack = cw < 88; card(pg, bx, top, cw, H - M - top); const rw = s.w * k, rd = s.d * k; pg.rings([round(stack ? bx + 6 : bx + 10, top + 46 - rd, rw, rd, 1)], { fill: TINT[i % TINT.length], stroke: GO, w: 0.3 });
    const tx = stack ? bx + 6 : bx + 22 + wide * k, ty = stack ? top + 56 : top + 24, w = cw - (tx - bx) - 5; pg.text(tx, ty, size(s.w, s.d), fitText(size(s.w, s.d), stack ? 5.4 : 8, w, true), { bold: true }); pg.text(tx, ty + (stack ? 7 : 10), area(s.w * s.d), stack ? 4 : 5, { color: DIM }); pg.text(tx, ty + (stack ? 14 : 20), `${int(t.achieved)} plots`, stack ? 4.4 : 5.4, { bold: true, color: GO }); }); }
  // the evening
  if (o.night) { pg = add(); pg.image(o.night, 0, 0, W, H); pg.text(M, H - 32, name, fitText(name, 17, 230, true), { bold: true, color: '#ffffff' }); pg.text(M, H - 18, `${int(reg.plots.length)} plots on ${(st.siteArea / 4046.8564).toFixed(2)} acres`, 6.5, { color: '#d8d3d0' }); }
  const plain = new Set([pages[0], o.night && pages[pages.length - 1], o.air && pages[1]]);
  pages.forEach((p) => !plain.has(p) && p.text(W - M, H - 7, name, 3.4, { color: DIM, align: 'r' }));
  return pages;
}
export const brochurePdf = (L, o) => toPdf(brochurePages(L, o), { title: o.project, scale: 0.7071 });
