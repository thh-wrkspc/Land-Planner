// Plot sales status (available / booked / sold / hold). A second colour channel, separate from the plot-type colour.
// Kept in the UI state (localStorage) per layout, keyed by a fingerprint of the layout so a different layout never inherits old marks.
import { h, esc } from './dom.js';
import { S, on, emit, persist, variant } from './state.js';
import { ringPath } from './planSvg.js';

export const STATUSES = [['available', 'Available'], ['booked', 'Booked'], ['sold', 'Sold'], ['hold', 'Hold']];
// colour-blind-safe (Okabe-Ito based); the same palette is used by the 3D viewer. Available keeps the plot's own colour (swatch = neutral plot colour).
export const STATUS_COLORS = { available: '#a98d6a', booked: '#e69f00', sold: '#d55e00', hold: '#cc79a7' };
const STATUS_EDGE = { booked: '#8a5f00', sold: '#8a3a00', hold: '#7d4468' };
export const statusLabel = (st) => (STATUSES.find((s) => s[0] === st) || STATUSES[0])[1];

const fp = new WeakMap();
export function layoutKey(l) {
  if (!l?.plots) return '';
  let k = fp.get(l);
  if (!k) { let sx = 0, sy = 0; for (const p of l.plots) { sx += p.outer[0][0]; sy += p.outer[0][1]; } k = `${l.id}|${l.plots.length}|${Math.round(sx)}|${Math.round(sy)}`; fp.set(l, k); }
  return k;
}
const store = () => (S.ui.plotStatus ||= {});
export const getStatus = (l, id) => store()[layoutKey(l)]?.[id] || 'available';
export function setStatus(l, id, st) {
  if (!l || id == null) return;
  const m = store(), k = layoutKey(l);
  if (!m[k]) { m[k] = {}; const keys = Object.keys(m); if (keys.length > 8) delete m[keys[0]]; } // keep the marks of the last 8 layouts
  if (st === 'available') delete m[k][id]; else m[k][id] = st;
  persist(); emit('status', { id, status: st });
}
export function statusCounts(l) {
  const c = { available: 0, booked: 0, sold: 0, hold: 0 }, m = store()[layoutKey(l)] || {};
  for (const p of l?.plots || []) c[m[p.id] || 'available']++;
  return c;
}
/** the marks of these layouts, kept with the saved project so another browser shows them too */
export function marksOf(layouts) {
  const m = store(), out = {};
  for (const l of layouts || []) { const k = layoutKey(l); if (m[k] && Object.keys(m[k]).length) out[k] = m[k]; }
  return out;
}
export const addMarks = (marks) => { Object.assign(store(), marks); };
let filter = new Set(); // statuses to show (empty = all)
export const getFilter = () => filter;
export function toggleFilter(st) { filter = new Set(filter); filter.has(st) ? filter.delete(st) : filter.add(st); emit('status', {}); }

/** small chip row: colour dot + name + count; click = show only that status */
export function createStatusBar() {
  const el = h('div.stbar', { role: 'group', 'aria-label': 'Plot status' });
  function render() {
    const l = variant(); el.hidden = !l?.plots?.length; el.innerHTML = '';
    if (el.hidden) return;
    const c = statusCounts(l);
    for (const [id, label] of STATUSES) el.append(h('button.stchip' + (filter.has(id) ? '.on' : ''), { type: 'button', 'aria-pressed': String(filter.has(id)), title: `${label}: ${c[id]} plots. Click to show only ${label.toLowerCase()} plots.`, onclick: () => toggleFilter(id) }, h('i', { style: { background: STATUS_COLORS[id] } }), label, h('b', String(c[id]))));
  }
  for (const t of ['status', 'result', 'variant']) on(t, render);
  render();
  return el;
}

/** buttons for the plot card (event delegation: data-st) */
export function statusRowHTML(l, plot) {
  const cur = getStatus(l, plot.id);
  return '<div class="dc-status" title="Mark this plot">' + STATUSES.map(([id, label]) => `<button type="button" data-st="${id}" class="${id === cur ? 'on' : ''}" style="--c:${STATUS_COLORS[id]}">${esc(label)}</button>`).join('') + '</div>';
}

/** SVG layer for the flat plan: darker-outlined fills for booked / sold / hold, and a veil over plots hidden by the filter */
export function statusLayerSvg(l, bg) {
  if (!l?.plots) return '';
  const m = store()[layoutKey(l)] || {}, f = filter, out = [];
  for (const p of l.plots) {
    const st = m[p.id] || 'available', d = ringPath(p.outer);
    if (st !== 'available') out.push(`<path d="${d}" fill="${STATUS_COLORS[st]}" fill-opacity=".85" stroke="${STATUS_EDGE[st]}" stroke-width="1.8" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`);
    if (f.size && !f.has(st)) out.push(`<path d="${d}" fill="${bg}" fill-opacity=".78"/>`);
  }
  return out.join('');
}
