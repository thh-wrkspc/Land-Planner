// The flat plan: the colony drawn from above as a drawing, with plot numbers and sizes. Drag to move, wheel or two fingers to zoom, tap for the card.
import { buildPlanInner, ringPath, layoutBounds } from './planSvg.js';
import { statusLayerSvg } from './status.js';
import { PAL, bbox } from './util.js';
import { S } from './state.js';
import { $ } from './shell.js';
import { theme, facilityName } from './words.js';

const NS = 'http://www.w3.org/2000/svg', el = (t) => document.createElementNS(NS, t);
let box = null, svg, art, heat, mark, north, layout = null, cam = { x: 0, y: 0, k: 1 }, room = { top: 60, bottom: 100, side: 24 }, drawn = {}, tap = () => {}, over = () => {};

function build() {
  box = document.createElement('div'); box.id = 'flat'; svg = el('svg'); [art, heat, mark] = [el('g'), el('g'), el('g')];
  heat.setAttribute('pointer-events', 'none'); mark.setAttribute('pointer-events', 'none'); svg.append(art, heat, mark);
  north = document.createElement('span'); north.className = 'north'; north.innerHTML = '<svg width="28" height="34" viewBox="0 0 28 34" role="img" aria-label="North"><path d="M14 10l6 20-6-4-6 4z" fill="currentColor"/><text x="14" y="8" font-size="10" font-weight="700" text-anchor="middle" fill="currentColor">N</text></svg>';
  box.append(svg, north); $('#stage').append(box);

  const down = new Map(); let moved = 0, span = 0;
  const gap = () => { const [a, b] = [...down.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  svg.addEventListener('pointerdown', (e) => { svg.setPointerCapture(e.pointerId); down.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (down.size === 1) moved = 0; else { moved = 99; span = gap(); } over(null); });
  svg.addEventListener('pointermove', (e) => {
    const was = down.get(e.pointerId); if (!was) return over(refAt(e));
    const dx = e.clientX - was.x, dy = e.clientY - was.y; moved += Math.hypot(dx, dy); down.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cam.x -= dx / cam.k / down.size; cam.y -= dy / cam.k / down.size;
    if (down.size === 2) { const g = gap(), [a, b] = [...down.values()]; zoom((a.x + b.x) / 2, (a.y + b.y) / 2, g / span); span = g; } else place();
  });
  const up = (e) => { if (down.delete(e.pointerId) && !down.size && moved < 6 && e.type === 'pointerup') tap(refAt(e)); };
  svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up); svg.addEventListener('pointerleave', () => over(null));
  svg.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))); }, { passive: false });
}
/** what lies under the pointer, in the same form as the 3D model gives it */
function refAt(e) {
  const d = document.elementFromPoint(e.clientX, e.clientY)?.dataset || {}, of = (list, id) => list.find((x) => x.id === id);
  const kind = d.pid ? 'plot' : d.am ? 'amenity' : d.gid ? 'green' : d.road ? 'road' : null; if (!kind) return null;
  const item = { plot: () => of(layout.plots, d.pid), amenity: () => of(layout.amenities, d.am), green: () => of(layout.greens, d.gid), road: () => of(layout.roads, d.road) }[kind]();
  return item ? { kind, item, clientX: e.clientX, clientY: e.clientY } : null;
}
let moved_ = () => {};
export const onFlatMove = (fn) => (moved_ = fn);
/** where a spot of the plan is on the screen */
export const flatSpot = (p) => [(p[0] - cam.x) * cam.k + innerWidth / 2, (-p[1] - cam.y) * cam.k + innerHeight / 2];
function place() {
  const w = innerWidth, h = innerHeight, { x, y, k } = cam; svg.setAttribute('viewBox', `${x - w / 2 / k} ${y - h / 2 / k} ${w / k} ${h / k}`);
  svg.style.setProperty('--fs-num', 11.5 / k); svg.style.setProperty('--fs-dim', 9.5 / k); svg.style.setProperty('--fs-am', 12.5 / k);
  const px = drawn.narrow * k; svg.setAttribute('class', `${px > 15 ? 'num ' : ''}${px > 42 ? 'dim ' : ''}${k > 0.8 * fitK() ? 'am ' : ''}${k > 2.2 * fitK() ? 'near ' : ''}${k > 2.2 ? 'edge' : ''}`); moved_();
}
function zoom(cx, cy, f) {
  const k = Math.max(0.3, Math.min(120, cam.k * f)), dx = cx - innerWidth / 2, dy = cy - innerHeight / 2;
  cam = { k, x: cam.x + dx / cam.k - dx / k, y: cam.y + dy / cam.k - dy / k }; place();
}
const fitK = () => { const b = bbox([layout.site.outer]); return Math.min((innerWidth - 2 * room.side) / b.w, (innerHeight - room.top - room.bottom) / b.h); };
function fitFlat() {
  const b = bbox([layout.site.outer]), k = fitK();
  cam = { k, x: (b.minx + b.maxx) / 2, y: -(b.miny + b.maxy) / 2 + (room.bottom - room.top) / 2 / k }; place();
}
/** draw `l`; look: { mode, room, heat, ref }. A new layout, or a window of another size, is fitted to the screen again */
export function showFlat(l, look, on) {
  if (!box) build(); tap = on.tap; over = on.over; box.hidden = false; $('#gl').hidden = true;
  const th = theme(), fresh = layout !== l || drawn.w !== innerWidth || drawn.h !== innerHeight, pal = PAL[th]; layout = l; room = look.room;
  drawn = { mode: look.mode, w: innerWidth, h: innerHeight, narrow: Math.min(...l.plots.map((p) => Math.min(p.w, p.d))) };
  box.style.background = pal.bg; box.style.color = pal.text; north.style.rotate = `${-(S.brief.northDeg || 0)}deg`;
  art.innerHTML = buildPlanInner(l, { theme: th, colorMode: look.mode, interactive: true, nameOf: facilityName, fsRoom: 12.5 / fitK() }) + statusLayerSvg(l, pal.site);
  flatHeat(look.heat); flatMark(look.ref); fresh ? fitFlat() : place();
}
export const hideFlat = () => { if (box) box.hidden = true; $('#gl').hidden = false; };
const heatSvg = (f) => (f ? `<image href="${f.canvas.toDataURL('image/png')}" x="${f.box.minx}" y="${-f.box.maxy}" width="${f.box.maxx - f.box.minx}" height="${f.box.maxy - f.box.miny}" preserveAspectRatio="none"/>` : '');
export function flatHeat(f) { drawn.heat = f; heat.innerHTML = heatSvg(f); }
export function flatMark(ref) {
  const p = ref?.type === 'plot' && layout.plots.find((x) => x.id === ref.id); mark.innerHTML = p ? `<path d="${ringPath(p.outer)}" fill="none" stroke="var(--go)" stroke-width="3.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` : '';
}
/** what the saved picture must show as well */
export const flatPicture = () => ({ colorMode: drawn.mode, nameOf: facilityName, over: heatSvg(drawn.heat) + statusLayerSvg(layout, PAL[theme()].site) });
