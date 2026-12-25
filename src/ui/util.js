// Units, geometry helpers, palette. All geometry is metres, y-up.
export const FT = 0.3048, SQFT = 0.09290304, SQYD = 0.83612736, ACRE = 4046.8564224;

/* ---------------- units ---------------- */
const U = { len: 'ft', area: 'sqft' };
export const getUnits = () => U;
export const setUnits = (u) => Object.assign(U, u);
export const AREA_UNITS = {
  sqft: { label: 'sq ft', f: SQFT, d: 0 }, sqyd: { label: 'sq yd', f: SQYD, d: 0 },
  m2: { label: 'm²', f: 1, d: 0 }, acre: { label: 'acre', f: ACRE, d: 2 },
};
export const lenToDisp = (m) => (U.len === 'ft' ? m / FT : m);
export const lenFromDisp = (v) => (U.len === 'ft' ? v * FT : v);
export const lenLabel = () => (U.len === 'ft' ? 'ft' : 'm');
export function fmtNum(n, d = 0) {
  if (n == null || !isFinite(n)) return '–';
  return n.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
}
export function fmtLen(m, d, unit = true) {
  if (m == null || !isFinite(m)) return '–';
  const v = lenToDisp(m);
  const dd = d ?? (U.len === 'ft' ? (Math.abs(v) < 100 ? 1 : 0) : (Math.abs(v) < 20 ? 2 : Math.abs(v) < 200 ? 1 : 0));
  return fmtNum(v, dd) + (unit ? ' ' + lenLabel() : '');
}
export function fmtLenShort(m) { // plot dims on plan: 30 / 9.14
  const v = lenToDisp(m); return fmtNum(v, U.len === 'ft' ? (Math.abs(v - Math.round(v)) < 0.06 ? 0 : 1) : (v < 30 ? 1 : 0));
}
export function fmtArea(m2, unit, withUnit = true) {
  const k = AREA_UNITS[unit || U.area];
  const v = m2 / k.f;
  const d = k.d || (v < 100 && k.label !== 'acre' ? 1 : 0);
  return fmtNum(v, k.d || d) + (withUnit ? ' ' + k.label : '');
}
export const areaAll = (m2) => `${fmtArea(m2, 'sqft')} · ${fmtArea(m2, 'sqyd')} · ${fmtArea(m2, 'm2')}`;
export const fmtPct = (v, d = 1) => (v == null || !isFinite(v) ? '–' : v.toFixed(d) + '%');

/* ---------------- geometry ---------------- */
export function signedArea(r) { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
export const ringArea = (r) => Math.abs(signedArea(r));
export function ringPerimeter(r) { let s = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; s += Math.hypot(q[0] - p[0], q[1] - p[1]); } return s; }
export function polyArea(poly) { return ringArea(poly.outer) - (poly.holes || []).reduce((s, h) => s + ringArea(h), 0); }
export function bbox(rings) {
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (const r of rings) for (const [x, y] of r) { if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y; }
  return { minx, miny, maxx, maxy, w: maxx - minx, h: maxy - miny };
}
export function centroid(r) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; const f = p[0] * q[1] - q[0] * p[1]; a += f; cx += (p[0] + q[0]) * f; cy += (p[1] + q[1]) * f; }
  if (Math.abs(a) < 1e-9) { const n = r.length; return [r.reduce((s, p) => s + p[0], 0) / n, r.reduce((s, p) => s + p[1], 0) / n]; }
  return [cx / (3 * a), cy / (3 * a)];
}
export function pointInRing(pt, r) {
  let inside = false; const [x, y] = pt;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function projectOnSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
  const x = a[0] + dx * t, y = a[1] + dy * t;
  return { t, x, y, d: Math.hypot(p[0] - x, p[1] - y) };
}
export function distToRing(p, r) { let m = Infinity; for (let i = 0; i < r.length; i++) m = Math.min(m, projectOnSeg(p, r[i], r[(i + 1) % r.length]).d); return m; }
// Plot type name, always the type's own label. The engine overwrites p.label on infill plots (e.g. "Irregular corner plot"), so the name comes from
// stats.byType (by typeId) and edge / irregular status is a separate flag (isEdgePlot), never the type name.
const GENERIC_PLOT_LABEL = /^irregular corner plot$/i;
export const isEdgePlot = (p) => !!p && ((p.shape && p.shape !== 'rectangle') || (p.flags || []).some((f) => f === 'edge' || f === 'irregular') || GENERIC_PLOT_LABEL.test(p.label || ''));
const TL_CACHE = new WeakMap();
export function typeLabels(layout) {
  let m = TL_CACHE.get(layout); if (m) return m;
  m = new Map();
  for (const t of layout?.stats?.byType || []) if (t.label) m.set(t.typeId, t.label);
  for (const p of layout?.plots || []) if (!m.has(p.typeId) && p.label && !isEdgePlot(p)) m.set(p.typeId, p.label);
  for (const p of layout?.plots || []) if (!m.has(p.typeId)) m.set(p.typeId, p.typeId);
  TL_CACHE.set(layout, m); return m;
}
export const typeLabelOf = (layout, p) => typeLabels(layout).get(p.typeId) ?? p.label;
export const ensureCCW = (r) => (signedArea(r) < 0 ? [...r].reverse() : r);
export function dedupeRing(r) {
  const o = []; for (const p of r) { const l = o[o.length - 1]; if (!l || Math.hypot(p[0] - l[0], p[1] - l[1]) > 1e-6) o.push([p[0], p[1]]); }
  if (o.length > 1 && Math.hypot(o[0][0] - o[o.length - 1][0], o[0][1] - o[o.length - 1][1]) < 1e-6) o.pop();
  return o;
}
export function edgeLen(r, i) { const p = r[i], q = r[(i + 1) % r.length]; return Math.hypot(q[0] - p[0], q[1] - p[1]); }
export function entryPoint(outer, entry) {
  if (!outer?.length) return null;
  let i = entry?.edge, t = entry?.t ?? 0.5;
  if (i == null || i >= outer.length) { let b = 0; for (let k = 0; k < outer.length; k++) if (edgeLen(outer, k) > edgeLen(outer, b)) b = k; i = b; t = 0.5; }
  const p = outer[i], q = outer[(i + 1) % outer.length];
  const x = p[0] + (q[0] - p[0]) * t, y = p[1] + (q[1] - p[1]) * t;
  const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
  const s = signedArea(outer) >= 0 ? 1 : -1; // inward normal
  return { edge: i, t, xy: [x, y], normal: [(-(q[1] - p[1]) / l) * s, ((q[0] - p[0]) / l) * s] };
}
export function parseCoords(text, scale = 1) {
  const pts = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi);
    if (m && m.length >= 2) pts.push([parseFloat(m[0]) * scale, parseFloat(m[1]) * scale]);
  }
  return pts;
}
export const FACINGS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export function facingFromVec(nx, ny) { // y-up, N = +y
  const a = (Math.atan2(nx, ny) * 180) / Math.PI; return FACINGS[((Math.round(a / 45) % 8) + 8) % 8];
}

/* ---------------- palette ---------------- */
export const PAL = {
  day: { bg: '#f6f6f4', site: '#fcfcfa', plot: '#a98d6a', plotC: '#bfa47e', road: '#8a8a86', green: '#7aac4e', buffer: '#b8b5a7', leftover: '#d9b596', amenity: '#dcc7a6', sport: '#5f907b', comm: '#c8a3c0', util: '#b3a7c9', ink: '#23262a', stroke: '#f6f6f4', text: '#2b2f33', accent: '#d9822b' },
  night: { bg: '#090b0e', site: '#0e1115', plot: '#8b6a48', plotC: '#9b7b57', road: '#4a4e54', green: '#4f8447', buffer: '#666a66', leftover: '#806554', amenity: '#a08e72', sport: '#4c8574', comm: '#94708e', util: '#6f6788', ink: '#cfd3d8', stroke: '#090b0e', text: '#d7dade', accent: '#e8953d' },
};
export const TYPE_COLORS = {
  day: ['#b08d62', '#5f8fb3', '#cc7a4f', '#8fa35a', '#9b7db0', '#d1b45e', '#4fa39a', '#b9686f'],
  night: ['#94704a', '#4d7494', '#a85f3c', '#74854a', '#7d6590', '#a8903e', '#3f827b', '#964f57'],
};
export const FACING_COLORS = { N: '#6f94c7', NE: '#76b7b2', E: '#e2a93b', SE: '#e0803c', S: '#c9564c', SW: '#a2619d', W: '#7a6fbf', NW: '#5a85a0' };
export const AMENITY_META = {
  park: { label: 'Park / garden', icon: 'tree', pal: 'green' },
  plaza: { label: 'Entrance court', icon: 'star', pal: 'amenity' },
  clubhouse: { label: 'Clubhouse', icon: 'home', pal: 'amenity' },
  temple: { label: 'Temple', icon: 'temple', pal: 'amenity' },
  commercial: { label: 'Commercial', icon: 'shop', pal: 'comm' },
  sports: { label: 'Sports court', icon: 'ball', pal: 'sport' },
  kids: { label: 'Kids play area', icon: 'person', pal: 'green' },
  utility: { label: 'Utility / STP', icon: 'bolt', pal: 'util' },
  substation: { label: 'Electrical substation', icon: 'bolt', pal: 'util' },
  community: { label: 'Community hall', icon: 'users', pal: 'amenity' },
  ews: { label: 'EWS housing', icon: 'house', pal: 'amenity' },
  custom: { label: 'Custom amenity', icon: 'star', pal: 'amenity' },
  rotary: { label: 'Fountain circle', icon: 'tree', pal: 'green' },
};
export const amenityFill = (kind, theme) => PAL[theme][(AMENITY_META[kind] || { pal: 'amenity' }).pal];
export const typeColor = (idx, theme) => TYPE_COLORS[theme][idx % TYPE_COLORS[theme].length];
