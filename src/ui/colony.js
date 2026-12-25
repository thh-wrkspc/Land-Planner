// The colony on screen: the 3D model, one bar at the bottom, and the small windows opened from it.
import { ic, esc } from './dom.js';
import { S, variant, selectVariant } from './state.js';
import { mountViewer } from './adapters.js';
import { plotColorFn, legendFor } from './planSvg.js';
import { heatField, heatT } from './heatField.js';
import { computeUsage } from '../engine/usage.js';
import { PLC_LABELS } from '../engine/plc.js';
import { PROFILES } from '../engine/index.js';
import { STATUS_COLORS, getStatus, setStatus, statusCounts } from './status.js';
import { resolveRef } from './cards.js';
import { locateTargets } from './locate.js';
import { exportAs } from './exporter.js';
import { createPadUi } from './padUi.js';
import { toast } from './toast.js';
import { app } from './pages.js';
import { $, DO, ON, V, main, small, pick, opts, menu, mi, tile, sheet, shut, keepOpen } from './shell.js';
import { area, size, theme, pct, unit, FACE, knowsNorth, faces, STATES, SUBJECTS, subjectOf, plainly, kept, plotNo, facilityName } from './words.js';
import { FT } from './util.js';
import { PAPER } from './pictures.js';
import { showFlat, hideFlat, flatHeat, flatMark, flatSpot, onFlatMove } from './flat.js';
import { len, centre, spotOf, plotPicture, plotTags, nearby, nearHtml, placeFacts, roadFacts, planFacts } from './facts.js';

let viewer = null, mounting = null, shown = null;
const SALE = [['available', 'Free'], ['booked', 'Booked'], ['sold', 'Sold'], ['hold', 'Hold']];
const saleOf = (p) => getStatus(variant(), p.id);
const typesOf = () => (S.result?.brief || S.brief).plotTypes;

/* ---------- the 3D model ---------- */
/** room for the bar; the colony otherwise fills the screen */
function frame() {
  const near = small() ? 8 : V.cam === 'gate' ? 0 : V.cam === 'top' ? -0.03 * innerHeight : -0.34 * innerHeight, plain = V.colour === 'none';
  const f = small() ? { top: 64, bottom: plain ? 146 : 190 } : { top: 54, bottom: plain ? 96 : 146 };
  viewer.setInsets(Object.fromEntries(['left', 'right', 'top', 'bottom'].map((k) => [k, (f[k] || 0) + near])));
}
async function mount() {
  viewer = await mountViewer($('#gl'), { soft: true, theme: theme(), labels: V.names, northArrow: 'bottom-right', paper: PAPER });
  if (!viewer) throw new Error('The 3D view could not start in this browser.');
  viewer.setSelectGray(false); viewer.setAreaText(area);
  viewer.onHover(hover); viewer.setSurroundings(V.around);
  viewer.onClick(refTap); viewer.onCameraChange(placeBox); onFlatMove(placeBox);
  const pad = createPadUi(viewer); let labels = V.names;                     // game controller; the camera itself is moved in render3d/gamepad.js
  viewer.onPad?.((n) => {
    if (V.step !== 'colony') return; const r = pad(n); if (r) return r;
    if (n.startsWith('say:')) return toast(n.slice(4), 'info', 6000);
    if (n === 'top') DO.cam('top'); else if (n === 'iso' || n === 'home') DO.cam('iso'); else if (n === 'labels') viewer.setLabels((labels = !labels)); else if (n === 'next') DO.turn(1); else if (n === 'prev') DO.turn(-1);
  });
  window.__colonyModelShot = () => viewer.picture(matchMedia('(pointer:coarse)').matches ? 3000 : 4096); window.__colonyViewer = viewer;
}
export async function show3d() {
  try { await (mounting ||= mount()); } catch (e) { console.error(e); return toast(e.message, 'error', 9000); }
  const l = variant(); if (!l || V.step !== 'colony') return;
  if (V.flat) return paint();
  viewer.resize(); if (shown === l) return frame();
  shown = l; V.ref = null; V.cam = 'iso'; V.gate = 0; frame();
  viewer.setLayout(l); viewer.setNorth(S.brief.northDeg || 0); viewer.setPlotStatus(saleOf); paint(); viewer.setView('iso', true);
}
const usageKept = new WeakMap();
const usage = (l) => { if (!usageKept.has(l)) usageKept.set(l, computeUsage(l)); return usageKept.get(l); };
const MODE = { size: 'type', price: 'plc', facing: 'facing' };
/* The timeline: one day in half hours, one week in hours, one year in months. A moment = [day type, hour, month].
   All moments of a span share one scale, so a quiet hour looks quiet and the evening looks busy. */
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const STEPS = { day: 48, week: 168, year: 12 }, PACE = { day: 350, week: 200, year: 1100 };
const moment = (span, i) => (span === 'year' ? { month: i } : span === 'week' ? { dt: i >= 120 ? 'weekend' : 'weekday', h: i % 24 } : { dt: 'weekday', h: i / 2 });
/** the value of 24 hourly numbers at any time of the day; between two hours it moves evenly from one to the other */
const atHour = (f, h) => { const a = Math.floor(h), t = h - a; return f[a] * (1 - t) + f[(a + 1) % 24] * t; };
const oClock = (h) => `${Math.floor(h) % 12 || 12}${h % 1 ? ':30' : ''} ${h % 24 < 12 ? 'AM' : 'PM'}`;
const whenText = (i) => (V.span === 'year' ? MONTHS[i] : V.span === 'week' ? `${DAYS[Math.floor(i / 24)]} ${oClock(i % 24)}` : oClock(i / 2));
/** how many people are on the way at a moment, and where most of them go */
function crowd(U, m) {
  if (m.month !== undefined) return { n: U.months[m.month].mean / U.months[m.month].days, to: '' };
  const list = [...U.gates.map((g) => ['', atHour(g.out[m.dt], m.h) + atHour(g.in[m.dt], m.h)]), ...U.amenities.map((a) => [facilityName(a), atHour(a.arrivals[m.dt], m.h)])], sum = new Map();
  for (const [t, v] of list) sum.set(t, (sum.get(t) || 0) + v);
  const top = [...sum].filter((x) => x[0]).sort((a, b) => b[1] - a[1])[0]; return { n: [...sum.values()].reduce((a, v) => a + v, 0), to: top?.[1] > 0 ? top[0] : '' };
}
function roadHeat(l) {
  const U = usage(l), m = moment(V.span, V.at[V.span]), top = m.month === undefined ? Math.max(...U.hours.weekday.map((x) => x.mean), ...U.hours.weekend.map((x) => x.mean)) : Math.max(...U.months.map((x) => x.mean));
  const load = (s) => (top > 0 ? (m.month === undefined ? atHour(s.flowHour[m.dt], m.h) : s.monthTotals[m.month]) / top : 0);
  const f = heatField(l.site.outer, l.site.holes || [], U.stretches.map((s) => ({ polygons: s.polygons, t: heatT(load(s)) }))), cv = document.createElement('canvas');
  cv.width = f.w; cv.height = f.h; cv.getContext('2d').putImageData(new ImageData(f.rgba, f.w, f.h), 0, 0); return { canvas: cv, box: f.box };
}
const refTap = (ref) => { hover(null); V.ref = ref && ref.item ? { type: ref.kind, id: ref.item.id, at: ref.point ? [ref.point.x, ref.point.y] : null } : null; if (V.flat) flatMark(V.ref); drawCard(); };
function paint() {
  const c = V.colour, l = variant(), heat = c === 'busy' ? roadHeat(l) : null;
  if (V.flat) return showFlat(l, { mode: MODE[c] || 'plain', heat, ref: V.ref, room: small() ? { top: 74, bottom: c === 'none' ? 140 : 200, side: 14 } : { top: 74, bottom: c === 'none' ? 92 : 146, side: 40 } }, { tap: refTap, over: hover });
  viewer.setHouses(c === 'none'); viewer.setRoadHeat(heat);
  viewer.setPlotTint(MODE[c] ? plotColorFn(l, MODE[c], theme()) : null);
}
/** units, light or dark, north, new layouts: whatever changed outside this file */
export function refresh3d() {
  if (!viewer) return; viewer.setAreaText(area); viewer.setTheme(theme()); viewer.setNorth(S.brief.northDeg || 0);
  if (V.flat && V.step === 'colony') return paint();
  if (shown && shown === variant()) { viewer.setPlotStatus(saleOf); paint(); }
}
addEventListener('resize', () => { if (!viewer || V.step !== 'colony') return; if (V.flat) return paint(); viewer.resize(); frame(); boxAt = null; placeBox(); });

/* ---------- the screen ---------- */
const COLOURS = [['none', 'Homes'], ['size', 'Plot sizes'], ['price', 'Price'], ['facing', 'Facing'], ['busy', 'Busy roads'], ['sales', 'Sales']];
export function drawColony() {
  const l = variant(); $('#stage').classList.toggle('nonorth', !knowsNorth());      // an arrow that nobody has set would only mislead
  drawnRef = ''; main.innerHTML = `<svg class="lead" hidden aria-hidden="true"><path pathLength="1"/><circle class="ring" r="5"/><circle r="4"/></svg><section class="card plot" hidden aria-label="Details"></section><div class="legend"></div>${knowsNorth() ? '' : `<button class="card nset" data-do="place">${ic('compass', 17)}Set north</button>`}<div class="card dock"><button class="side" data-do="view" aria-haspopup="menu">${ic('eye', 18)}View</button><button class="round" data-do="turn" data-v="-1" aria-label="Previous plan">${ic('left', 19)}</button><button class="name" data-do="about" title="About this plan"><b>${esc(l.name)}</b><span>${l.plots.length} plots${ic('info', 13)}</span></button><button class="round" data-do="turn" data-v="1" aria-label="Next plan">${ic('right', 19)}</button><button class="side" data-do="step" data-v="plans">${ic('plan', 18)}All plans</button></div>`;
  drawLegend(); drawCard();
}
function drawLegend() {
  const el = main.querySelector('.legend'); if (!el) return;
  const l = variant(), sw = (c, t) => `<span><i style="background:${c}"></i>${t}</span>`, c = V.colour; let html = '';
  el.classList.toggle('time', c === 'busy');
  if (c === 'busy') html = `<button class="round" data-do="play"></button><span class="track">${bars(usage(l))}<input type="range" min="0" max="${STEPS[V.span] - 1}" value="${V.at[V.span]}" aria-label="Time"></span><span class="now"><b></b><small></small></span>${pick('span', [['day', 'Day'], ['week', 'Week'], ['year', 'Year']], V.span, 'Length of the timeline')}<span>Quiet<span class="ramp"></span>Busy</span>`;
  else if (c === 'sales') { const n = statusCounts(l); html = SALE.map(([k, t]) => sw(STATUS_COLORS[k], `${t} ${n[k]}`)).join(''); }
  else if (c === 'size') { const col = plotColorFn(l, 'type', theme()); html = typesOf().map((t) => { const p = l.plots.find((x) => x.typeId === t.id); return p ? sw(col(p), size(t.w, t.d)) : ''; }).join(''); }
  else if (MODE[c]) html = legendFor(l, MODE[c], theme()).map((x) => sw(x.color, c === 'facing' ? FACE[x.label] || x.label : x.label === 'Base rate' ? 'Base price' : x.label)).join('');
  el.innerHTML = html; if (c === 'busy') clock();
}
/* The box of what was tapped: a line runs from the thing itself to the box, so the eye is led there. The box stays where it opened; the line follows the thing when the view turns. */
let spot = null, boxAt = null, drawnRef = '';
function drawCard() {
  const el = main.querySelector('.plot'), line = main.querySelector('.lead'); if (!el) return; const r = V.ref && resolveRef(variant(), V.ref), key = r ? `${r.type}:${r.item.id}` : ''; el.hidden = !r; line.toggleAttribute('hidden', !r); if (!r) { drawnRef = ''; spot = null; return; }
  const x = r.item, l = variant(), head = (t, s = '') => `<header><div><h2>${t}</h2>${s}</div><button class="round" data-do="unsel" aria-label="Close">${ic('x', 14)}</button></header>`;
  if (r.type === 'plot') {
    const extra = x.plc?.pct;
    el.innerHTML = `${head('Plot ' + plotNo(x.id), `<p>${area(x.area)}</p>`)}${plotPicture(l, x)}<div class="tags">${plotTags(x) || '<span class="tag">Standard plot</span>'}</div><p class="worth">${extra ? `<b>${extra}% above base price</b> for its place` : 'Base price'}</p>${nearHtml(nearby(l, centre(x.outer)))}${pick('sale', SALE, saleOf(x), 'Sale status')}`;
  } else if (r.type === 'road') el.innerHTML = `${head(x.kind === 'main' ? 'Main road' : 'Street')}${roadFacts(l, x)}${people(x)}`;
  else if (r.type === 'amenity') el.innerHTML = `${head(esc(facilityName(x)))}${placeFacts(l, x)}`;
  else el.innerHTML = `${head(x.kind === 'leftover' ? 'Spare land' : 'Green area')}<p>${area(x.area)}</p>`;
  const o = spotOf(r.type, x, V.ref.at); spot = o; if (key !== drawnRef) { drawnRef = key; el.classList.remove('open'); line.classList.remove('open'); boxAt = null; void el.offsetWidth; placeBox(); el.classList.add('open'); line.classList.add('open'); } else placeBox();
}
const seen = (p) => (V.flat ? flatSpot(p) : viewer?.screenOf(p[0], p[1], 0.6));
/** left or right of the thing: towards the edge of the screen when there is room, so that the colony stays in view */
const beside = (x, w, W) => { const l = x - w - 90, r = x + 90, left = l >= 16, right = r + w <= W - 16; return x < W / 2 ? (left ? l : right ? r : 16) : right ? r : left ? l : W - w - 16; };
function placeBox() {
  const el = main.querySelector('.plot'), line = main.querySelector('.lead'); if (!el || el.hidden || !spot) return; const p = seen(spot);
  const w = el.offsetWidth, h = el.offsetHeight, W = innerWidth, H = innerHeight, low = H - (small() ? 128 : 92), top = 70;
  if (!boxAt) { const q = p || [W / 2, H / 2]; boxAt = small() ? [(W - w) / 2, q[1] > (top + low) / 2 ? top : Math.max(top, low - h)] : [beside(q[0], w, W), Math.max(top, Math.min(low - h, q[1] - h * 0.55 - 40))]; el.style.transformOrigin = `${q[0] > boxAt[0] + w / 2 ? '100%' : '0'} 50%`; }
  const [x, y] = boxAt; el.style.left = x + 'px'; el.style.top = y + 'px';
  const hide = !p || p[0] < 0 || p[1] < 0 || p[0] > W || p[1] > H || (p[0] > x && p[0] < x + w && p[1] > y && p[1] < y + h); line.classList.toggle('off', hide); if (hide) return;
  const side = small() || (p[0] > x && p[0] < x + w), e = side ? [Math.max(x + 26, Math.min(x + w - 26, p[0])), p[1] < y ? y : y + h] : [p[0] > x ? x + w : x, Math.max(y + 24, Math.min(y + h - 24, p[1]))], b = side ? [e[0], (e[1] + p[1]) / 2] : [(e[0] + p[0]) / 2, e[1]];
  line.querySelector('path').setAttribute('d', `M${p[0]} ${p[1]}L${b[0]} ${b[1]}L${e[0]} ${e[1]}`); line.querySelectorAll('circle').forEach((c) => { c.setAttribute('cx', p[0]); c.setAttribute('cy', p[1]); });
}
DO.unsel = () => { V.ref = null; viewer?.selectPlot(null); viewer?.clearLocate(); if (V.flat) flatMark(null); drawCard(); };
DO.sale = (v) => { setStatus(variant(), V.ref.id, v); viewer.setPlotStatus(saleOf); if (V.flat) paint(); drawCard(); drawLegend(); };
DO.turn = (v) => { const n = S.result.variants.length; selectVariant((S.vi + +v + n) % n); };

/** a few words beside the mouse; the full card opens with a click */
function hover(ref) {
  let el = $('#tip'); if (!el) { el = document.createElement('div'); el.id = 'tip'; $('#stage').append(el); $('#gl').addEventListener('pointerdown', () => (el.hidden = true)); }
  const x = ref?.item; el.hidden = !x || V.step !== 'colony' || !matchMedia('(hover: hover)').matches || (V.ref && V.ref.id === x.id); if (el.hidden) return;
  if (ref.kind === 'plot') { const sale = saleOf(x); el.innerHTML = `<b>Plot ${plotNo(x.id)}</b><span>${!x.shape || x.shape === 'rectangle' ? size(x.w, x.d) + ', ' : ''}${area(x.area)}</span>${faces(x) || x.plc?.pct ? `<span>${[faces(x), x.plc?.pct ? `${x.plc.pct}% extra` : ''].filter(Boolean).join(', ')}</span>` : ''}${sale === 'available' ? '' : `<span><i style="background:${STATUS_COLORS[sale]}"></i>${SALE.find(([k]) => k === sale)?.[1] || ''}</span>`}`; }
  else { const r = resolveRef(variant(), { type: ref.kind, id: x.id })?.item || x; el.innerHTML = ref.kind === 'road' ? `<b>Road</b><span>${len(x.width)} wide</span>` : `<b>${esc(ref.kind === 'amenity' ? facilityName(r) : x.kind === 'leftover' ? 'Spare land' : 'Green area')}</b><span>${area(r.area)}</span>`; }
  const w = el.offsetWidth, h = el.offsetHeight, at = (p, len, most) => (p + 16 + len > most - 8 ? p - len - 12 : p + 16);
  el.style.transform = `translate(${at(ref.clientX, w, innerWidth)}px,${at(ref.clientY, h, innerHeight)}px)`;
}

/* ---------- View ---------- */
DO.view = () => menu($('[data-do=view]'), `<h3>Look from</h3>${pick('cam', [['iso', 'Side'], ['top', 'Above'], ['gate', 'Gate'], ['flat', 'Flat']], V.flat ? 'flat' : V.cam, 'Look from')}<h3>Colour by</h3><div class="tls">${COLOURS.map(([v, t]) => tile('colour', v, t, V.colour === v)).join('')}</div>${V.flat ? '' : `<div class="rows">${mi('names', '', 'Place names', V.names)}${mi('around', '', 'Area around', V.around)}</div>`}`);
DO.cam = (v) => {
  if (v === 'flat') return V.flat || DO.flat();
  if (V.flat) DO.flat();
  if (v === 'gate') { const n = viewer.gates().length || 1; V.gate = V.cam === 'gate' ? (V.gate + 1) % n : Math.max(0, viewer.gates().findIndex((g) => g.primary)); }   // Gate again: the next gate
  V.cam = v; if (V.ref) DO.unsel(); frame(); v === 'gate' ? viewer.gateView(V.gate, 'arrive') : viewer.setView(v);
};
DO.flat = () => {
  V.flat = !V.flat; if (V.ref) DO.unsel(); S.ui.view = V.flat ? 'plan' : 'model'; if (V.flat) return paint();
  hideFlat(); if (shown !== variant()) return show3d(); viewer.resize(); frame(); refresh3d();
};
DO.colour = (v) => { if (v === 'facing' && !knowsNorth()) return DO.place(); V.colour = v; stop(); if (!V.flat) frame(); paint(); drawLegend(); drawCard(); };

/* ---------- the day on the roads ---------- */
let timer = 0;
/** one bar for every step of the timeline: when it is busy is seen before anything is played */
function bars(U) {
  const v = Array.from({ length: STEPS[V.span] }, (_, i) => crowd(U, moment(V.span, i)).n), top = Math.max(...v) || 1, w = 100 / v.length;
  return `<svg viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true">${v.map((x, i) => `<rect x="${i * w}" y="${20 - (19 * x) / top - 1}" width="${w * (v.length > 60 ? 1 : 0.7)}" height="${(19 * x) / top + 1}"/>`).join('')}</svg>`;
}
/** only the button, the slider, the bar and the words change while the time runs: the box itself stays */
function clock() {
  const el = main.querySelector('.legend.time'); if (!el) return; const p = el.querySelector('[data-do=play]'), r = el.querySelector('input'), i = V.at[V.span], c = crowd(usage(variant()), moment(V.span, i)), n = Math.round(c.n / 10) * 10;
  p.innerHTML = ic(timer ? 'pause' : 'play', 18); p.title = timer ? 'Stop' : `Play the ${V.span}`; p.setAttribute('aria-label', p.title); r.value = i; r.setAttribute('aria-valuetext', whenText(i));
  el.querySelectorAll('rect').forEach((x, k) => x.classList.toggle('on', k === i)); el.querySelector('.now b').textContent = whenText(i);
  el.querySelector('.now small').textContent = V.span === 'year' ? `${pctOf(i)} of the busiest month` : n ? `About ${n.toLocaleString('en-IN')} people${c.to ? `, busiest: ${c.to}` : ''}` : 'Almost nobody on the roads';
}
const pctOf = (i) => { const U = usage(variant()), d = U.months.map((m) => m.mean / m.days); return `${Math.round((100 * d[i]) / Math.max(...d))}%`; };
function heatNow() { const f = roadHeat(variant()); if (V.flat) flatHeat(f); else viewer.setRoadHeat(f); clock(); }
function stop() { clearInterval(timer); timer = 0; clock(); }
DO.play = () => {
  if (timer) return stop();
  timer = setInterval(() => { if (V.step !== 'colony' || V.colour !== 'busy') return stop(); V.at[V.span] = (V.at[V.span] + 1) % STEPS[V.span]; heatNow(); drawCard(); }, PACE[V.span]); clock();
};
DO.span = (v) => { stop(); V.span = v; drawLegend(); heatNow(); drawCard(); };
main.addEventListener('input', (e) => { if (!e.target.closest('.legend.time')) return; V.at[V.span] = +e.target.value; stop(); heatNow(); drawCard(); });
/** a road's numbers, shown while the roads are coloured by use */
function people(r) {
  const u = V.colour === 'busy' && usage(variant()).roads.find((x) => x.id === r.id); if (!u) return '';
  const m = moment(V.span, V.at[V.span]), day = m.dt || 'weekday', f = u.flowHour[day], h = f.indexOf(Math.max(...f)), n = (v) => (Math.round(v / 10) * 10).toLocaleString('en-IN');
  return `${m.month === undefined ? `<p>${whenText(V.at[V.span])}: about ${Math.round(atHour(f, m.h))} people an hour</p>` : ''}<p>About ${n(u[day])} people on a ${day === 'weekend' ? 'weekend day' : 'weekday'}</p><p>Busiest ${oClock(h)} to ${oClock((h + 1) % 24)}</p><p class="small">An estimate, not a count</p>`;
}
DO.around = () => { V.around = !V.around; viewer.setSurroundings(V.around); shown = null; show3d(); };   // the blocks around are only built when asked for
DO.names = () => { V.names = !V.names; viewer.setLabels(V.names); };

/* ---------- about, rules, share ---------- */
DO.about = () => { const l = variant(); sheet(esc(l.name), planFacts(l), 'roomy'); };
/** one colour of the plan picture on its own */
DO.lit = (v, b) => { const t = b.closest('.told'), on = t.dataset.lit === v ? '' : v; t.dataset.lit = on; t.querySelectorAll('.shares button').forEach((x) => x.setAttribute('aria-pressed', x.dataset.v === on)); };
keepOpen('lit', 'about', 'rules', 'subject');
const rulesOf = (l, id) => l.compliance.checks.filter((k) => k.status !== 'na' && subjectOf(k) === id), isTip = (k) => k.status === 'fail' || k.status === 'warn';
DO.rules = () => {
  const l = variant(), c = l.compliance, prof = S.brief.profile || 'SAFE', n = c.checks.filter((k) => k.status !== 'na').length;
  sheet('Rules check', `<div class="verdict ${c.failed ? 'no' : ''}">${ic(c.failed ? 'alert' : 'check', 30)}<div><h1>${c.failed ? `${c.failed} ${c.failed === 1 ? 'rule is' : 'rules are'} broken` : 'No rule is broken'}</h1><p class="dim">${n} points looked at</p></div></div>
    <label class="which">Rules of<select data-on="ruleState">${opts(Object.entries(STATES).filter(([k]) => PROFILES[k]).map(([k, t]) => [k, k === 'SAFE' ? 'Strictest state' : t]), prof)}</select></label>
    <div class="subs">${SUBJECTS.map(([id, t, i]) => { const r = rulesOf(l, id), tips = r.filter(isTip), bad = tips.filter((k) => k.status === 'fail').length; return r.length ? `<button class="${bad ? 'bad' : tips.length ? 'tip' : 'fine'}" data-do="subject" data-v="${id}">${ic(i, 20)}<span><b>${t}</b><small>${r.length} ${r.length === 1 ? 'point' : 'points'}</small></span>${id === 'expert' ? '' : `<i>${bad ? `${bad} broken` : !tips.length ? 'Good' : tips.length === 1 ? '1 tip' : `${tips.length} tips`}</i>`}${ic('right', 15)}</button>` : ''; }).join('')}</div>
    <button class="plain limits" data-do="expert" data-v="rules">${ic('sliders', 16)}Change roads and limits</button>`, '', 'about');
};
ON.ruleState = (v) => { app.norms(v); DO.rules(); };
/** all points of one subject: first what can be better, then what is fine, then what is only good to know */
DO.subject = (id) => {
  const l = variant(), s = SUBJECTS.find((x) => x[0] === id), prof = PROFILES[S.brief.profile || 'SAFE'], r = rulesOf(l, id), tips = r.filter(isTip).sort((a, b) => (a.status > b.status) - (a.status < b.status));
  const row = (k, i) => { const [name, note, value] = kept(k); return `<li class="${i}">${ic(i === 'ok' ? 'check' : 'info', 16)}<span>${esc(name)}${note ? `<small>${esc(note)}</small>` : ''}</span>${value ? `<b>${esc(value)}</b>` : ''}</li>`; }, list = (t, ks, i) => (ks.length ? `${t ? `<h3>${t}</h3>` : ''}<ul class="points">${ks.map((k) => row(k, i)).join('')}</ul>` : '');
  sheet(s[1], `${tips.length ? `<h3>Can be better</h3><div class="tips">${tips.map((k) => { const [what, how] = plainly(k); return `<div class="${k.status === 'fail' ? 'bad' : ''}"><span><b>${esc(what)}</b><i>${esc(how)}</i></span>${locateTargets(l, k, prof) ? `<button class="plain" data-do="where" data-v="${esc(k.id)}">Show</button>` : ''}</div>`; }).join('')}</div>` : ''}${list('Good', r.filter((k) => k.status === 'pass'), 'ok')}${list('Good to know', r.filter((k) => k.status === 'info'), 'know')}${list('', r.filter((k) => k.status === 'unknown'), 'know')}`, '', 'rules');
};
DO.where = async (id) => { const was = subjectOf(variant().compliance.checks.find((k) => k.id === id)); if (V.flat) { DO.flat(); await show3d(); } const l = variant(), t = locateTargets(l, l.compliance.checks.find((k) => k.id === id), PROFILES[S.brief.profile || 'SAFE']); if (t) viewer.locateItems([...t.refs, ...t.pts.map((p) => ({ xy: p.xy, r: p.r }))], { near: small() ? 260 : 170 }); toast('Marked on the plan', 'info', 9000, ['Back to the check', () => DO.subject(was)]); };

const give = (v, t, s) => `<button class="line" data-do="give" data-v="${v}"><span><b>${t}</b><small>${s}</small></span>${ic('download', 16)}</button>`;
DO.share = () => sheet('Share', give('png', 'Picture', 'A finished poster, for WhatsApp') + give('sheet', 'Brochure', 'PDF with large pictures, for the buyer') + give('a3', 'One page, A3', 'PDF, the whole plan with sizes and roads') + give('drawings', 'Drawings, A3', 'PDF for architect and engineer, by sections') + give('csv', 'Plot details', 'Excel: size, area, facing, price, status') + give('dxf', 'AutoCAD file', 'DXF, to work further on the plan'));
const MAKING = { png: 'Making the picture ...', sheet: 'Making the brochure ...', a3: 'Making the sheet ...', drawings: 'Making the drawings ...' };
DO.give = async (v) => {
  shut(); const done = MAKING[v] && toast(MAKING[v], 'info', 60000); await new Promise((r) => setTimeout(r, 60));   // the message is on screen before the work begins
  try { await exportAs(v); toast('Saved to your downloads', 'ok', 2400); } catch (e) { console.error(e); toast('This file could not be made. Please try again.', 'error', 7000); } finally { done?.(); }
};
