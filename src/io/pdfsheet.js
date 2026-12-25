// A small vector PDF writer for A3 drawing sheets. Pure JS (Node + browser), no dependencies.
// Everything is given in millimetres from the top left corner of the sheet; text uses the built-in Helvetica fonts, so lines and letters stay sharp at any zoom.
export const SHEET_W = 420, SHEET_H = 297; // A3 landscape
const PT = 72 / 25.4;

/* Advance widths of characters 32 to 126 (Adobe font metrics), 1/1000 of the font size */
const W_REG = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const W_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975,
  722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333,
  556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
const W_HIGH = { 0x96: 556, 0x97: 1000, 0xb0: 400, 0xb2: 333, 0xb7: 278, 0xd7: 584 };
const SPECIAL = { '\u2013': '\x96', '\u2014': '\x97', '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"', '\u2265': '>=', '\u2264': '<=', '\u2192': '->', '\u2212': '-', '\u00a0': ' ' };
/** text in the one-byte encoding of the built-in fonts; a letter they do not have becomes "?" */
export const encode = (s) => [...String(s ?? '').replace(/[\r\n\t]+/g, ' ')].map((c) => SPECIAL[c] ?? (c.charCodeAt(0) <= 0x7e || (c.length === 1 && c.charCodeAt(0) >= 0xa1 && c.charCodeAt(0) <= 0xff) ? c : '?')).join('');
export function textWidth(s, size, bold = false) {
  const T = bold ? W_BOLD : W_REG; let w = 0;
  for (const c of encode(s)) { const n = c.charCodeAt(0); w += n <= 126 ? T[n - 32] ?? 0 : W_HIGH[n] ?? 556; }
  return (w * size) / 1000;
}
/** lines no wider than `width` */
export function wrapText(s, size, width, bold = false) {
  const lines = []; let cur = '';
  for (const word of String(s ?? '').split(/\s+/).filter(Boolean)) {
    const next = cur ? cur + ' ' + word : word;
    if (cur && textWidth(next, size, bold) > width) { lines.push(cur); cur = word; } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}
const n2 = (v) => { const s = v.toFixed(2); return s === '-0.00' ? '0' : s.replace(/\.?0+$/, ''); };
const rgb = (hex) => [1, 3, 5].map((i) => n2(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ');

/** a box with round corners as a ring */
export const round = (x, y, w, h, r) => [[x + w - r, y + r, -90], [x + w - r, y + h - r, 0], [x + r, y + h - r, 90], [x + r, y + r, 180]].flatMap(([cx, cy, a]) => Array.from({ length: 9 }, (_, j) => { const t = ((a + j * 11.25) * Math.PI) / 180; return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; }));

/** One sheet. Colours are "#rrggbb"; line widths and sizes are millimetres. */
export class Page {
  constructor() { this.out = ['1 J 1 j']; this.images = []; }
  xy(p) { return `${n2(p[0] * PT)} ${n2((SHEET_H - p[1]) * PT)}`; }
  save() { this.out.push('q'); }
  restore() { this.out.push('Q'); }
  clipRect(b) { this.out.push(`${this.xy([b.x, b.y + b.h])} ${n2(b.w * PT)} ${n2(b.h * PT)} re W n`); }
  clipRings(rings) { this.out.push(rings.filter((r) => r.length > 2).map((r) => r.map((p, i) => `${this.xy(p)} ${i ? 'l' : 'm'}`).join(' ') + ' h').join(' ') + ' W* n'); }
  /** a picture (JPEG file as bytes with its size in pixels), filling the box; what does not fit the shape of the box is cut off evenly. o: { r: corner radius } */
  image(img, x, y, w, h, o = {}) {
    const k = Math.max(w / img.w, h / img.h), W = img.w * k, H = img.h * k, name = 'I' + (this.images.push(img) - 1), r = o.r || 0;
    this.save(); if (r) this.clipRings([round(x, y, w, h, r)]); else this.clipRect({ x, y, w, h });
    this.out.push(`${n2(W * PT)} 0 0 ${n2(H * PT)} ${this.xy([x + (w - W) / 2, y + h + (H - h) / 2])} cm /${name} Do`); this.restore();
  }
  style(o) {
    const s = [];
    if (o.fill) s.push(`${rgb(o.fill)} rg`);
    if (o.stroke) s.push(`${rgb(o.stroke)} RG ${n2((o.w ?? 0.2) * PT)} w [${(o.dash || []).map((v) => n2(v * PT)).join(' ')}] 0 d`);
    return s.join(' ');
  }
  paint(o, even) { return o.fill && o.stroke ? (even ? 'B*' : 'B') : o.fill ? (even ? 'f*' : 'f') : 'S'; }
  /** closed rings painted together: an inner ring is a hole */
  rings(rings, o) {
    const d = rings.filter((r) => r.length > 2).map((r) => r.map((p, i) => `${this.xy(p)} ${i ? 'l' : 'm'}`).join(' ') + ' h').join(' ');
    if (d) this.out.push(`${this.style(o)} ${d} ${this.paint(o, true)}`);
  }
  path(pts, o) { if (pts.length > 1) this.out.push(`${this.style({ stroke: '#000000', ...o })} ${pts.map((p, i) => `${this.xy(p)} ${i ? 'l' : 'm'}`).join(' ')} S`); }
  line(x1, y1, x2, y2, o = {}) { this.path([[x1, y1], [x2, y2]], o); }
  rect(x, y, w, h, o) { this.rings([[[x, y], [x + w, y], [x + w, y + h], [x, y + h]]], o); }
  circle(x, y, r, o) {
    const k = r * 0.5523, P = (a, b) => this.xy([a, b]);
    this.out.push(`${this.style(o)} ${P(x + r, y)} m ${P(x + r, y + k)} ${P(x + k, y + r)} ${P(x, y + r)} c ${P(x - k, y + r)} ${P(x - r, y + k)} ${P(x - r, y)} c ${P(x - r, y - k)} ${P(x - k, y - r)} ${P(x, y - r)} c ${P(x + k, y - r)} ${P(x + r, y - k)} ${P(x + r, y)} c h ${this.paint(o)}`);
  }
  /** o: { bold, color, align: 'l' | 'c' | 'r', rot (degrees, clockwise on paper), mid: y is the middle of the letters, halo: a white edge behind the letters } */
  text(x, y, s, size, o = {}) {
    const t = encode(s); if (!t.trim()) return;
    const a = (-(o.rot || 0) * Math.PI) / 180, c = Math.cos(a), si = Math.sin(a);
    const along = o.align === 'c' ? -textWidth(s, size, o.bold) / 2 : o.align === 'r' ? -textWidth(s, size, o.bold) : 0, down = o.mid ? size * 0.36 : 0;
    const px = x * PT + (along * c + down * si) * PT, py = (SHEET_H - y) * PT + (along * si - down * c) * PT;
    const body = t.replace(/[\\()]/g, '\\$&'), at = `${c.toFixed(4)} ${si.toFixed(4)} ${(-si).toFixed(4)} ${c.toFixed(4)} ${n2(px)} ${n2(py)} Tm`;
    const font = `/${o.bold ? 'F2' : 'F1'} ${n2(size * PT)} Tf`;
    if (o.halo) this.out.push(`BT 1 1 1 RG ${n2(size * 0.32 * PT)} w [] 0 d 1 Tr ${font} ${at} (${body}) Tj 0 Tr ET`);
    this.out.push(`BT ${rgb(o.color || '#111111')} rg ${font} ${at} (${body}) Tj ET`);
  }
}

const bytes = (s) => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; };
async function deflate(u8) {
  if (typeof CompressionStream === 'undefined') return null;
  return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
}
/** the pages as one PDF file (Uint8Array) */
export async function toPdf(pages, { title = '', scale = 1 } = {}) {
  const parts = [], offs = []; let len = 0;
  const put = (x) => { const u = typeof x === 'string' ? bytes(x) : x; parts.push(u); len += u.length; };
  const obj = (n, ...body) => { offs[n] = len; put(`${n} 0 obj\n`); body.forEach(put); put('\nendobj\n'); };
  put('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  const first = 6;
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${first + i * 2} 0 R`).join(' ')}] >>`);
  obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  obj(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  obj(5, `<< /Title (${encode(title).replace(/[\\()]/g, '\\$&')}) >>`);
  const pics = new Map(); let next = first + pages.length * 2;              // the same picture on two pages is stored once
  for (const pg of pages) for (const m of pg.images) if (!pics.has(m)) pics.set(m, next++);
  for (let i = 0; i < pages.length; i++) {
    const n = first + i * 2, raw = bytes((scale === 1 ? '' : `${scale} 0 0 ${scale} 0 0 cm\n`) + pages[i].out.join('\n')), z = await deflate(raw), body = z || raw, xo = pages[i].images.map((m, k) => `/I${k} ${pics.get(m)} 0 R`).join(' ');
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n2(SHEET_W * PT * scale)} ${n2(SHEET_H * PT * scale)}] /Contents ${n + 1} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xo ? ` /XObject << ${xo} >>` : ''} >> >>`);
    obj(n + 1, `<< /Length ${body.length}${z ? ' /Filter /FlateDecode' : ''} >>\nstream\n`, body, '\nendstream');
  }
  for (const [m, n] of pics) obj(n, `<< /Type /XObject /Subtype /Image /Width ${m.w} /Height ${m.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${m.data.length} >>\nstream\n`, m.data, '\nendstream');
  const start = len, total = next;
  put(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let n = 1; n < total; n++) put(`${String(offs[n]).padStart(10, '0')} 00000 n \n`);
  put(`trailer\n<< /Size ${total} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  const all = new Uint8Array(len); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
  return all;
}
