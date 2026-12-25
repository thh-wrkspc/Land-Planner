// The way to a colony, one question on one page: colonies, land, plot sizes, facilities, plans.
import { looksLike } from '../engine/siting.js';
import { ic, esc } from './dom.js';
import { S, emit, persist, setSite, autoLabel, AMENITY_DEFAULTS } from './state.js';
import { FT, parseCoords, ensureCCW, dedupeRing, ringArea } from './util.js';
import { readCAD, buildCandidates, refreshRough, CAD_UNITS } from './adapters.js';
import { fitAndApplyNorth } from './autonorth.js';
import { parseMapsLink } from '../io/osmnorth.js';
import { PROFILES } from '../engine/index.js';
import { $, DO, ON, V, page, opts, pick, main, sheet, shut, ask, keepOpen } from './shell.js';
import { area, acres, size, unit, pct, theme, STATES, ICON, facilityName, isService, nameOf } from './words.js';
import { pictures, pictureOf } from './pictures.js';
import { toast } from './toast.js';
import { sideChains } from '../render3d/outside.js';
import { capacity, sizesFor } from './capacity.js';

/** set by main.js: moving between pages, a fresh project, norms and north for the layouts that exist */
export const app = {};
export const hasSite = () => S.brief.site.outer?.length >= 3;

/* the north of every land planned in this browser: the same drawing added again does not lose it */
const NORTHS = 'colony.norths', norths = () => { try { return JSON.parse(localStorage.getItem(NORTHS)) || []; } catch { return []; } };
const markOf = (o) => { const c = o.map((p) => p[0]), d = o.map((p) => p[1]); return [ringArea(o), Math.max(...c) - Math.min(...c), Math.max(...d) - Math.min(...d)].map(Math.abs); };
const alike = (a, b) => a.every((v, i) => Math.abs(v / b[i] - 1) < 0.004);
export function rememberNorth() {
  const b = S.brief; if (!b.northConfirmed || !hasSite()) return; const m = markOf(b.site.outer);
  try { localStorage.setItem(NORTHS, JSON.stringify([{ m, deg: b.northDeg || 0 }, ...norths().filter((x) => !alike(m, x.m))].slice(0, 40))); } catch { /* storage full */ }
}
const knownNorth = (o) => norths().find((x) => alike(markOf(o), x.m))?.deg ?? null;

/* ---------- 1 the land ---------- */
export const drawNew = () => page('Add your land', 'Use the DWG or DXF drawing from your surveyor.',
  `<label class="drop">${ic('upload', 28)}<b>Choose the drawing</b><span>or drop it here</span><input type="file" accept=".dxf,.dwg" data-on="drawing"></label><button class="link" data-do="step" data-v="corners">No drawing? Type the corners</button>`);

async function readDrawing(file) {
  if (!file) return;
  page('Reading the drawing', esc(file.name), '<div class="run wait"><i></i></div>');
  try {
    const src = await readCAD(file), d = { ...src, file, idx: 0 }, c = buildCandidates(d);
    if (!c.length) throw new Error('No closed boundary was found in this drawing.');
    await app.fresh(); S.dxf = d; d.cands = c; S.rough = d.rough || [];
    useShape(); app.go('land');
  } catch (e) { console.error(e); toast(e.message || 'This file could not be read.', 'error', 8000); if (V.step === 'new') drawNew(); }
}
ON.drawing = (_, el) => readDrawing(el.files[0]);
document.addEventListener('dragover', (e) => { if (V.step === 'new') { e.preventDefault(); $('.drop')?.classList.add('over'); } });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('.drop')?.classList.remove('over'); });
document.addEventListener('drop', (e) => { if (V.step === 'new') { e.preventDefault(); readDrawing(e.dataTransfer?.files?.[0]); } });

/** the chosen shape of the drawing becomes the land */
function useShape() {
  const d = S.dxf, c = d.cands[d.idx], same = d.onScreen && d.onScreen === S.siteMeta ? S.siteMeta.storeId : undefined;   // another unit or shape of this file is not another project
  S.result = null; S.vi = 0;
  setSite(c.ring, { source: 'dxf', name: String(d.name).replace(/\.(dxf|dwg)$/i, ''), ...(same && { storeId: same }) }, { roadSideEdges: c.roadSideEdges || [], context: c.context || null, holes: c.holes });
  d.onScreen = S.siteMeta;
  const was = knownNorth(S.brief.site.outer); if (was !== null && !S.brief.northConfirmed) app.north((360 - was) % 360);   // the same land was planned here before
}
function reread() {
  const d = S.dxf, c = buildCandidates(d); if (!c.length) return toast('No closed boundary with this unit.', 'error');
  d.cands = c; d.idx = 0; if (d.kind === 'dxf') S.rough = refreshRough(d); useShape(); drawLand();
}
ON.unitOfDrawing = (v) => { S.dxf.unit = v; reread(); };
DO.shape = () => { const d = S.dxf; d.idx = (d.idx + 1) % d.cands.length; useShape(); drawLand(); };

let typed = '', typedIn = 'ft';
const corners = () => dedupeRing(parseCoords(typed, typedIn === 'ft' ? FT : 1));
const cornerNote = () => { const p = corners(); return p.length >= 3 ? `${p.length} corners, ${acres(ringArea(p))}` : 'At least 3 corners'; };
export function drawCorners() {
  page('Type the corners', 'One corner on each line: left-right, up-down.', `<textarea id="corners" rows="8" spellcheck="false" aria-label="Corners" placeholder="0, 0&#10;400, 0&#10;400, 260&#10;0, 260">${esc(typed)}</textarea><div class="facts"><label>Measured in<select data-on="cornerUnit">${opts([['ft', 'Feet'], ['m', 'Metres']], typedIn)}</select></label><span id="cnote" class="dim">${cornerNote()}</span></div>`,
    `<button class="go" data-do="useCorners" ${corners().length >= 3 ? '' : 'disabled'}>Use this land</button>`);
  $('#corners').addEventListener('input', (e) => { typed = e.target.value; $('#cnote').textContent = cornerNote(); $('.foot .go').disabled = corners().length < 3; });
}
ON.cornerUnit = (v) => { typedIn = v; drawCorners(); };
DO.useCorners = async () => { const p = ensureCCW(corners()); await app.fresh(); setSite(p, { source: 'coords', name: 'New colony' }); app.go('land'); };

const at = (p) => `${p[0].toFixed(2)},${(-p[1]).toFixed(2)}`, boxOf = (o) => { const xs = o.map((p) => p[0]), ys = o.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys); return { x0, y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 }; };
/** the main road as it lies in front of the land: tar with a kerb and a white centre line. `t` = a unit of the drawing, so it looks the same on a small and a large land */
function roadSvg(t) {
  const o = S.brief.site.outer, n = o.length, on = new Set(S.brief.roadSideEdges || []), len = o.map((p, i) => Math.hypot(o[(i + 1) % n][0] - p[0], o[(i + 1) % n][1] - p[1])), round = len.reduce((a, b) => a + b, 0);
  for (const i of [...on]) { const gap = []; let k = (i + 1) % n, l = 0; while (!on.has(k) && l < round * 0.05) { gap.push(k); l += len[k]; k = (k + 1) % n; } if (l < round * 0.05) gap.forEach((g) => on.add(g)); }     // a road does not stop for a few metres of boundary
  /* small steps of the boundary do not bend the road: only points that lie clearly off the straight line stay */
  const plain = (q, e) => { let f = 0, far = 0; const [a, b] = [q[0], q[q.length - 1]], l = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let i = 1; i < q.length - 1; i++) { const d = l < 1e-6 ? Math.hypot(q[i][0] - a[0], q[i][1] - a[1]) : Math.abs((b[0] - a[0]) * (q[i][1] - a[1]) - (b[1] - a[1]) * (q[i][0] - a[0])) / l; if (d > far) { far = d; f = i; } } return far > e ? [...plain(q.slice(0, f + 1), e).slice(0, -1), ...plain(q.slice(f), e)] : [a, b]; };
  const w = 5 * t, runs = sideChains({ outer: o, roadSideEdges: [...on] }, w, 5 * t).map((c) => `M${plain(c.path, 0.9 * t).map(at).join('L')}${c.closed ? 'Z' : ''}`).join('');
  return runs && `<g class="way" style="--w:${w.toFixed(2)}"><path class="kerb" d="${runs}"/><path class="tar" d="${runs}"/><path class="mid" d="${runs}" stroke-dasharray="${(2.4 * t).toFixed(1)} ${(1.8 * t).toFixed(1)}"/></g>`;
}
/** the land as a drawing. `act` = what a tap on a boundary line does; `inner` = more drawing, laid over the land */
export function landSvg(act = '', inner = '', extra = '') {
  const o = S.brief.site.outer, { x0, y0, w, h } = boxOf(o), big = Math.max(w, h), road = (S.brief.roadSideEdges || []).length, m = big * (road ? 0.085 : 0.05), n = o.length;
  const edge = (i) => `M${at(o[i])}L${at(o[(i + 1) % n])}`;
  return `<svg class="land" viewBox="${x0 - m} ${-y0 - h - m} ${w + m * 2} ${h + m * 2}" role="img" aria-label="Your land">${road ? roadSvg(big / 100) : ''}<path class="in" d="M${o.map(at).join('L')}Z ${(S.brief.site.holes || []).map((r) => `M${r.map(at).join('L')}Z`).join('')}" fill-rule="evenodd"/>${inner}${act ? o.map((_, i) => `<path class="hit" d="${edge(i)}" data-do="${act}" data-v="${i}"/>`).join('') : ''}${extra}</svg>`;
}
/** a boundary line together with the neighbours that run on without a real corner: what a person calls one side */
function sideOf(v) {
  const o = S.brief.site.outer, n = o.length, dir = (i) => Math.atan2(o[(i + 1) % n][1] - o[i][1], o[(i + 1) % n][0] - o[i][0]), turn = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  let from = v, to = v; const all = new Set([v]);
  for (const s of [1, -1]) for (let i = v, k = 0; k < n; k++) { const j = (i + s + n) % n; if (all.has(j) || turn(dir(i), dir(j)) > 0.42) break; all.add(j); i = j; s > 0 ? (to = j) : (from = j); }
  const a = o[from], b = o[(to + 1) % n]; return { all, a, b, long: Math.hypot(b[0] - a[0], b[1] - a[1]) };
}
/** a tapped boundary line takes the whole side with it */
DO.road = (v) => {
  const side = sideOf(+v).all, set = new Set(S.brief.roadSideEdges || []), off = set.has(+v); side.forEach((i) => (off ? set.delete(i) : set.add(i)));
  S.brief.roadSideEdges = [...set].sort((a, b) => a - b); persist(); emit('brief'); drawLand();
};

/* ---------- the size read from the drawing is wrong: the whole land, or one side, gets its true measure ---------- */
const AREA_IN = { acre: ['acre', 4046.8564224], sqft: ['sq ft', 0.09290304], sqm: ['sq m', 1], ha: ['hectare', 1e4] };
const LONG_IN = { ft: ['feet', FT], m: ['metres', 1] };
let resize = null;                         // { by: 'area' | 'side', unit, len, side, typed }
const tidy = (v) => (v >= 1000 ? Math.round(v) : +v.toFixed(2));
/** every side of the land once, in order around it */
const sidesOf = () => { const n = S.brief.site.outer.length, seen = new Set(), out = []; for (let i = 0; i < n; i++) { if (seen.has(i)) continue; const s = sideOf(i); s.all.forEach((k) => seen.add(k)); out.push(s); } return out; };
const lineOf = (s) => { const o = S.brief.site.outer; return [...s.all].map((i) => `M${at(o[i])}L${at(o[(i + 1) % o.length])}`).join(''); };
/** the land with one side marked. A short side is shown from near, so that it and its neighbours are easy to see and to tap */
function sideSvg(s) {
  const o = S.brief.site.outer, { x0, y0, w, h } = boxOf(o), big = Math.max(w, h), pts = [...s.all].flatMap((i) => [o[i], o[(i + 1) % o.length]]), q = boxOf(pts), span = Math.max(q.w, q.h), near = span < big * 0.16, r = Math.max(span * 2.6, big * 0.09), cx = q.x0 + q.w / 2, cy = q.y0 + q.h / 2;
  const [vx, vy, vw, vh] = near ? [cx - r * 1.5, -cy - r, r * 3, r * 2] : [x0 - big * 0.07, -y0 - h - big * 0.07, w + big * 0.14, h + big * 0.14];
  return `<svg class="land" data-do="nearSide" viewBox="${vx} ${vy} ${vw} ${vh}" role="img" aria-label="Your land, one side marked"><path class="in" d="M${o.map(at).join('L')}Z" fill-rule="evenodd"/><path class="may"/><path class="one" d="${lineOf(s)}"/></svg>${near ? '<span class="zoomed">Shown larger</span>' : ''}`;
}
/** the side nearest to the pointer: nobody has to hit the line itself */
function sideAt(svg, e) {
  const m = svg.getScreenCTM(), p = m && new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()), o = S.brief.site.outer; if (!p) return null; const q = [p.x, -p.y];
  return sidesOf().map((s, i) => ({ s, i, d: Math.min(...[...s.all].map((k) => { const a = o[k], b = o[(k + 1) % o.length], x = b[0] - a[0], y = b[1] - a[1], t = Math.max(0, Math.min(1, ((q[0] - a[0]) * x + (q[1] - a[1]) * y) / (x * x + y * y || 1))); return Math.hypot(q[0] - a[0] - t * x, q[1] - a[1] - t * y); })) })).sort((a, b) => a.d - b.d)[0];
}
document.addEventListener('pointermove', (e) => { const g = e.pointerType === 'mouse' && e.target.closest?.('.sized svg'); if (g) g.querySelector('.may').setAttribute('d', lineOf(sideAt(g, e).s)); });
function sizeSheet() {
  const r = resize, A = Math.abs(ringArea(S.brief.site.outer)), all = r.by === 'side' ? sidesOf() : [], s = all[r.side], v = r.typed ?? tidy(s ? s.long / LONG_IN[r.len][1] : A / AREA_IN[r.unit][1]);
  const units = r.by === 'side' ? ['sizeLen', LONG_IN, r.len] : ['sizeUnit', AREA_IN, r.unit];
  sheet('Correct the land size', `${pick('sizeBy', [['area', 'Whole land'], ['side', 'One side']], r.by, 'What do you know')}
    ${s ? `<div class="sized">${sideSvg(s)}</div><div class="turn"><button class="round" type="button" data-do="turnSide" data-v="-1" aria-label="Side before">${ic('left', 17)}</button><span>Side ${r.side + 1} of ${all.length}</span><button class="round" type="button" data-do="turnSide" data-v="1" aria-label="Next side">${ic('right', 17)}</button></div>` : ''}
    <form data-on="landSize"><div class="pair"><input name="v" type="number" step="any" min="0" value="${v}" aria-label="${s ? 'Length of this side' : 'Size of the land'}" required><select data-on="${units[0]}" aria-label="Unit">${opts(Object.entries(units[1]).map(([k, [t]]) => [k, t]), units[2])}</select></div>
      <p class="dim small">The shape stays the same. Everything is made larger or smaller together.</p><button class="go wide">Save</button></form>`);
  const i = $('.sheet input'); if (i && matchMedia('(hover:hover)').matches) { i.focus(); i.select(); }
}
/** a number the person has typed stays when only its unit is changed */
const unitTo = (k) => (v) => { const i = $('.sheet input'); resize.typed = i && i.value !== i.defaultValue ? i.value : resize.typed; resize[k] = v; sizeSheet(); };
const toSide = (i) => { const n = sidesOf().length; resize.side = (i + n) % n; resize.typed = null; sizeSheet(); };
DO.resize = () => { const all = sidesOf(), m = unit() === 'sqm'; resize = { by: 'area', unit: m ? 'sqm' : 'acre', len: m ? 'm' : 'ft', side: all.reduce((b, s, i) => (s.long > all[b].long ? i : b), 0), typed: null }; sizeSheet(); };
DO.sizeBy = (v) => { resize.by = v; resize.typed = null; sizeSheet(); };
DO.nearSide = (_, svg, e) => { const f = sideAt(svg, e); if (f) toSide(f.i); };
DO.turnSide = (v) => toSide(resize.side + +v);
ON.sizeUnit = unitTo('unit'); ON.sizeLen = unitTo('len');
keepOpen('resize', 'sizeBy', 'nearSide', 'turnSide');
ON.landSize = async (f) => {
  const v = +f.elements.v.value, r = resize, A = Math.abs(ringArea(S.brief.site.outer)); if (!(v > 0)) return;
  const k = r.by === 'area' ? Math.sqrt((v * AREA_IN[r.unit][1]) / A) : (v * LONG_IN[r.len][1]) / sidesOf()[r.side].long;
  if (Math.abs(k - 1) < 1e-4) return shut();
  if (A * k * k < 400 || A * k * k > 4e7) return toast('This size does not look like a colony. Please check the number and the unit.', 'error', 7000);
  if (S.result && !(await ask('Change the land size?', 'The present plans were made for the old size. They stay in Earlier versions, and new plans can be made for the new size.', 'Change it'))) return;
  scaleLand(k); shut(); toast(`The land is now ${acres(ringArea(S.brief.site.outer))}.`, 'ok', 6000, ['Undo', () => { scaleLand(1 / k); drawLand(); }]); drawLand();
};
function scaleLand(k) {
  const b = S.brief, { x0, y0 } = boxOf(b.site.outer), to = (p) => [+(x0 + (p[0] - x0) * k).toFixed(3), +(y0 + (p[1] - y0) * k).toFixed(3), ...p.slice(2)];
  b.site = { ...b.site, outer: b.site.outer.map(to), holes: (b.site.holes || []).map((r) => r.map(to)) };
  if (b.context?.roads) b.context = { ...b.context, roads: b.context.roads.map((r) => ({ ...r, path: r.path?.map(to), ...(r.width ? { width: r.width * k } : {}) })) };
  if (b.entry?.xy) b.entry = { ...b.entry, xy: to(b.entry.xy) };
  S.siteMeta.scaled = +((S.siteMeta.scaled || 1) * k).toFixed(6); S.result = null; S.vi = 0; rememberNorth(); persist(); emit('brief'); emit('site');
}
const arrow = () => (360 - Math.round(S.brief.northDeg || 0)) % 360;          // where north points on the drawing, clockwise from the top
let finding = '';
export function drawLand() {
  const b = S.brief, d = S.dxf && S.dxf.onScreen === S.siteMeta ? S.dxf : null, a = arrow(), sides = [[0, 'Top'], [90, 'Right'], [180, 'Bottom'], [270, 'Left']];
  const north = [...(b.northConfirmed ? [] : [['', 'Not sure']]), ...sides, ...(b.northConfirmed && a % 90 ? [[a, 'From the location']] : [])];
  page(acres(ringArea(b.site.outer)), d?.house ? 'This drawing looks like a house plan. Is this really the land?' : (b.roadSideEdges || []).length ? 'Is this your land?' : 'Is this your land? Tap the side where the main road is.', `${landSvg('road')}<div class="facts">
    <label>Colony name<input data-on="colonyName" value="${esc(nameOf(S.siteMeta.name))}" maxlength="120"></label>
    <label>Land size<button class="field" data-do="resize" aria-label="Change the land size">${acres(ringArea(b.site.outer))}${ic('pencil', 16)}</button></label>
    ${d && !d.declared ? `<label>Drawn in<select data-on="unitOfDrawing">${opts(CAD_UNITS.filter(([v]) => d.kind === 'dxf' || v !== 'auto').map(([v, t]) => [v, v === 'auto' ? 'As the file says' : t]), d.unit)}</select></label>` : ''}
    <label>State<select data-on="state">${opts(Object.entries(STATES).filter(([k]) => PROFILES[k]), b.profile || 'SAFE')}</select></label>
    <label>Gates<select data-on="gates">${opts([[0, 'Best number'], ...[...Array(10)].map((_, i) => [i + 1, i + 1])], b.entryCount | 0)}</select></label>
    <label title="North is found from the roads around it on OpenStreetMap">Location<input data-on="location" value="${esc(b.mapLink || '')}" placeholder="Google Maps link"></label>
    <label>North is at the<select data-on="north">${opts(north, b.northConfirmed ? a : '')}</select></label></div>${finding ? `<p class="dim">${esc(finding)}</p>` : ''}<div class="links">${d?.cands.length > 1 ? '<button class="link" data-do="shape">Not this land? Show the next one</button>' : ''}<button class="link" data-do="step" data-v="new">Use another drawing</button></div>`,
  '<button class="go" data-do="landOk">Yes, this is it</button>');
}
/** north decides the main gate, the Vastu places and every plot's facing: it is asked once, never taken for granted */
const northAsk = (act = 'northIs') => { const b = (v, t) => `<button data-do="${act}" data-v="${v}" class="${S.brief.northConfirmed && arrow() === v ? 'on' : ''}">${t}</button>`; return `<div class="nask">${b(0, 'Top')}${b(270, 'Left')}${landSvg()}${b(90, 'Right')}${b(180, 'Bottom')}</div>`; };
DO.landOk = () => {
  if (S.brief.northConfirmed) return app.go('plots');
  sheet('Where is north?', `${northAsk()}<p class="dim small">It decides the main gate, the Vastu places and the facing of every plot.</p><button class="link" data-do="step" data-v="plots">I do not know yet</button>`);
};
DO.northIs = (v) => { app.north(+v); app.go('plots'); };
ON.colonyName = (v) => { if (v.trim()) { S.siteMeta.name = v.trim(); persist(); } else drawLand(); };
ON.state = (v) => app.norms(v);
ON.gates = (v) => { S.brief.entryCount = +v; persist(); emit('brief'); };
ON.north = (v) => { if (v !== '') { app.north(+v); drawLand(); } };
/** north from the place: its roads on OpenStreetMap are matched to the roads of the drawing. Gives back what to tell the person. */
export async function findNorth(v) {
  try {
    const r = await fitAndApplyNorth(v);
    if (r.applied) app.north(arrow());
    return r.applied ? 'North found from the location.' : 'North is not clear from this place. Please choose it.';
  } catch (e) { console.warn(e); S.brief.mapLink = v.trim(); persist(); return /OpenStreetMap|fetch/i.test(e.message) ? 'OpenStreetMap could not be reached. Please choose north.' : 'North could not be read from this link. Please choose it.'; }
}
ON.location = async (v) => {
  if (!v.trim()) { S.brief.mapLink = ''; persist(); return; }
  finding = 'Finding north from OpenStreetMap ...'; drawLand();
  finding = await findNorth(v); if (V.step === 'land') drawLand(); finding = '';
};
/** the same two answers for a colony that is already made */
export function placeSheet(note = '') {
  const b = S.brief, a = arrow(), pin = parseMapsLink(b.mapLink);
  sheet('Location and north', `<form class="place" data-on="place"><label>Google Maps link<input name="l" value="${esc(b.mapLink || '')}" placeholder="Paste the link of the land" required></label><button class="go">Find north</button></form><p class="dim small" role="status">${esc(note || 'The roads around this place are read from OpenStreetMap to find north.')}</p>
    <h3>North of the drawing is at the${b.northConfirmed && a % 90 ? `: ${a} degrees, from the location` : ''}</h3>${northAsk('northHere')}${pin ? `<a class="line" target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/?mlat=${pin.lat}&mlon=${pin.lng}#map=17/${pin.lat}/${pin.lng}">Open this place on OpenStreetMap${ic('right', 15)}</a>` : ''}`, 'place');
}
ON.place = async (f) => { const v = f.elements.l.value; if (!v.trim()) return; f.querySelector('.go').disabled = true; $('.sheet [role=status]').textContent = 'Finding north from OpenStreetMap ...'; const note = await findNorth(v); if ($('.sheet [name=l]')) placeSheet(note); };
DO.northHere = (v) => { app.north(+v); placeSheet(); };

/* ---------- 2 plot sizes ---------- */
const COMMON = [[30, 50], [30, 40], [30, 60], [40, 60], [20, 50], [20, 40], [20, 60], [25, 50]].map(([w, d]) => [w * FT, d * FT]);
const keyOf = (w, d) => [w, d].map((v) => Math.round((v / FT) * 10) / 10).join('x');
const MOST = 8; let own = [], ownOf = null, adding = null, drawn = [];
/** every chosen size gets the same weight as the others have on average; the planner scales the total itself */
function setTypes(types) {
  const known = types.filter((t) => t.share > 0), mean = known.length ? known.reduce((s, t) => s + t.share, 0) / known.length : 1, sum = types.reduce((s, t) => s + (t.share || mean), 0) || 1;
  S.brief.plotTypes = types.map((t, i) => ({ ...t, id: String.fromCharCode(65 + i), share: Math.round(((t.share || mean) / sum) * 1000) / 10 }));
  persist(); emit('brief');
}
export function drawPlots() {
  const types = S.brief.plotTypes;
  if (ownOf !== S.siteMeta) { ownOf = S.siteMeta; own = []; const b = {}; for (const r of S.rough || []) if (/^Plot sizes/.test(r.label)) { try { r.apply?.(b); } catch { /* a hint only */ } } drawn = (b.__plotTypes || []).slice(0, MOST); for (const t of drawn) own.push([t.w, t.d]); }
  for (const t of types) if (!own.some((x) => keyOf(...x) === keyOf(t.w, t.d))) own.push([t.w, t.d]);
  const mine = [...new Map(own.map((x) => [keyOf(...x), x])).entries()], more = COMMON.filter((x) => !mine.some(([k]) => k === keyOf(...x))).slice(0, Math.max(0, 11 - mine.length)).map((x) => [keyOf(...x), x]);
  const all = [...mine, ...more].sort((a, b) => a[1][0] * a[1][1] - b[1][0] * b[1][1]), on = new Set(types.map((t) => keyOf(t.w, t.d))), k = 54 / Math.max(60 * FT, ...all.map(([, x]) => Math.max(...x)));
  const u = unit() === 'sqm' ? 'm' : 'ft', lim = unit() === 'sqm' ? [3, 100] : [10, 330];
  const fromDrawing = drawn.length === types.length && drawn.every((t) => on.has(keyOf(t.w, t.d))), fit = capacity(types, ringArea(S.brief.site.outer)), want = S.brief.targetPlots;
  page('Which plot sizes?', types.length ? '' : 'Tap the ones you want.', `${types.length ? `<div class="many"><label>How many plots?<span class="step"><button data-do="fewer" aria-label="Fewer">${ic('minus', 16)}</button><input type="number" min="1" step="1" inputmode="numeric" data-on="many" value="${want || ''}" placeholder="Most that fit"><button data-do="more" aria-label="More">${ic('plus', 16)}</button></span></label>${manyNote(types, want, fit)}</div>` : ''}${drawn.length ? `<div class="links"><button class="take${fromDrawing ? ' on' : ''}" data-do="drawnSizes" aria-pressed="${fromDrawing}">${ic(fromDrawing ? 'check' : 'plan', 18)}${drawn.length > 1 ? `Use the ${drawn.length} sizes in your drawing` : 'Use the size in your drawing'}</button></div>` : ''}<div class="tiles">${all.map(([key, [w, d]]) => `<button class="${on.has(key) ? 'on' : ''}" aria-pressed="${on.has(key)}" data-do="size" data-v="${w}x${d}"><span class="shape"><i style="width:${w * k}px;height:${d * k}px"></i></span><b>${size(w, d)}</b><span>${area(w * d)}</span></button>`).join('')}
   ${adding ? `<form class="other" data-on="otherSize"><label>Front, ${u}<input name="w" type="number" step="any" min="${lim[0]}" max="${lim[1]}" required></label><label>Depth, ${u}<input name="d" type="number" step="any" min="${lim[0]}" max="${lim[1]}" required></label><button class="link">Add</button></form>` : `<button data-do="otherSize"><span class="shape">${ic('plus', 20)}</span><b>Other size</b><span>Type your own</span></button>`}</div>`, `<button class="go" data-do="step" data-v="facilities" ${types.length ? '' : 'disabled'}>Next</button>`);
  if (adding) $('.other input').focus();
}
/** what the land says to the number asked for: always an offer, never a refusal */
function manyNote(types, want, fit) {
  const room = `There is room for about <b>${fit}</b> plots of ${types.length > 1 ? 'these sizes' : 'this size'}.`;
  if (!want) return `<p class="say">${room}</p>`;
  if (want <= fit * 1.04) return `<p class="say good">${ic('check', 16)}<span>${want < fit * 0.8 ? `${want} plots fit well. The land left over makes larger plots and gardens.` : `${want} plots fit well on this land.`}</span></p>`;
  const less = sizesFor(want, ringArea(S.brief.site.outer), COMMON);
  return `<div class="say more"><p><b>Your land gives about ${fit} plots of ${types.length > 1 ? 'these sizes' : 'this size'}.</b> ${less ? `For ${want}, plots of ${size(...less)} would do it.` : `${want} would leave no room for roads and gardens.`}</p><div><button class="take on" data-do="useMany" data-v="${fit}">Plan ${fit} plots</button>${less ? `<button class="take" data-do="useSize" data-v="${less.join('x')}">Use ${size(...less)}</button>` : ''}</div></div>`;
}
const setMany = (n) => { S.brief.targetPlots = n > 0 ? Math.min(20000, Math.round(n)) : null; persist(); emit('brief'); drawPlots(); };
const nudge = (by) => { const f = capacity(S.brief.plotTypes, ringArea(S.brief.site.outer)), n = S.brief.targetPlots || f; setMany(Math.max(1, Math.round((n + by * (n > 60 ? 10 : 1)) / (n > 60 ? 10 : 1)) * (n > 60 ? 10 : 1))); };
ON.many = (v) => setMany(+v || 0);
DO.fewer = () => nudge(-1); DO.more = () => nudge(1);
DO.useMany = (v) => setMany(+v);
DO.useSize = (v) => { const [w, d] = v.split('x').map(Number); if (!own.some((x) => keyOf(...x) === keyOf(w, d))) own.push([w, d]); setTypes([{ w, d, share: 100, label: autoLabel(w, d), auto: true }]); drawPlots(); };
DO.drawnSizes = () => { setTypes(drawn.map((t) => ({ w: t.w, d: t.d, share: t.share || 0, label: autoLabel(t.w, t.d), auto: true }))); drawPlots(); };
function addSize(w, d) {
  if (S.brief.plotTypes.length >= MOST) return toast(`Up to ${MOST} sizes in one colony.`);
  setTypes([...S.brief.plotTypes, { w, d, share: 0, label: autoLabel(w, d), auto: true }]);
}
DO.size = (v) => {
  const [w, d] = v.split('x').map(Number), i = S.brief.plotTypes.findIndex((t) => keyOf(t.w, t.d) === keyOf(w, d));
  i < 0 ? addSize(w, d) : setTypes(S.brief.plotTypes.filter((_, j) => j !== i)); drawPlots();
};
DO.otherSize = () => { adding = true; drawPlots(); };
ON.otherSize = (f) => {
  const m = unit() === 'sqm' ? 1 : FT, w = +f.elements.w.value * m, d = +f.elements.d.value * m; adding = null;
  if (!S.brief.plotTypes.some((t) => keyOf(t.w, t.d) === keyOf(w, d))) { own.push([w, d]); addSize(w, d); } drawPlots();
};

/* ---------- 3 facilities ---------- */
const lenIn = (m) => Math.round((unit() === 'sqm' ? m : m / FT) * 10) / 10, lenOut = (v) => (unit() === 'sqm' ? +v : v * FT);
const sizeText = (a) => `${a.mode === 'size' ? size(a.w, a.d) : 'Automatic size'}${a.count > 1 && a.kind !== 'park' ? `, ${a.count} of them` : ''}`;
export function drawFacilities() {
  page('What else should it have?', 'Tap the ones you want. Tap the size to change it.', `<div class="tiles five">${S.amenityCfg.map((x, i) => (isService(x) ? '' : `<div class="${x.enabled ? 'on' : ''}"><button aria-pressed="${!!x.enabled}" data-do="amen" data-v="${i}"><span class="shape">${ic(ICON[looksLike(x)] || 'star', 28)}</span><b>${esc(facilityName(x))}</b></button>${x.enabled ? `<button class="sz" data-do="facility" data-v="${i}" aria-label="Size of ${esc(facilityName(x))}">${sizeText(x)}</button>` : ''}</div>`)).join('')}
   <div><button data-do="facility" data-v="new"><span class="shape">${ic('plus', 20)}</span><b>Something else</b></button></div></div>`,
  `<button class="go" data-do="make">${S.result ? 'Make new plans' : 'Make my colony'}</button>`);
}
DO.amen = (v) => { const a = S.amenityCfg[v]; a.enabled = !a.enabled; persist(); drawFacilities(); };
/** size and number of one facility, or a facility of the user's own; both sides empty = the planner works the size out from its norms */
DO.facility = (v) => {
  const a = v === 'new' ? null : S.amenityCfg[v], own = !a || a.custom, u = unit() === 'sqm' ? 'm' : 'ft', set = a?.mode === 'size';
  const side = (n, t) => `<label>${t}, ${u}<input name="${n}" type="number" step="any" min="${unit() === 'sqm' ? 2 : 6}" value="${set ? lenIn(a[n]) : ''}" placeholder="Automatic"></label>`;
  sheet(a ? esc(facilityName(a)) : 'Add your own', `<form data-on="facility" data-i="${v}"><div class="fields">${own ? `<label>Name<input name="n" maxlength="40" placeholder="Yoga deck" value="${esc(a?.name || '')}" required></label>` : ''}${side('w', 'Length')}${side('d', 'Width')}${a?.kind === 'park' ? '' : `<label>How many<input name="c" type="number" min="1" max="8" step="1" value="${a?.count || 1}"></label>`}</div>
    <p class="dim small">Leave the size empty and the planner works it out.</p><div class="two">${a?.custom ? `<button type="button" class="plain bad" data-do="dropFacility" data-v="${v}">Remove</button>` : ''}<button class="go">${a ? 'Save' : 'Add'}</button></div></form>`);
  $('.sheet input').focus();
};
ON.facility = (f) => {
  const e = f.elements, v = f.dataset.i, w = +e.w.value, d = +e.d.value; if (!w !== !d) return (w ? e.d : e.w).focus();
  const a = v === 'new' ? { kind: 'custom', custom: true, id: 'custom-' + Date.now().toString(36), enabled: true, mode: 'pct', pct: 1, area: 200, priority: 3, place: 'any', needsRoad: true } : S.amenityCfg[v];
  if (e.n) { a.name = e.n.value.trim(); if (!a.name) return e.n.focus(); }
  if (e.c) a.count = Math.max(1, Math.min(8, Math.round(+e.c.value) || 1));
  if (w && d) Object.assign(a, { mode: 'size', w: lenOut(w), d: lenOut(d) }); else a.mode = (AMENITY_DEFAULTS.find((x) => !a.custom && x.kind === a.kind) || { mode: 'pct' }).mode;
  if (v === 'new') S.amenityCfg.push(a);
  persist(); shut(); drawFacilities();
};
DO.dropFacility = (v) => { S.amenityCfg.splice(+v, 1); persist(); drawFacilities(); };

const STAGE = [['land', 'Studying the land'], ['streets', 'Drawing streets, plots and gardens'], ['plots', 'Setting plot sizes and checking the rules']];
let clock = 0, shown = 0;
/** a colony that fills the land bit by bit while the planner works: streets first, then plots and gardens, from the road inwards. A picture of the progress, not one of the plans */
function building() {
  const o = S.brief.site.outer, n = o.length, A = Math.abs(ringArea(o)), inside = (p) => { let c = false; for (let i = 0, j = n - 1; i < n; j = i++) if ((o[i][1] > p[1]) !== (o[j][1] > p[1]) && p[0] < ((o[j][0] - o[i][0]) * (p[1] - o[i][1])) / (o[j][1] - o[i][1]) + o[i][0]) c = !c; return c; };
  let top = null; o.forEach((p, i) => { const q = o[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (!top || l > top.l) top = { l, a: Math.atan2(q[1] - p[1], q[0] - p[0]) }; });
  const ca = Math.cos(top.a), sa = Math.sin(top.a), flat = (p) => [p[0] * ca + p[1] * sa, -p[0] * sa + p[1] * ca], back = (x, y) => [x * ca - y * sa, x * sa + y * ca], f = o.map(flat), { x0, y0, w, h } = boxOf(f);
  const u = Math.sqrt(A / 330), pw = u * 0.62, pd = u * 1.15, road = u * 0.62, row = 2 * pd + road, run = 11 * pw + road, sides = S.brief.roadSideEdges?.length ? S.brief.roadSideEdges : [0], g = o[sides[Math.floor(sides.length / 2)]], from = (p) => Math.hypot(p[0] - g[0], p[1] - g[1]), ways = [], cells = [];
  const box = (x, y, a, b, e = 0) => `M${[[x + e, y + e], [x + a - e, y + e], [x + a - e, y + b - e], [x + e, y + b - e]].map(([p, q]) => at(back(p, q))).join('L')}Z`;
  for (let y = y0; y < y0 + h + row; y += row) for (let x = x0; x < x0 + w; x += run) { const m = back(x + run / 2, y); ways.push({ d: box(x - road, y - road, run + road, road), r: from(m) }); }
  for (let x = x0; x < x0 + w + run; x += run) for (let y = y0; y < y0 + h; y += row) ways.push({ d: box(x - road, y - road, road, row + road), r: from(back(x, y + row / 2)) });
  let b = 0; for (let y = y0; y < y0 + h; y += row) for (let x = x0; x < x0 + w; x += run) { b++;
    if (b % 7 === 4) { const m = back(x + run / 2 - road / 2, y + pd); if (inside(m)) cells.push({ d: box(x, y, run - road, 2 * pd, u * 0.05), r: from(m), c: 'g' }); continue; }
    for (let r = 0; r < 2; r++) for (let i = 0; i < 11; i++) { const m = back(x + (i + 0.5) * pw, y + (r + 0.5) * pd); if (inside(m)) cells.push({ d: box(x + i * pw, y + r * pd, pw, pd, u * 0.035), r: from(m), c: 'p' + ((b + r) % 3) }); } }
  const order = (l, a, z) => { l.sort((p, q) => p.r - q.r); return l.map((c, i) => ({ ...c, at: a + ((z - a) * i) / l.length })); };
  const all = [...order(ways, 0.02, 0.4).map((c) => ({ ...c, c: 'w' })), ...order(cells, 0.18, 0.99)];
  return `<clipPath id="lot"><path d="M${o.map(at).join('L')}Z"/></clipPath><g clip-path="url(#lot)">${all.map((c) => `<path class="bit ${c.c}" data-at="${c.at.toFixed(3)}" d="${c.d}"/>`).join('')}</g>`;
}
export function drawMaking() {
  shown = 0; page(`Making ${esc(nameOf(S.siteMeta.name))}`, 'This takes a few minutes. Keep this page open.', `<div class="making">${landSvg('', building(), `<path class="rim" d="M${S.brief.site.outer.map(at).join('L')}Z"/>`)}</div><p id="gen"></p><ul class="stages">${STAGE.map(([k, t]) => `<li data-k="${k}"><span>${t}</span></li>`).join('')}</ul>`);
  clearInterval(clock); clock = setInterval(() => (V.step === 'making' ? showProgress() : clearInterval(clock)), 400); showProgress();
}
export function showProgress() {
  const g = S.gen, el = $('#gen'); if (V.step !== 'making' || !el) return;
  const gone = (Date.now() - g.from) / 1000, left = g.pct > 0.2 ? (gone / g.pct) * (1 - g.pct) / 60 : 0, now = STAGE.findIndex(([k]) => k === (g.stage || 'land'));
  shown = Math.max(shown, Math.min(g.pct, shown + 0.02), Math.min(g.pct + 0.03, shown + 0.0006));          // the picture moves on smoothly between two reports
  main.querySelectorAll('.bit:not(.in)').forEach((b) => { if (+b.dataset.at <= shown) b.classList.add('in'); });
  el.innerHTML = `<b>${Math.round(g.pct * 100)}%</b><span>${left ? (left > 1.2 ? `about ${Math.ceil(left)} minutes left` : 'about a minute left') : `${Math.floor(gone / 60)}:${String(Math.floor(gone % 60)).padStart(2, '0')}`}</span>`;
  main.querySelectorAll('.stages li').forEach((l, k) => { l.className = k < now ? 'done' : k === now ? 'now' : ''; });
}

/* ---------- 4 the plans ---------- */
/** the figures under each picture; the best of all plans stands out */
const FIGURES = [['Average plot', (l) => l.stats.avgPlotArea, area, 0], ['To sell', (l) => l.stats.efficiency, pct, 1], ['Open', (l) => l.stats.pct.open, pct, 1], ['Roads', (l) => l.stats.pct.roads, pct, -1], ['Corners', (l) => l.stats.cornerPlots, (v) => v, 1], ['By garden', (l) => l.plots.filter((p) => p.onPark).length, (v) => v, 1]];
export function drawPlans() {
  const vs = S.result.variants, many = vs.length > 1, best = (get, say, way) => { const n = vs.map(get), said = vs.map((l) => say(get(l))); return many && way && new Set(said).size > 1 ? say(way < 0 ? Math.min(...n) : Math.max(...n)) : null; };
  const cols = FIGURES.map(([t, get, say, way]) => ({ t, get, say, top: best(get, say, way) })), most = Math.max(...vs.map((l) => l.plots.length)), want = S.result.brief?.targetPlots;
  const card = (l, i) => `<button data-do="open" data-v="${i}" class="${i === S.vi ? 'on' : ''}"><span class="pic" data-i="${i}"></span><span class="head"><b>${esc(l.name)}</b><strong class="${many && l.plots.length === most ? 'best' : ''}">${l.plots.length}<i>plots</i></strong></span><span class="nums">${cols.map((c) => { const v = c.say(c.get(l)); return `<span class="${v === c.top ? 'best' : ''}"><i>${v}</i>${c.t}</span>`; }).join('')}</span></button>`;
  page(many ? 'Pick a plan' : 'Your plan', want && most < want ? `The land gives up to ${most} plots of the sizes you chose, a little under the ${want} you asked for.` : many ? '<span class="key">The best figure of all plans is in colour.</span>' : '', `<div class="plans">${vs.map(card).join('')}</div>`);
  const put = (l, src) => { const b = main.querySelector(`.pic[data-i="${vs.indexOf(l)}"]`); if (b && src) b.innerHTML = `<img src="${src}" alt="">`; };
  vs.forEach((l) => put(l, pictureOf(l))); pictures(vs.filter((l) => !pictureOf(l)), put, () => V.step === 'plans');
}
