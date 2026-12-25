// The drawing set of one layout: A3 sheets for the client and the architect, as one vector PDF. Pure JS (Node + browser).
// Every figure is measured from the layout itself, so the set works for any site and any layout type.
import { Page, SHEET_W, SHEET_H, textWidth, wrapText, toPdf } from './pdfsheet.js';
import { SQFT_PER_M2, ACRE_M2, ringArea, ringPerimeter, ringCentroid, distToRing, pointInRing, signedArea, asPolygons, bboxOf } from './geom.js';
import { poleOfInaccessibility } from '../render3d/labels.js';
import { union, offset } from '../engine/geometry.js';
import { checkSection } from '../engine/streetSection.js';

const INK = '#111111', GREY = '#6b6b6b', ACCENT = '#7b1e3a';
const FILL = { road: '#e3e3e1', plot: '#ffffff', park: '#cfe3c0', kids: '#f3e3b0', sports: '#cfe0ea', temple: '#f0d3b8', utility: '#d9cfe6', substation: '#d9cfe6', other: '#efe6d6', verge: '#e4eedb', left: '#f2f2f0' };
const M = 7, TB = 17, PANEL = 84;                                                     // border, title block height, side panel width
const BODY = { x: M + 4, y: M + 4, w: SHEET_W - 2 * M - 8, h: SHEET_H - 2 * M - TB - 8 };
const PLAN = { ...BODY, w: BODY.w - PANEL - 5 }, SIDE = { x: BODY.x + BODY.w - PANEL, y: BODY.y, w: PANEL, h: BODY.h };
const SCALES = [200, 250, 300, 400, 500, 600, 750, 1000, 1250, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000, 20000];

const int = (v) => Math.round(v || 0).toLocaleString('en-IN'), f1 = (v) => (+v || 0).toFixed(1), f2 = (v) => (+v || 0).toFixed(2);
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const plotNo = (p) => String(p.id ?? '').replace(/^[A-Za-z]+[-_ ]?0*(?=\d)/, '');
const ringsOf = (poly) => asPolygons(poly).flatMap((p) => [p.outer, ...p.holes]);
const fillOf = (kind) => FILL[kind] || (/park|garden|green|lawn/.test(kind || '') ? FILL.park : FILL.other);
const upright = (deg) => { let a = ((deg % 360) + 360) % 360; if (a > 70 && a <= 250) a -= 180; return a > 180 ? a - 360 : a; };

/** The sides of a ring as a person would measure them: short pieces that bend gently belong to one curved side. */
export function sidesOf(ring, bend = 14) {
  const r = ring.filter((p, i) => dist(p, ring[(i + 1) % ring.length]) > 0.02), n = r.length;
  if (n < 3) return [];
  const dir = (i) => Math.atan2(r[(i + 1) % n][1] - r[i][1], r[(i + 1) % n][0] - r[i][0]);
  const turns = (i) => { let d = dir(i) - dir((i + n - 1) % n); while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return Math.abs(d) * 180 / Math.PI; };
  const corners = r.map((_, i) => i).filter((i) => turns(i) >= bend);
  if (!corners.length) return [];
  return corners.map((from, k) => {
    const to = corners[(k + 1) % corners.length], pts = [r[from]];
    for (let i = from; i !== to || pts.length === 1; ) { i = (i + 1) % n; pts.push(r[i]); if (i === to) break; }
    const len = pts.slice(1).reduce((s, p, i) => s + dist(pts[i], p), 0);
    let at = len / 2, i = 0; while (i < pts.length - 2 && at > dist(pts[i], pts[i + 1])) { at -= dist(pts[i], pts[i + 1]); i++; }
    const a = pts[i], b = pts[i + 1], L = dist(a, b) || 1, u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    return { pts, len, mid: [a[0] + u[0] * at, a[1] + u[1] * at], u };
  });
}

/** Map metres (y up) to millimetres on paper, at a standard scale that fits the box. */
function viewFor(bb, box, scale) {
  const w = bb.maxX - bb.minX, h = bb.maxY - bb.minY;
  const sc = scale || SCALES.find((s) => (w * 1000) / s <= box.w && (h * 1000) / s <= box.h) || SCALES[SCALES.length - 1], k = 1000 / sc;
  const ox = box.x + (box.w - w * k) / 2, oy = box.y + (box.h + h * k) / 2;
  return { sc, k, P: (p) => [ox + (p[0] - bb.minX) * k, oy - (p[1] - bb.minY) * k] };
}
const padded = (bb, m) => ({ minX: bb.minX - m, minY: bb.minY - m, maxX: bb.maxX + m, maxY: bb.maxY + m });

/** Places along a road where its width can be measured straight across, far apart from each other. */
export function widthMarks(road, taken = [], gap = 70) {
  const rings = ringsOf(road.polygon), edges = rings.flatMap((r) => r.map((a, i) => [a, r[(i + 1) % r.length]])), marks = [];
  const wanted = Math.min(6, Math.max(1, Math.ceil((road.length || 0) / 150))), found = [];
  for (const [a, b] of edges) {
    const L = dist(a, b); if (L < 2.5) continue;
    const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    for (const nrm of [[-u[1], u[0]], [u[1], -u[0]]]) {
      let hit = Infinity;
      for (const [c, d] of edges) {
        const ex = d[0] - c[0], ey = d[1] - c[1], den = nrm[0] * ey - nrm[1] * ex; if (Math.abs(den) < 1e-9) continue;
        const t = ((c[0] - m[0]) * ey - (c[1] - m[1]) * ex) / den, s = ((c[0] - m[0]) * nrm[1] - (c[1] - m[1]) * nrm[0]) / den;
        if (t > 0.05 && s >= -1e-6 && s <= 1 + 1e-6 && t < hit) hit = t;
      }
      if (Math.abs(hit - road.width) > road.width * 0.03) continue;
      const q = [m[0] + nrm[0] * hit, m[1] + nrm[1] * hit], c = [(m[0] + q[0]) / 2, (m[1] + q[1]) / 2];
      let inside = false; for (const [e, f] of edges) if ((e[1] > c[1]) !== (f[1] > c[1]) && c[0] < ((f[0] - e[0]) * (c[1] - e[1])) / (f[1] - e[1]) + e[0]) inside = !inside;
      if (inside) found.push({ a: m, b: q, c, width: hit, len: L });
    }
  }
  while (marks.length < wanted && found.length) {
    const far = (f) => Math.min(...[...taken, ...marks].map((k) => dist(k.c, f.c)), 1e4);
    const best = found.reduce((x, f) => { const v = Math.min(far(f), 200) + Math.min(f.len, 20); return !x || v > x.v ? { f, v } : x; }, null);
    if (marks.length && far(best.f) < gap) break;
    marks.push(best.f); found.splice(found.indexOf(best.f), 1);
  }
  return marks;
}

/** The numbered lists that all sheets share. */
function register(L) {
  const roadKind = { main: 'Main road', loop: 'Loop road', street: 'Street', lane: 'Lane' }, order = { main: 0, loop: 1, street: 2, lane: 3 };
  const roads = (L.roads || []).filter((r) => ringsOf(r.polygon).length)
    .sort((a, b) => (order[a.kind] ?? 4) - (order[b.kind] ?? 4) || (b.length || 0) - (a.length || 0))
    .map((r, i) => ({ ...r, no: 'R' + (i + 1), label: roadKind[r.kind] || 'Road', area: asPolygons(r.polygon).reduce((s, p) => s + ringArea(p.outer) - p.holes.reduce((t, h) => t + ringArea(h), 0), 0) }));
  // parts of a joined garden are one garden here
  const places = (L.amenities || []).filter((a) => !a.partOf).map((a) => ({ id: a.id, kind: a.kind, name: (a.name || a.kind).replace(/\s\d+\s(\d+)$/, ' $1'), polygon: a.whole?.polygon || a.polygon, area: a.whole?.area || a.area || 0 }))
    .sort((a, b) => b.area - a.area).map((a, i) => ({ ...a, no: String(i + 1) }));
  const plots = [...(L.plots || [])].sort((a, b) => (parseInt(plotNo(a), 10) || 0) - (parseInt(plotNo(b), 10) || 0));
  return { roads, places, plots };
}

/* ------------------------------------------------------------------ parts of a sheet */
function frame(set, title, scale) {
  const pg = new Page(); pg.title = title; pg.scale = scale; set.pages.push(pg);
  return pg;
}
function titleBlocks(set) {
  const { L, o } = set, y = SHEET_H - M - TB, n = set.pages.length;
  set.pages.forEach((pg, i) => {
    pg.rect(M, M, SHEET_W - 2 * M, SHEET_H - 2 * M, { stroke: INK, w: 0.5 });
    pg.line(M, y, SHEET_W - M, y, { w: 0.35 });
    const cells = [[108, 'PROJECT', o.project], [82, 'LAYOUT', `${L.id} \u00b7 ${L.name}`], [84, 'DRAWING', pg.title], [28, 'SCALE (A3)', pg.scale ? '1 : ' + pg.scale : 'Not to scale'], [30, 'DATE', o.date], [48, 'STATUS', 'Concept layout'], [26, 'SHEET', `${i + 1} of ${n}`]];
    let x = M;
    for (const [w, k, v] of cells) {
      if (x > M) pg.line(x, y, x, SHEET_H - M, { w: 0.2 });
      pg.text(x + 3, y + 5, k, 1.9, { color: GREY });
      const sz = Math.min(3.4, (3.4 * (w - 6)) / Math.max(1, textWidth(v, 3.4, true)));
      if (sz >= 2.5) pg.text(x + 3, y + 11.5, v, sz, { bold: true, color: k === 'SHEET' ? ACCENT : INK });
      else wrapText(v, 2.6, w - 6, true).slice(0, 2).forEach((ln, j) => pg.text(x + 3, y + 9.6 + j * 3.6, ln, 2.6, { bold: true }));
      x += w;
    }
  });
}
function heading(pg, x, y, s) { pg.text(x, y, s, 2.9, { bold: true }); return y + 2.6; }
/** cols: [{w, a}], rows: arrays of text; the first row is the heading. Returns the y below the table. */
function table(pg, x, y, cols, rows, { rh = 4.4, sz = 2.2 } = {}) {
  const W = cols.reduce((s, c) => s + c.w, 0);
  rows.forEach((r, i) => {
    const yy = y + i * rh; if (!i) pg.rect(x, yy, W, rh, { fill: '#ececea' });
    let cx = x;
    cols.forEach((c, j) => {
      const v = r[j] ?? '', al = c.a || 'l', room = c.w - 2, full = textWidth(v, sz, !i || r.bold), s = full > room ? Math.max(1.5, (sz * room) / full) : sz;
      pg.text(al === 'r' ? cx + c.w - 1 : al === 'c' ? cx + c.w / 2 : cx + 1, yy + rh / 2, v, s, { mid: true, align: al, bold: !i || r.bold });
      cx += c.w;
    });
    pg.line(x, yy + rh, x + W, yy + rh, { stroke: i ? '#d0d0cd' : INK, w: i ? 0.1 : 0.25 });
  });
  return y + rows.length * rh;
}
function paragraph(pg, x, y, s, w, sz = 2.2, o = {}) { for (const ln of wrapText(s, sz, w, o.bold)) { pg.text(x, y, ln, sz, o); y += sz * 1.45; } return y; }
/** north: the bearing of "up" on the drawing decides how far the arrow turns */
function northArrow(pg, cx, cy, deg, set) {
  const a = (-deg * Math.PI) / 180, R = (x, y) => [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)];
  pg.circle(cx, cy, 7, { stroke: INK, w: 0.2 });
  pg.rings([[R(0, -9.5), R(2.6, 3.2), R(0, 1)]], { fill: INK, stroke: INK, w: 0.15 });
  pg.rings([[R(0, -9.5), R(-2.6, 3.2), R(0, 1)]], { fill: '#ffffff', stroke: INK, w: 0.15 });
  const t = R(0, -12); pg.text(t[0], t[1], 'N', 3.6, { bold: true, align: 'c', mid: true });
  if (!set.o.northConfirmed) pg.text(cx, cy + 16, 'North not confirmed', 2, { align: 'c', color: ACCENT });
}
function scaleBar(pg, x, y, k) {
  const len = [5, 10, 20, 40, 50, 100, 200, 400, 1000].find((m) => m * k >= 32) || 2000, q = (len * k) / 4;
  for (let i = 0; i < 4; i++) pg.rect(x + i * q, y, q, 1.4, { fill: i % 2 ? '#ffffff' : INK, stroke: INK, w: 0.15 });
  for (const i of [0, 2, 4]) pg.text(x + i * q, y + 4.2, `${(len * i) / 4}${i === 4 ? ' m' : ''}`, 2, { align: 'c' });
}
function tag(pg, x, y, s, o = {}) {
  const sz = o.sz || 2.3, r = Math.max(sz * 0.95, textWidth(s, sz, true) / 2 + 0.8);
  pg.circle(x, y, r, { fill: o.fill || '#ffffff', stroke: INK, w: 0.2 }); pg.text(x, y, s, sz, { bold: true, align: 'c', mid: true, color: o.color });
}
function gateMark(pg, v, g, i, many, r = 3) {
  const p = v.P(g.xy), n = g.normal || [0, 1], u = [n[0], -n[1]], s = [-u[1], u[0]];         // u: into the colony, on paper
  const at = (a, b) => [p[0] + u[0] * a + s[0] * b, p[1] + u[1] * a + s[1] * b];
  pg.rings([[at(r * 0.9, 0), at(-r * 0.9, r * 0.7), at(-r * 0.9, -r * 0.7)]], { fill: ACCENT });
  const name = `${g.primary ? 'MAIN GATE' : 'GATE ' + (i + 1)}${g.width ? ` \u00b7 ${f1(g.width).replace(/\.0$/, '')} m` : ''}`, w = textWidth(name, 2.5, true);
  const c = at(-r * 0.9 - 2.4 - (Math.abs(u[0]) * w) / 2, 0); pg.text(c[0], c[1], name, 2.5, { bold: true, align: 'c', mid: true, color: ACCENT, halo: true });
}

/** the ground: outside roads, land, roads, gardens and amenities; `tone(place)` gives the colour of each amenity */
function ground(set, pg, v, { tone = (a) => fillOf(a.kind), road = FILL.road, box = PLAN } = {}) {
  const { L, reg } = set, R = (poly) => ringsOf(poly).map((r) => r.map(v.P));
  for (const r of L.site.context?.roads || []) if (Array.isArray(r.path) && r.path.length > 1) {
    const w = Math.max(3, +r.width || 9) * v.k, pts = r.path.map(v.P);
    pg.path(pts, { stroke: '#d4d4d1', w: w + 0.3 }); pg.path(pts, { stroke: '#f3f3f1', w }); pg.path(pts, { stroke: '#a5a5a1', w: 0.12, dash: [3, 1.5] });
  }
  pg.rings([L.site.outer, ...(L.site.holes || [])].map((r) => r.map(v.P)), { fill: FILL.left });
  for (const g of L.greens || []) if (g.kind !== 'leftover') pg.rings(R(g.polygon), { fill: FILL.verge });
  for (const r of reg.roads) pg.rings(R(r.polygon), { fill: road, stroke: road, w: 0.08 });
  for (const a of reg.places) pg.rings(R(a.polygon), { fill: tone(a), stroke: INK, w: 0.15 });
  void box;
}
const plotLines = (set, pg, v, o) => { for (const p of set.reg.plots) pg.rings([p.outer.map(v.P)], o); };
const boundary = (set, pg, v, w = 0.6) => { for (const r of [set.L.site.outer, ...(set.L.site.holes || [])]) pg.rings([r.map(v.P)], { stroke: INK, w }); };

/* ------------------------------------------------------------------ the sheets */
function layoutSheet(set) {
  const { L, reg, o } = set, v = viewFor(padded(set.bb, 14), PLAN), pg = frame(set, 'Layout plan', v.sc);
  pg.save(); pg.clipRect(PLAN); ground(set, pg, v);
  plotLines(set, pg, v, { fill: FILL.plot, stroke: INK, w: 0.13 });
  boundary(set, pg, v);
  for (const p of reg.plots) {
    const c = set.pole(p), s = plotNo(p), sz = Math.min(2.4, (c[2] * 2 * v.k * 0.86) / Math.max(0.6, textWidth(s, 1, true)));
    const q = v.P(c); if (sz >= 0.7) pg.text(q[0], q[1], s, sz, { bold: true, align: 'c', mid: true });
  }
  for (const a of reg.places) { const q = v.P(set.pole(a)); tag(pg, q[0], q[1], a.no); }
  const ccw = signedArea(L.site.outer) > 0;
  for (const s of sidesOf(L.site.outer, 10)) if (s.len * v.k >= 11) {
    const n = ccw ? [s.u[1], -s.u[0]] : [-s.u[1], s.u[0]], q = v.P(s.mid);
    pg.text(q[0] + n[0] * 2.4, q[1] - n[1] * 2.4, f1(s.len), 1.9, { align: 'c', mid: true, rot: upright((-Math.atan2(s.u[1], s.u[0]) * 180) / Math.PI), color: GREY, halo: true });
  }
  (L.site.gates || []).forEach((g, i) => gateMark(pg, v, g, i));
  pg.restore();

  const st = L.stats || {}, x = SIDE.x; let y = SIDE.y;
  northArrow(pg, x + 12, y + 15, o.northDeg, set); scaleBar(pg, x + 28, y + 13, v.k);
  y = heading(pg, x, y + 38, 'Key figures');
  y = table(pg, x, y, [{ w: 42 }, { w: 21, a: 'r' }, { w: 21, a: 'r' }], [[`Site: ${f2(st.siteArea / ACRE_M2)} acres`, 'sq m', 'share'],
    ['Site area', int(st.siteArea), '100 %'], ...landRows(set).map(([k, a]) => [k, int(a), f1((a / st.siteArea) * 100) + ' %']),
    Object.assign(['Number of plots', '', int(reg.plots.length)], { bold: true })]);
  y = heading(pg, x, y + 8, 'Gardens, amenities and services');
  const cutsH = set.cuts.list.length > 1 ? 74 : 8, room = SIDE.y + SIDE.h - y - cutsH - 4, rh = Math.min(4.4, room / (reg.places.length + 1));
  y = table(pg, x, y, [{ w: 9, a: 'c' }, { w: 54 }, { w: 21, a: 'r' }], [['No.', 'Name', 'sq m'], ...reg.places.map((a) => [a.no, a.name, int(a.area)])], { rh, sz: Math.min(2.2, rh * 0.5) });
  if (set.cuts.list.length > 1) { heading(pg, x, SIDE.y + SIDE.h - cutsH + 4, 'Sections of this set'); keyMap(set, pg, { x, y: SIDE.y + SIDE.h - cutsH + 8, w: PANEL, h: cutsH - 9 }); }
}

/** land use without counting anything twice */
function landRows({ L, reg }) {
  const st = L.stats || {}, plots = st.plotArea || 0, roads = st.roadArea || 0, open = reg.places.filter((a) => /park|kids|sports|garden|green/.test(a.kind)).reduce((s, a) => s + a.area, 0);
  const other = Math.max(0, reg.places.reduce((s, a) => s + a.area, 0) - open), rest = Math.max(0, (st.siteArea || 0) - plots - roads - open - other);
  return [['Plots', plots], ['Roads', roads], ['Gardens, play and sports', open], ['Other amenities and services', other], ['Planted edges and balance', rest]];
}

/** the front edge, no longer than the plot itself (a plot cut by the boundary keeps the uncut front in its data) */
function frontOf(p) {
  const [a, b] = p.frontEdge, d = [b[0] - a[0], b[1] - a[1]], len = Math.hypot(d[0], d[1]) || 1, u = [d[0] / len, d[1] / len];
  const on = p.outer.map((q) => [q[0] - a[0], q[1] - a[1]]).filter((q) => Math.abs(q[0] * u[1] - q[1] * u[0]) < 0.4).map((q) => q[0] * u[0] + q[1] * u[1]);
  const lo = Math.max(0, Math.min(...on)), hi = Math.min(len, Math.max(...on));
  return on.length > 1 && hi - lo > 0.5 ? [[a[0] + u[0] * lo, a[1] + u[1] * lo], [a[0] + u[0] * hi, a[1] + u[1] * hi]] : [a, b];
}
/** The colony divided into sections, each whole on one sheet. The cuts run where the roads run: a block of plots is never divided, unless it is itself longer than a sheet, and then between two plots. */
export function sections(set) {
  const { reg } = set, B = new Map(reg.plots.map((p) => [p, bboxOf(p.outer)])), MARGIN = 9;
  const join = (ps) => ps.reduce((a, p) => { const b = B.get(p); return { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) }; }, { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  const mid = (ps, ax) => { const b = join(ps); return ax ? (b.minY + b.maxY) / 2 : (b.minX + b.maxX) / 2; }, narrow = reg.plots.map((p) => Math.min(p.w || 6, p.d || 6)).sort((a, b) => a - b)[reg.plots.length >> 1] || 6;
  const cut = (sc) => {
    const w = (PLAN.w * sc) / 1000 - 2 * MARGIN, h = (PLAN.h * sc) / 1000 - 2 * MARGIN, fits = (ps) => { const b = join(ps); return b.maxX - b.minX <= w && b.maxY - b.minY <= h; };
    const blocks = new Map(); reg.plots.forEach((p, i) => { const k = p.block ?? 'p' + i; blocks.has(k) ? blocks.get(k).push(p) : blocks.set(k, [p]); });
    const units = []; const add = (ps) => { const b = join(ps), W = b.maxX - b.minX, H = b.maxY - b.minY; if (ps.length < 2 || (W <= w * 0.55 && H <= h * 0.55)) return units.push(ps); const ax = W / w > H / h ? 0 : 1, s = [...ps].sort((p, q) => mid([p], ax) - mid([q], ax)), n = s.length >> 1; add(s.slice(0, n)); add(s.slice(n)); };
    blocks.forEach(add);
    const out = [];
    (function part(us) {
      const ps = us.flat(); if (fits(ps) || us.length < 2) return out.push(us);
      const b = join(ps); let best = null;
      for (const ax of [0, 1]) {
        const lo = ax ? b.minY : b.minX, size = ax ? b.maxY - b.minY : b.maxX - b.minX, room = ax ? h : w, need = Math.ceil(size / room); if (need < 2 && (ax ? b.maxX - b.minX > w : b.maxY - b.minY > h)) continue;
        for (let t = 0.24; t <= 0.76; t += 0.01) {
          const c = lo + size * t, left = us.filter((u) => mid(u, ax) < c), right = us.filter((u) => mid(u, ax) >= c); if (!left.length || !right.length) continue;
          const crossed = us.reduce((n, u) => { const q = join(u), a = ax ? q.minY : q.minX, z = ax ? q.maxY : q.maxX; return n + (a < c - 1 && z > c + 1 ? Math.min(c - a, z - c) : 0); }, 0);        // metres of plots that reach over the cut
          const even = Math.min(...Array.from({ length: Math.max(1, need - 1) }, (_, i) => Math.abs(t - (i + 1) / Math.max(2, need)))), v = crossed / 25 + even * 5 + (need < 2 ? 2 : 0); if (!best || v < best.v) best = { v, left, right };
        }
      }
      if (!best) { const ax = b.maxX - b.minX > b.maxY - b.minY ? 0 : 1, s = [...us].sort((p, q) => mid(p, ax) - mid(q, ax)); best = { left: s.slice(0, s.length >> 1), right: s.slice(s.length >> 1) }; }
      part(best.left); part(best.right);
    })(units);
    for (let again = true; again;) { again = false; out.sort((a, b) => a.flat().length - b.flat().length); for (let i = 0; i < out.length && !again; i++) for (let j = i + 1; j < out.length; j++) if (fits([...out[i].flat(), ...out[j].flat()])) { out[j] = [...out[i], ...out[j]]; out.splice(i, 1); again = true; break; } }     // small neighbours share a sheet
    // a handful of plots is not worth a sheet: they go to the sections beside them, piece by piece, as long as every piece finds room
    const halves = (ps) => { if (ps.length <= 4) return [ps]; const b = join(ps), ax = b.maxX - b.minX > b.maxY - b.minY ? 0 : 1, t = [...ps].sort((p, q) => mid([p], ax) - mid([q], ax)), n = t.length >> 1; return [...halves(t.slice(0, n)), ...halves(t.slice(n))]; };
    const gap = (p, q) => { const a = B.get(p), b = B.get(q); return Math.hypot(Math.max(0, a.minX - b.maxX, b.minX - a.maxX), Math.max(0, a.minY - b.maxY, b.minY - a.maxY)); };
    for (const small of [...out].sort((a, b) => a.flat().length - b.flat().length)) {
      if (out.length < 2 || small.flat().length > (reg.plots.length / out.length) * 0.4) break;
      const rest = out.filter((u) => u !== small).map((u) => u.flat()), left = halves(small.flat()); let moved = true;
      while (left.length && moved) { moved = false; for (let i = 0; i < left.length && !moved; i++) { const to = rest.map((r) => ({ r, d: Math.min(...r.map((q) => Math.min(...left[i].map((p) => gap(p, q))))) })).filter((x) => x.d < 25 && fits([...x.r, ...left[i]])).sort((a, b) => a.d - b.d)[0]; if (to) { to.r.push(...left[i]); left.splice(i, 1); moved = true; } } }
      if (!left.length) out.splice(0, out.length, ...rest.map((r) => [r]));
    }
    return out.map((us) => ({ plots: us.flat() }));
  };
  const most = Math.max(4, Math.ceil(reg.plots.length / 70)), ok = SCALES.filter((s) => (narrow * 1000) / s >= 5.8); let list, sc;
  for (sc of ok.length ? ok : [SCALES[0]]) { list = cut(sc); if (list.length <= most) break; }
  const num = (p) => parseInt(plotNo(p), 10) || 0; for (const s of list) { s.plots.sort((a, b) => num(a) - num(b)); s.bb = join(s.plots); }
  // read like a page: from the top left to the bottom right
  const H = set.bb.maxY - set.bb.minY, row = (s) => Math.round(((set.bb.maxY - (s.bb.minY + s.bb.maxY) / 2) / H) * 3); list.sort((a, b) => row(a) - row(b) || a.bb.minX - b.bb.minX);
  const names = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; list.forEach((s, i) => { s.name = names[i % 24] + (i >= 24 ? Math.floor(i / 24) : ''); s.places = []; });
  // a garden or facility belongs to the section of the plots beside it
  const gap = (a, p) => Math.min(...asPolygons(a.polygon).flatMap((g) => g.outer.map((q) => distToRing(q, p.outer))), ...p.outer.map((q) => distToRing(q, asPolygons(a.polygon)[0].outer)));
  for (const a of reg.places) { let best = null; for (const s of list) for (const p of s.plots) { const d = gap(a, p); if (!best || d < best.d) best = { d, s }; } best?.s.places.push(a); }
  for (const s of list) s.area = offset(offset(union([...s.plots.map((p) => ({ outer: p.outer, holes: [] })), ...s.places.flatMap((a) => asPolygons(a.polygon))]), 7), -2.6);
  return { sc, list };
}
const four = (p) => { const s = sidesOf(p.outer).map((q) => q.len).sort((a, b) => a - b); return s.length === 4 && s[1] - s[0] < 0.12 && s[3] - s[2] < 0.12 ? [(s[0] + s[1]) / 2, (s[2] + s[3]) / 2] : null; };
const standard = (p, t) => { const s = t && four(p); return !!s && Math.abs(s[0] - Math.min(t.w, t.d)) < 0.1 && Math.abs(s[1] - Math.max(t.w, t.d)) < 0.1; };
/** the size each type of plot has most often on this plan */
function usualSizes(set) {
  const m = new Map(); for (const p of set.reg.plots) { const s = four(p); if (!s) continue; const t = m.get(p.typeId) || m.set(p.typeId, new Map()).get(p.typeId), k = `${f2(Math.round(s[0] * 10) / 10)}|${f2(Math.round(s[1] * 10) / 10)}`; t.set(k, (t.get(k) || 0) + 1); }
  return new Map([...m].map(([id, t]) => { const [w, d] = [...t].sort((a, b) => b[1] - a[1])[0][0].split('|').map(Number); return [id, { w, d }]; }));
}
const SHADE = ['#f3d9cf', '#d6e2ee', '#efe6c8', '#dbe8d2', '#e6daec', '#f1dcc0', '#d3e6e4', '#ecd6de'];
function sectionSheets(set) {
  const { reg, o } = set, { sc, list } = set.cuts, usual = usualSizes(set), first = set.pages.length + 1, label = new Map((set.L.stats?.byType || []).map((t) => [t.typeId, t.label]));
  list.forEach((t) => t.plots.forEach((p) => set.sheetOf.set(p.id, t.name)));
  list.forEach((t, i) => {
    const cx = (t.bb.minX + t.bb.maxX) / 2, cy = (t.bb.minY + t.bb.maxY) / 2, w = (PLAN.w * sc) / 1000, h = (PLAN.h * sc) / 1000, win = { minX: cx - w / 2, maxX: cx + w / 2, minY: cy - h / 2, maxY: cy + h / 2 };
    const v = viewFor(win, PLAN, sc), pg = frame(set, `Section ${t.name}: plots and sizes`, sc), inWin = (b) => b.maxX > win.minX && b.minX < win.maxX && b.maxY > win.minY && b.minY < win.maxY;
    pg.save(); pg.clipRect(PLAN);
    // the rest of the colony stays as a pale outline, so that the section is seen in its place
    pg.rings([set.L.site.outer, ...(set.L.site.holes || [])].map((r) => r.map(v.P)), { fill: '#fbfbfa' }); for (const r of reg.roads) pg.rings(ringsOf(r.polygon).map((q) => q.map(v.P)), { fill: '#f1f1ef' });
    for (const p of reg.plots) if (!t.plots.includes(p) && inWin(bboxOf(p.outer))) pg.rings([p.outer.map(v.P)], { stroke: '#dededb', w: 0.1 });
    for (const a of reg.places) if (!t.places.includes(a)) pg.rings(ringsOf(a.polygon).map((q) => q.map(v.P)), { stroke: '#dededb', w: 0.1 });
    for (const u of list) if (u !== t) { const near = u.plots.map((p) => set.pole(p)).filter((c) => c[0] > win.minX && c[0] < win.maxX && c[1] > win.minY && c[1] < win.maxY); if (near.length < 4) continue; const q = v.P([near.reduce((s, c) => s + c[0], 0) / near.length, near.reduce((s, c) => s + c[1], 0) / near.length]); pg.text(q[0], q[1], `Section ${u.name}`, 5, { bold: true, align: 'c', mid: true, color: '#bdbdb9', halo: true }); }
    const zone = t.area.flatMap((a) => ringsOf(a)).map((r) => r.map(v.P));
    pg.save(); pg.clipRings(zone); ground(set, pg, v); pg.restore();
    for (const p of t.plots) pg.rings([p.outer.map(v.P)], { fill: FILL.plot, stroke: INK, w: 0.18 });
    boundary(set, pg, v, 0.5);
    for (const p of t.plots) {
      const c = set.pole(p), sides = sidesOf(p.outer), ccw = signedArea(p.outer) > 0, plain = standard(p, usual.get(p.typeId));
      if (p.frontEdge?.length === 2) pg.path(frontOf(p).map(v.P), { stroke: ACCENT, w: 0.45 });
      const q = v.P(c), long = sides.reduce((x, s) => (!x || s.len > x.len ? s : x), null), rot = upright(long ? (-Math.atan2(long.u[1], long.u[0]) * 180) / Math.PI : 0), r = c[2] * v.k;
      pg.text(q[0], q[1], plotNo(p), Math.min(3.2, r * 0.8), { bold: true, align: 'c', mid: true, rot });
      if (!plain) for (const s of sides) {
        const mm = s.len * v.k, tx = f2(s.len), sz = Math.min(1.6, (1.6 * (mm - 0.5)) / textWidth(tx, 1.6)); if (s.len < 1 || sz < 0.95) continue;
        const n = ccw ? [-s.u[1], s.u[0]] : [s.u[1], -s.u[0]], m = v.P(s.mid), off = sz * 0.75;
        pg.text(m[0] + n[0] * off, m[1] - n[1] * off, tx, sz, { align: 'c', mid: true, rot: upright((-Math.atan2(s.u[1], s.u[0]) * 180) / Math.PI) });
      }
    }
    for (const a of t.places) for (const poly of asPolygons(a.polygon)) {
      const c = poleOfInaccessibility(poly, 0.5), q = v.P(c), sz = Math.min(2.8, (2.8 * 1.9 * c[2] * v.k) / textWidth(a.name, 2.8, true)); if (sz < 1.2) { tag(pg, q[0], q[1], a.no, { sz: 1.8 }); continue; }
      pg.text(q[0], q[1] - sz * 0.6, a.name, sz, { bold: true, align: 'c', mid: true, halo: true }); pg.text(q[0], q[1] + sz * 0.7, `${int(a.area)} sq m`, sz * 0.8, { align: 'c', mid: true, halo: true });
    }
    const within = (c) => t.area.some((a) => pointInRing(c, a.outer)) || t.plots.some((p) => distToRing(c, p.outer) < 12);
    for (const r of reg.roads) for (const m of set.marks.get(r.id) || []) if (inWin({ minX: m.c[0], maxX: m.c[0], minY: m.c[1], maxY: m.c[1] }) && within(m.c)) widthDim(pg, v, m, r, `${f1(m.width)} m road`);
    (set.L.site.gates || []).forEach((g, k) => { if (inWin({ minX: g.xy[0], maxX: g.xy[0], minY: g.xy[1], maxY: g.xy[1] })) gateMark(pg, v, g, k, 0, 3.6); });
    pg.restore();

    const x = SIDE.x; let y = SIDE.y; northArrow(pg, x + 12, y + 15, o.northDeg, set); scaleBar(pg, x + 28, y + 13, v.k);
    y = heading(pg, x, y + 38, `Section ${t.name} in the colony`);
    keyMap(set, pg, { x, y: y + 1, w: PANEL, h: 74 }, t); y += 83;
    y = heading(pg, x, y, `${t.plots.length} plots in this section`);
    const kinds = [...new Set(t.plots.map((p) => p.typeId))].sort();
    y = table(pg, x, y, [{ w: 26 }, { w: 34 }, { w: 24, a: 'r' }], [['Type', 'Usual size, m', 'Plots'], ...kinds.map((k) => { const u = usual.get(k); return [label.get(k) || k, u ? `${f2(u.w)} x ${f2(u.d)}` : 'All different', int(t.plots.filter((p) => p.typeId === k).length)]; })], { rh: 4.8 });
    y = heading(pg, x, y + 9, 'How to read');
    for (const s of ['A plot without lengths has the usual size of its type, to within 10 cm.', 'Every other plot shows the length of its sides in metres. A curved side is measured along the curve.', 'The red edge is the front.', 'The area of each plot is in the plot schedule.']) y = paragraph(pg, x, y + 1.5, s, PANEL, 2.2, { color: '#333333' });
  });
  void first;
}
/** the whole colony, small: every section with its letter, one of them filled in */
function keyMap(set, pg, box, now) {
  const kv = keyView(set, box); set.cuts.list.forEach((s, i) => { for (const a of s.area) pg.rings(ringsOf(a).map((r) => r.map(kv.P)), { fill: now ? (s === now ? '#d9a3b2' : '#f0efed') : SHADE[i % SHADE.length], stroke: '#ffffff', w: 0.3 }); });
  boundary(set, pg, kv, 0.3); set.cuts.list.forEach((s) => { const c = s.plots.map((p) => set.pole(p)), q = kv.P([c.reduce((n, p) => n + p[0], 0) / c.length, c.reduce((n, p) => n + p[1], 0) / c.length]); pg.text(q[0], q[1], s.name, s === now ? 4.6 : 3.2, { bold: true, align: 'c', mid: true, color: s === now || !now ? ACCENT : GREY, halo: true }); });
}
const keyView = (set, box) => { const w = set.bb.maxX - set.bb.minX, h = set.bb.maxY - set.bb.minY, k = Math.min((box.w - 2) / w, (box.h - 2) / h), ox = box.x + (box.w - w * k) / 2, oy = box.y + (box.h + h * k) / 2; return { k, P: (p) => [ox + (p[0] - set.bb.minX) * k, oy - (p[1] - set.bb.minY) * k] }; };
export function ranges(nums) {
  const s = [...nums].sort((a, b) => a - b), out = [];
  for (let i = 0; i < s.length; i++) { let j = i; while (s[j + 1] === s[j] + 1) j++; out.push(j > i + 1 ? `${s[i]} to ${s[j]}` : j > i ? `${s[i]}, ${s[j]}` : `${s[i]}`); i = j; }
  return out.join(', ');
}
function widthDim(pg, v, m, r, label) {
  const a = v.P(m.a), b = v.P(m.b), L = dist(a, b) || 1, u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n = [-u[1], u[0]], h = Math.min(1.6, L * 0.3);
  pg.path([a, b], { w: 0.18 });
  for (const [p, s] of [[a, 1], [b, -1]]) pg.rings([[p, [p[0] + u[0] * h * s + n[0] * h * 0.3, p[1] + u[1] * h * s + n[1] * h * 0.3], [p[0] + u[0] * h * s - n[0] * h * 0.3, p[1] + u[1] * h * s - n[1] * h * 0.3]]], { fill: INK });
  const sz = 2.1, w = textWidth(label, sz, true) / 2 + 1.2, c = [(a[0] + b[0]) / 2 + n[0] * w, (a[1] + b[1]) / 2 + n[1] * w];
  pg.text(c[0], c[1], label, sz, { bold: true, align: 'c', mid: true, halo: true, rot: upright((Math.atan2(n[1], n[0]) * 180) / Math.PI) });
}

function roadSheet(set) {
  const { reg, o } = set, v = viewFor(padded(set.bb, 14), PLAN), pg = frame(set, 'Road plan', v.sc);
  const tone = { main: '#f0b9a8', loop: '#f3d9a4', street: '#d6dfea', lane: '#dfe8d6' };
  pg.save(); pg.clipRect(PLAN); ground(set, pg, v, { tone: () => '#f1f1ef' });
  plotLines(set, pg, v, { fill: '#ffffff', stroke: '#c4c4c0', w: 0.1 });
  for (const r of reg.roads) pg.rings(ringsOf(r.polygon).map((q) => q.map(v.P)), { fill: tone[r.kind] || tone.street, stroke: '#8a8a86', w: 0.12 });
  boundary(set, pg, v);
  for (const r of reg.roads) for (const m of set.marks.get(r.id) || []) widthDim(pg, v, m, r, `${r.no}  ${f1(m.width)}`);
  for (const r of reg.roads) if (!(set.marks.get(r.id) || []).length) { const q = v.P(set.pole({ id: r.id, polygon: r.polygon })); tag(pg, q[0], q[1], r.no, { sz: 1.9 }); }
  (set.L.site.gates || []).forEach((g, i) => gateMark(pg, v, g, i));
  pg.restore();
  const x = SIDE.x; let y = SIDE.y; northArrow(pg, x + 12, y + 15, o.northDeg, set); scaleBar(pg, x + 28, y + 13, v.k);
  y = heading(pg, x, y + 38, 'Roads by width');
  const by = new Map(); for (const r of reg.roads) { const k = f1(r.width), e = by.get(k) || { w: r.width, kind: r.kind, n: 0, l: 0, a: 0 }; e.n++; e.l += r.length || 0; e.a += r.area || 0; by.set(k, e); }
  const ws = [...by.values()].sort((p, q) => q.w - p.w);
  y = table(pg, x, y, [{ w: 22 }, { w: 16, a: 'r' }, { w: 22, a: 'r' }, { w: 24, a: 'r' }], [['Width', 'Roads', 'Length m', 'Area sq m'], ...ws.map((e) => [`${f1(e.w)} m`, int(e.n), int(e.l), int(e.a)])], { rh: 4.8 });
  y = heading(pg, x, y + 9, 'Typical road, cut across');
  const show = ws.slice(0, 4), step = Math.min(34, (SIDE.y + SIDE.h - y - 26) / show.length), k = PANEL / Math.max(...show.map((e) => e.w)) * 0.96;
  for (const e of show) { crossSection(pg, x + PANEL / 2, y + step * 0.62, e.w, Math.min(k, 7)); y += step; }
  paragraph(pg, x, SIDE.y + SIDE.h - 13, 'Widths are the full road land, edge to edge. A crossing is counted in each road that meets there. The parts of the cross section are a proposal; the road engineer fixes levels, drains and thickness.', PANEL, 2.1, { color: GREY });
}

/** a road cut across, drawn to scale: footpath, planted strip, tar, planted strip, footpath */
function crossSection(pg, cx, y, w, k) {
  let c = checkSection(w); const p = c.parts; let foot = p.footway, strip = p.strip, tar = w - 2 * (foot + strip); if (tar < 3.5) { strip = 0; foot = Math.max(0, Math.min(1.2, (w - 5) / 2)); tar = w - 2 * foot; } if (tar < 3) { foot = 0; tar = w; }
  const parts = [[foot, '#cfcbc3', 'path'], [strip, '#b9d3a4', 'trees'], [tar, '#8b8f95', 'tar'], [strip, '#b9d3a4', 'trees'], [foot, '#cfcbc3', 'path']].filter((q) => q[0] > 0.05); let x = cx - (w * k) / 2;
  pg.text(cx, y - 10.5, `${f1(w)} m road`, 2.5, { bold: true, align: 'c' });
  for (const [m, col, name] of parts) { const mm = m * k, up = name === 'tar' ? 0 : 1; pg.rect(x, y - up, mm, 2 + up, { fill: col, stroke: INK, w: 0.12 }); if (name === 'trees') { pg.line(x + mm / 2, y - 1, x + mm / 2, y - 4.5, { stroke: '#7a6147', w: 0.4 }); pg.circle(x + mm / 2, y - 6, 2, { fill: '#8fbf72' }); } pg.line(x, y + 3, x, y + 6, { w: 0.12 }); pg.text(x + mm / 2, y + 5.3, f1(m), Math.min(2, mm * 0.42), { align: 'c' }); x += mm; }
  pg.line(x, y + 3, x, y + 6, { w: 0.12 }); void c;
}

function placeSheet(set) {
  const { reg, o, L } = set, v = viewFor(padded(set.bb, 14), PLAN), pg = frame(set, 'Gardens and amenities', v.sc), SV = L.services?.summary;
  pg.save(); pg.clipRect(PLAN); ground(set, pg, v, { road: '#ededeb' });
  plotLines(set, pg, v, { fill: '#ffffff', stroke: '#d0d0cc', w: 0.1 }); boundary(set, pg, v);
  for (const a of reg.places) { const q = v.P(set.pole(a)); tag(pg, q[0], q[1], a.no, { sz: 2.6 }); }
  (L.site.gates || []).forEach((g, i) => gateMark(pg, v, g, i)); pg.restore();
  const x = SIDE.x; let y = SIDE.y; northArrow(pg, x + 12, y + 15, o.northDeg, set); scaleBar(pg, x + 28, y + 13, v.k);
  y = heading(pg, x, y + 38, 'Schedule');
  const reserve = SV ? 72 : 14, rh = Math.min(4.6, (SIDE.y + SIDE.h - y - reserve) / (reg.places.length + 2)), sum = reg.places.reduce((s, a) => s + a.area, 0);
  y = table(pg, x, y, [{ w: 8, a: 'c' }, { w: 41 }, { w: 12, a: 'r' }, { w: 13, a: 'r' }, { w: 10, a: 'r' }], [['No.', 'Name', 'sq m', 'sq ft', '% site'],
    ...reg.places.map((a) => [a.no, a.name, int(a.area), int(a.area * SQFT_PER_M2), f1((a.area / (L.stats?.siteArea || 1)) * 100)]), Object.assign(['', 'Total', int(sum), int(sum * SQFT_PER_M2), f1((sum / (L.stats?.siteArea || 1)) * 100)], { bold: true })], { rh, sz: Math.min(2.2, rh * 0.5) });
  if (!SV) return;
  y = heading(pg, x, y + 8, 'Services: estimated load');
  const rows = [['Homes', int(SV.dwellings)], ['People', int(SV.population)], ['Water needed each day', `${f1(SV.waterKld)} KLD`], ['Sewage each day', `${f1(SV.sewageKld)} KLD`], ['STP land: needed / given', `${int(SV.stpNeededM2)} / ${int(SV.stpProvidedM2)} sq m`], ['Electrical substation sites', int(SV.substations)]];
  y = table(pg, x, y, [{ w: 48 }, { w: 36, a: 'r' }], [['Item', 'Estimate'], ...rows]);
  paragraph(pg, x, y + 4.5, `Assumes ${SV.personsPerDwelling} people in a home and one home on a plot. Pipe sizes, levels, drains and electrical load are not part of this set; the services engineer designs them.`, PANEL, 2.1, { color: GREY });
}

function scheduleSheets(set) {
  const { L, reg } = set, cols = [{ w: 12 }, { w: 20 }, { w: 15, a: 'r' }, { w: 13, a: 'r' }, { w: 11, a: 'c' }], W = cols.reduce((n, c) => n + c.w, 0), many = 5, gap = (BODY.w - many * W) / (many - 1);
  const labels = new Map((L.stats?.byType || []).map((t) => [t.typeId, t.label])), rh = 4.3, per = Math.floor((BODY.h - 8) / rh) - 1, pages = Math.ceil(reg.plots.length / (per * many)), each = Math.min(per, Math.ceil(reg.plots.length / pages / many));
  for (let i = 0; i < pages; i++) {
    const pg = frame(set, `Plot schedule${pages > 1 ? ` ${i + 1} of ${pages}` : ''}`);
    for (let c = 0; c < many; c++) {
      const part = reg.plots.slice((i * many + c) * each, (i * many + c + 1) * each); if (!part.length) break;
      table(pg, BODY.x + c * (W + gap), BODY.y, cols, [['Plot', 'Type', 'sq m', 'sq ft', 'Section'], ...part.map((p) => [plotNo(p) + (p.corner ? ' C' : ''), labels.get(p.typeId) || p.label, f1(p.area), int(p.area * SQFT_PER_M2), String(set.sheetOf.get(p.id) || '')])], { rh, sz: 2.2 });
    }
    pg.text(BODY.x, BODY.y + BODY.h - 1, 'C = corner plot. Facing, price extra and sale status of every plot are in the Excel list of the planner.', 2.1, { color: GREY });
  }
}

function areaSheet(set) {
  const { L, reg } = set, pg = frame(set, 'Area statement and rules check'), st = L.stats || {}, colW = (BODY.w - 16) / 3, X = (i) => BODY.x + i * (colW + 8);
  let y = heading(pg, X(0), BODY.y + 3, 'Land use');
  const area = (k, a) => [k, int(a), int(a * SQFT_PER_M2), f1((a / (st.siteArea || 1)) * 100)];
  y = table(pg, X(0), y, [{ w: colW - 54 }, { w: 18, a: 'r' }, { w: 22, a: 'r' }, { w: 14, a: 'r' }], [['', 'sq m', 'sq ft', '%'], ...landRows(set).map(([k, a]) => area(k, a)), Object.assign(area('Site area', st.siteArea), { bold: true })], { rh: 5 });
  y = paragraph(pg, X(0), y + 5, `${f2(st.siteArea / ACRE_M2)} acres. Boundary ${int(ringPerimeter(L.site.outer))} m long.`, colW, 2.3, { color: GREY });
  y = heading(pg, X(0), y + 7, 'Plots by type');
  y = table(pg, X(0), y, [{ w: colW - 72 }, { w: 18, a: 'r' }, { w: 27, a: 'r' }, { w: 27, a: 'r' }], [['Type', 'Plots', 'Total sq m', 'Average sq ft'], ...(st.byType || []).map((t) => [t.label, int(t.achieved), int(t.area), int((t.area / Math.max(1, t.achieved)) * SQFT_PER_M2)]), Object.assign(['All plots', int(reg.plots.length), int(st.plotArea), int((st.plotArea / Math.max(1, reg.plots.length)) * SQFT_PER_M2)], { bold: true })], { rh: 5 });
  y = heading(pg, X(0), y + 10, 'Plots by facing');
  const F = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], count = (f) => reg.plots.filter((p) => p.facing === f).length;
  y = set.o.northConfirmed ? table(pg, X(0), y, F.map(() => ({ w: colW / 8, a: 'c' })), [F, F.map((f) => int(count(f)))], { rh: 5 }) : paragraph(pg, X(0), y + 4, 'North is not set yet, so the facing of the plots is not known.', colW, 2.3, { color: GREY });
  y = heading(pg, X(0), y + 10, 'Location of plots');
  const plc = L.plc?.rates;
  y = table(pg, X(0), y, [{ w: colW - 54 }, { w: 22, a: 'r' }, { w: 32, a: 'r' }], [['', 'Plots', plc ? 'Charge on base rate' : ''], ['Corner plots', int(reg.plots.filter((p) => p.corner).length), plc ? `${plc.corner} %` : ''], ['Beside a garden or temple', int(reg.plots.filter((p) => p.onPark).length), plc ? `${plc.park} %` : '']], { rh: 5 });
  if (plc?.cap) paragraph(pg, X(0), y + 5, `Charges add up to at most ${plc.cap} % on one plot.`, colW, 2.2, { color: GREY });

  const C = L.compliance; if (!C) return;
  const names = new Map((L.amenities || []).map((a) => [a.id, a.name || a.kind])), clean = (s) => String(s ?? '').replace(/\b[a-z]+(?:-[a-z0-9]+)+\b/g, (w) => names.get(w) || w).replace(/\bUNKNOWN\b/g, 'not known').replace(/,? ?\bASSUMPTION\b/g, ' assumed').replace(/ \(primary\)/g, ' (main)').replace(/ \(\d+ plot-amenity pairs\)/g, '');
  const span = colW * 2 + 8; y = heading(pg, X(1), BODY.y + 3, `Rules check: ${C.profileName || C.profile || ''}`);
  const by = (s) => C.checks.filter((c) => c.status === s);
  y = paragraph(pg, X(1), y + 2, `${by('pass').length} points in order, ${by('warn').length} remarks, ${by('fail').length} to correct, ${by('unknown').length} not assessed here.`, span, 2.5);
  y = heading(pg, X(1), y + 6, 'Points for the architect') + 1;
  const bottom = BODY.y + BODY.h - 52;
  const items = [...by('fail'), ...by('warn')]; let shown = 0;
  for (const c of items) {
    const a = wrapText(clean(c.label), 2.2, 74, true), b = wrapText(clean(c.value), 2.2, span - 100), h = Math.max(a.length, b.length) * 3.2 + 2.4; if (y + h > bottom) break;
    pg.text(X(1), y + 3, c.status === 'fail' ? 'Correct' : 'Remark', 2.1, { bold: true, color: c.status === 'fail' ? '#b4302a' : GREY });
    a.forEach((ln, i) => pg.text(X(1) + 17, y + 3 + i * 3.2, ln, 2.2, { bold: true })); b.forEach((ln, i) => pg.text(X(1) + 96, y + 3 + i * 3.2, ln, 2.2));
    y += h; pg.line(X(1), y, X(1) + span, y, { stroke: '#d0d0cd', w: 0.1 }); shown++;
  }
  if (shown < items.length) { y += 4; pg.text(X(1), y, `and ${items.length - shown} more: see the rules check in the planner.`, 2.2, { color: GREY }); }
  if (!items.length) y = paragraph(pg, X(1), y + 3, 'None.', span, 2.3);
  if (by('unknown').length) { y = heading(pg, X(1), y + 9, 'Not assessed: to be settled outside this set'); y = paragraph(pg, X(1), y + 2, by('unknown').map((c) => c.label).join('; ') + '.', span, 2.2, { color: '#333333' }); }
  paragraph(pg, X(1), BODY.y + BODY.h - 5, 'The check is an internal screening against published norms. Final approval rests with the competent authority. Verify the boundary by a site survey before setting out.', span, 2.2, { color: GREY });
}

/**
 * @param {object} L  one layout (variant) of the planner
 * @param {{project?:string, date?:string, northDeg?:number, northConfirmed?:boolean}} [opts]
 * @returns {Page[]}
 */
export function open(L, opts = {}) {
  if (!L?.site?.outer?.length || !L.plots?.length) throw new Error('Generate layouts first.');
  const o = { project: 'Colony layout', date: '', northDeg: L.site.northDeg || 0, northConfirmed: false, ...opts }, poles = new Map();
  if (!/[\x21-\xff]/.test(o.project || '')) o.project = 'Colony layout';                     // a name with no letter the built-in fonts have
  const set = { L, o, pages: [], reg: register(L), bb: bboxOf(L.site.outer), sheetOf: new Map(), marks: new Map() };
  set.pole = (x) => { let c = poles.get(x.id); if (!c) { const list = x.outer ? [{ outer: x.outer, holes: [] }] : asPolygons(x.polygon); c = list.map((p) => poleOfInaccessibility(p, 0.2)).reduce((a, b) => (b[2] > a[2] ? b : a)); if (x.outer) { const m = ringCentroid(x.outer), r = pointInRing(m, x.outer) ? distToRing(m, x.outer) : 0; if (r > c[2] * 0.75) c = [m[0], m[1], r]; } poles.set(x.id, c); } return c; };
  const all = []; for (const r of set.reg.roads) { const m = widthMarks(r, all); set.marks.set(r.id, m); all.push(...m); }
  return set;
}
export function drawingPages(L, opts = {}) {
  const set = open(L, opts); set.cuts = sections(set);
  layoutSheet(set); sectionSheets(set); roadSheet(set); placeSheet(set); scheduleSheets(set); areaSheet(set); titleBlocks(set);
  return set.pages;
}
/** The whole colony on one A3 sheet: what a builder, an engineer and a site office need at a glance. */
export function onePage(L, opts = {}) {
  const set = open(L, opts), { reg, o } = set, st = L.stats || {}, v = viewFor(padded(set.bb, 9), PLAN), pg = frame(set, 'Colony plan', v.sc), usual = usualSizes(set), types = (st.byType || []).filter((t) => t.achieved);
  pg.save(); pg.clipRect(PLAN); ground(set, pg, v); colouredPlots(set, pg, v, types); boundary(set, pg, v, 0.7);
  for (const a of reg.places) nameOrTag(set, pg, v, a);
  for (const m of [...set.marks].flatMap(([id, ms]) => ms.slice(0, 1).map((m) => ({ ...m, r: reg.roads.find((r) => r.id === id) })))) { const q = v.P(m.c), n = [m.b[1] - m.a[1], m.a[0] - m.b[0]]; pg.text(q[0], q[1], `${f1(m.width).replace(/\.0$/, '')} m`, 2.3, { bold: true, align: 'c', mid: true, color: '#55585c', halo: true, rot: upright((-Math.atan2(n[1], n[0]) * 180) / Math.PI) }); }
  (L.site.gates || []).forEach((g, i) => gateMark(pg, v, g, i)); pg.restore();
  const x = SIDE.x; let y = SIDE.y; northArrow(pg, x + 12, y + 15, o.northDeg, set); scaleBar(pg, x + 28, y + 13, v.k); y += 38;
  for (const [i, [n, t]] of [[int(reg.plots.length), 'plots'], [f2(st.siteArea / ACRE_M2), 'acres'], [`${Math.round((st.plotArea / st.siteArea) * 100)} %`, 'land in plots']].entries()) { pg.text(x + i * 29, y, n, 6.4, { bold: true, color: ACCENT }); pg.text(x + i * 29, y + 4.6, t, 2.4, { color: GREY }); }
  y = heading(pg, x, y + 16, 'Plot sizes') + 1.5;
  for (const [i, t] of types.entries()) { const u = usual.get(t.typeId); pg.rect(x, y + 0.6, 4.4, 3.4, { fill: TINT[i % TINT.length], stroke: INK, w: 0.12 }); pg.text(x + 7, y + 3.4, t.label, 2.5, { bold: true }); pg.text(x + 34, y + 3.4, u ? `${f2(u.w)} x ${f2(u.d)} m` : '', 2.3, { color: GREY }); pg.text(x + PANEL, y + 3.4, `${int(t.achieved)} plots`, 2.5, { align: 'r' }); y += 5.4; }
  y = heading(pg, x, y + 8, 'Land use'); y = table(pg, x, y, [{ w: 46 }, { w: 22, a: 'r' }, { w: 16, a: 'r' }], [['', 'sq m', 'share'], ...landRows(set).map(([k, a]) => [k, int(a), `${Math.round((a / st.siteArea) * 100)} %`])], { rh: 4.8 });
  y = heading(pg, x, y + 9, 'Gardens and facilities'); const rh = Math.min(4.6, (SIDE.y + SIDE.h - y - 3) / (reg.places.length + 1));
  table(pg, x, y, [{ w: 9, a: 'c' }, { w: 54 }, { w: 21, a: 'r' }], [['No.', 'Name', 'sq m'], ...reg.places.map((a) => [a.no, a.name, int(a.area)])], { rh, sz: Math.min(2.3, rh * 0.52) });
  titleBlocks(set); return set.pages;
}
export const onePagePdf = (L, opts = {}) => toPdf(onePage(L, opts), { title: `${opts.project || 'Colony layout'} plan` });
export const TINT = ['#f2d7b6', '#cfe0ee', '#f3ecc0', '#dccfe8', '#f0c9bd', '#cfe6e0', '#e3e0d6', '#e9d3de'];
function colouredPlots(set, pg, v, types) {
  const col = new Map(types.map((t, i) => [t.typeId, TINT[i % TINT.length]])); for (const p of set.reg.plots) pg.rings([p.outer.map(v.P)], { fill: col.get(p.typeId) || '#ffffff', stroke: '#4a4a4a', w: 0.13 });
  for (const p of set.reg.plots) { const c = set.pole(p), s = plotNo(p), sz = Math.min(2.6, (c[2] * 2 * v.k * 0.86) / Math.max(0.6, textWidth(s, 1, true))), q = v.P(c); if (sz >= 0.7) pg.text(q[0], q[1], s, sz, { bold: true, align: 'c', mid: true }); }
}
function nameOrTag(set, pg, v, a) { const c = set.pole(a), q = v.P(c), sz = Math.min(3, (3 * 1.8 * c[2] * v.k) / textWidth(a.name, 3, true)); sz < 1.5 ? tag(pg, q[0], q[1], a.no) : pg.text(q[0], q[1], a.name, sz, { bold: true, align: 'c', mid: true, halo: true }); }
/** the plan alone, in colours, for a brochure: drawn into `box` of a page. `lit(plot)` = only these plots are coloured */
export function planInto(set, pg, box, { lit = null, names = true } = {}) {
  const bb = padded(set.bb, 4), k = Math.min(box.w / (bb.maxX - bb.minX), box.h / (bb.maxY - bb.minY)), ox = box.x + (box.w - (bb.maxX - bb.minX) * k) / 2, oy = box.y + (box.h + (bb.maxY - bb.minY) * k) / 2, v = { k, P: (p) => [ox + (p[0] - bb.minX) * k, oy - (p[1] - bb.minY) * k] };
  const land = set.L.site; ground({ ...set, L: { ...set.L, site: { ...land, context: null } } }, pg, v, lit ? { road: '#efeeec', tone: (a) => (/park|kids|garden/.test(a.kind) ? '#dcebd1' : '#f1efea') } : {});
  if (lit) for (const p of set.reg.plots) pg.rings([p.outer.map(v.P)], { fill: lit(p) ? ACCENT : '#ffffff', stroke: lit(p) ? '#ffffff' : '#d5d3cf', w: 0.1 }); else colouredPlots(set, pg, v, (set.L.stats?.byType || []).filter((t) => t.achieved));
  boundary(set, pg, v, lit ? 0.25 : 0.5); if (names) { for (const a of set.reg.places) if (!/utility|substation/.test(a.kind)) nameOrTag(set, pg, v, a); (land.gates || []).forEach((g, i) => gateMark(pg, v, g, i, 0, 3)); }
  return v;
}
export { northArrow };
export const drawingSetPdf = (L, opts = {}) => toPdf(drawingPages(L, opts), { title: `${opts.project || 'Colony layout'} ${L.id || ''} drawing set` });
