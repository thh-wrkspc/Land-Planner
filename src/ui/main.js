// Copyright (C) 2026 The Hustle House. SPDX-License-Identifier: GPL-3.0-only
// Land Planner: which page is on screen, saving, opening and making plans.
// Pages: home > new > land > plots > facilities > (making) > plans > colony. Every page is an address (#land), so the browser's Back works.
import { ic, esc } from './dom.js';
import { S, on, emit, load, persist, buildBrief, newProject, selectVariant, setSite, setUI } from './state.js';
import { SAMPLES } from './samples.js';
import { runGenerate } from './adapters.js';
import { autoNorthOnLoad } from './autonorth.js';
import { finishVastu } from '../engine/vastu.js';
import { plcRates } from '../engine/plc.js';
import { checkCompliance } from '../engine/index.js';
import { outputFiles } from './exporter.js';
import { marksOf, addMarks } from './status.js';
import { toast } from './toast.js';
import { FT, ringArea } from './util.js';
import { $, DO, ON, V, top, main, page, pick, opts, menu, mi, tile, sheet, ask, shut, isOpen, keepOpen } from './shell.js';
import { app, hasSite, landSvg, drawNew, drawCorners, drawLand, drawPlots, drawFacilities, drawMaking, showProgress, drawPlans, placeSheet, rememberNorth } from './pages.js';
import { drawColony, show3d, refresh3d } from './colony.js';
import { pictures, pictureOf } from './pictures.js';
import { acres, unit, setUnit, winnerIndex, nameOf } from './words.js';
import { requestedProject, fetchProject, forgetRequest } from '../store/projectBar.js';
import { autosave, changedElsewhere, markSynced } from '../store/autosave.js';
import { openFiles, injectStyles } from '../store/filesDialog.js';
import { api } from '../store/api.js';

load(); setUnit(unit()); S.ui.view = 'model'; S.ui.colorMode = 'type';
// one light / dark choice for the whole app: light unless someone picked dark
try { S.ui.theme = localStorage.getItem('colony:theme') === 'dark' ? 'dark' : 'light'; } catch { S.ui.theme = 'light'; }
document.documentElement.dataset.theme = S.ui.theme;

/* ---------- saving: by itself, into the project on screen ---------- */
let outputs = [], saved = '';              // the files of the present plans; the last word from the saver
/** the stored layouts belong to the stored land: after a change of land they are left out until new plans are made */
const resultForSite = () => (S.result?.brief?.site?.outer && Math.abs(ringArea(S.result.brief.site.outer) - ringArea(S.brief.site.outer)) > 1 ? undefined : S.result || undefined);
const marks = () => { const m = marksOf(S.result?.variants); return Object.keys(m).length ? m : undefined; };
const saver = autosave({
  kind: 'colony',
  snapshot: () => (hasSite() ? { name: S.siteMeta.name || 'Colony', data: { brief: S.brief, amenityCfg: S.amenityCfg, siteMeta: S.siteMeta, result: resultForSite(), vi: S.vi, marks: marks() } } : null),
  getId: () => S.siteMeta.storeId,
  setId: (id) => { S.siteMeta.storeId = id; persist(); },
  busy: () => S.gen.running,
  outputs: () => outputs,
  source: () => (S.dxf?.file && S.dxf.onScreen === S.siteMeta ? S.dxf.file : null),
  status: (text, bad) => { if (bad && text !== saved) toast(text, 'error', 7000); saved = text; const el = $('#saved'); if (el) el.textContent = text; },
});
app.fresh = async () => { await saver.flush(); newProject(); outputs = []; saver.start(true); };

/** the saved project comes on screen; nothing is written until something changes */
function showSaved(project) {
  const { data } = project;
  S.brief = { ...S.brief, ...data.brief }; if (data.amenityCfg) S.amenityCfg = data.amenityCfg;
  S.siteMeta = { ...data.siteMeta, name: project.name || data.siteMeta?.name, storeId: project.id };
  S.result = data.result || null; S.vi = S.result ? (S.result.variants[data.vi] ? data.vi : winnerIndex(S.result.variants)) : 0;
  S.sel = null; S.dxf = null; S.rough = []; if (data.marks) addMarks(data.marks);
  persist(); markSynced(project.id, project.updatedAt); saver.start(false); rememberNorth();
}
/** opening never makes plans: a colony comes back as it was, one without plans continues at its land */
async function open(id) {
  if (!(S.siteMeta.storeId === id && S.result)) {
    main.innerHTML = ''; page('Opening', '', '<div class="run wait"><i></i></div>');
    try { await saver.flush(); showSaved(await fetchProject(id)); } catch (e) { toast('This colony could not be opened: ' + e.message, 'error', 9000); return go('home'); }
    autoNorthOnLoad().then((applied) => { if (applied) app.north((360 - (S.brief.northDeg || 0)) % 360); });     // a saved map link whose north was never found
  }
  go(S.result ? 'colony' : 'land');
}
/** the browser keeps the answers, the plans come from the store */
async function resume() {
  const id = S.siteMeta.storeId; if (!id) { saver.start(true); return; }
  const project = await fetchProject(id).catch((e) => { if (e.status === 404) return null; throw e; });
  if (!project) return newProject();                               // deleted meanwhile
  const same = JSON.stringify(project.data.brief) === JSON.stringify(S.brief) && JSON.stringify(project.data.amenityCfg) === JSON.stringify(S.amenityCfg);
  if (same || changedElsewhere(project)) return showSaved(project);
  S.result = project.data.result || null; S.vi = S.result?.variants[project.data.vi] ? project.data.vi : 0; if (project.data.marks) addMarks(project.data.marks); saver.start(true);
}

/* ---------- pages ---------- */
const STEPS = ['land', 'plots', 'facilities'];
const back = { new: () => (hasSite() ? 'land' : 'home'), land: () => (S.result && hasSite() ? 'colony' : 'home') };   // from an opened colony the way back leads to that colony
const BACK = { new: 'home', corners: 'new', land: 'home', plots: 'land', facilities: 'plots', plans: 'colony' };
const DRAW = { home: drawHome, new: drawNew, corners: drawCorners, land: drawLand, plots: drawPlots, facilities: drawFacilities, making: drawMaking, plans: drawPlans, colony: drawColony };
const fits = (s) => (s === 'plans' || s === 'colony' ? !!S.result?.variants?.length : STEPS.includes(s) ? hasSite() : s === 'making' ? S.gen.running : !!DRAW[s]);
function drawTop() {
  const s = V.step, at = STEPS.indexOf(s);
  top.innerHTML = s === 'home' ? `<span class="brand">Land Planner</span><button class="round" data-do="settings" aria-label="Settings">${ic('sliders', 17)}</button>`
    : s === 'colony' ? `<button class="pill" data-do="menu" aria-haspopup="menu"><span>${esc(nameOf(S.siteMeta.name))}</span>${ic('down', 14)}</button><button class="go" data-do="share">Share</button>`
      : s === 'making' ? ''
        : `<button class="round" data-do="step" data-v="${back[s]?.() || BACK[s]}" aria-label="Back">${ic('left', 18)}</button>${at < 0 ? '' : `<div class="bar" role="img" aria-label="Step ${at + 1} of 3">${STEPS.map((_, i) => `<i class="${i <= at ? 'on' : ''}"></i>`).join('')}</div>`}<span class="round"></span>`;
}
function draw() { drawTop(); DRAW[V.step](); }
function show(step) {
  if (!fits(step)) step = 'home'; if (step !== V.step) page.was = null;
  V.step = step; V.ref = null; document.body.dataset.step = step; draw(); if (step === 'colony') setTimeout(show3d, 30);
}
function go(step, replace = false) {
  if (step !== 'making' && location.hash !== '#' + step) history[replace ? 'replaceState' : 'pushState'](null, '', location.pathname + location.search + '#' + step);
  show(step);
}
app.go = go;
addEventListener('popstate', () => { shut(); if (!S.gen.running) show(location.hash.slice(1) || 'home'); });
DO.step = (v) => (v === 'plans' || v === 'colony') && !S.result ? go('home') : go(v);
DO.open = (v) => { if (+v !== S.vi) { V.quiet = true; selectVariant(+v); V.quiet = false; } go('colony'); };
on('variant', () => { if (V.step === 'colony' && !V.quiet && S.result) { V.ref = null; drawColony(); setTimeout(show3d, 30); } });

/* ---------- your colonies ---------- */
const cardKey = (id) => 'colony:card3:' + id;
const readCard = (id) => { try { return JSON.parse(localStorage.getItem(cardKey(id))); } catch { return null; } };
const writeCard = (id, c) => { try { localStorage.setItem(cardKey(id), JSON.stringify(c)); } catch { /* storage full: drawn again next time */ } };
let list = null;
const face = (c) => (c?.src ? `<img src="${c.src}" alt="">` : c?.svg || '');
function drawHome() {
  const cards = (list || []).map((p) => { const c = readCard(p.id); return `<div class="colony" data-id="${p.id}"><button data-do="project" data-v="${p.id}"><span class="pic">${face(c)}</span><b>${esc(nameOf(p.name))}</b><span class="t">${c?.text || '&nbsp;'}</span></button><button class="round more" data-do="card" data-v="${p.id}" aria-label="More for ${esc(nameOf(p.name))}">${ic('more', 18)}</button></div>`; });
  page('Your colonies', '', `<div class="homes"><button class="new" data-do="begin">${ic('plus', 22)}New colony</button>${cards.join('')}</div>`);
  if (drawHome.busy) return; drawHome.busy = true;
  refreshHome().catch((e) => toast('Your colonies could not be loaded: ' + e.message, 'error', 8000)).finally(() => { drawHome.busy = false; });
}
async function refreshHome() {
  await saver.flush();
  const now = (await api('projects')).projects.filter((p) => p.kind === 'colony'), changed = JSON.stringify(now) !== JSON.stringify(list); list = now;
  if (changed && V.step === 'home') drawHome();
  for (const p of now) {                                           // a card is drawn once and kept in this browser; the colony that is open needs no download
    if (V.step !== 'home') return; const c = readCard(p.id), live = p.id === S.siteMeta.storeId && S.result;
    if (c && c.at === p.updatedAt) continue;
    const data = live ? { brief: S.brief, result: resultForSite(), vi: S.vi } : (await fetchProject(p.id)).data;
    const l = data.result?.variants?.[data.vi] || data.result?.variants?.[0], key = l ? `${data.result.stamp}:${l.id}` : 'land', fresh = { at: p.updatedAt, key, text: `${acres(ringArea(data.brief.site.outer))}, ${l ? l.plots.length + ' plots' : 'no plans yet'}` };
    if (c && c.key === key && c.src) Object.assign(fresh, { src: c.src }); else if (l) { await pictures([l], () => {}, () => V.step === 'home'); fresh.src = pictureOf(l); if (!fresh.src) return; } else fresh.svg = landSvgOf(data.brief);
    writeCard(p.id, fresh);
    const el = main.querySelector(`[data-id="${p.id}"]`); if (el) { el.querySelector('.pic').innerHTML = face(fresh); el.querySelector('.t').textContent = fresh.text; }
  }
}
function landSvgOf(brief) { const was = S.brief; S.brief = brief; try { return landSvg(); } finally { S.brief = was; } }
DO.project = open;
DO.begin = async () => { await app.fresh(); go('new'); };

/* ---------- menus ---------- */
const settings = () => `<div class="set"><span>Measure in</span>${pick('unit', [['sqft', 'Sq ft'], ['sqm', 'Metres']], unit(), 'Measure in')}</div><div class="set"><span>Screen</span>${pick('theme', [['light', 'Light'], ['dark', 'Dark']], S.ui.theme, 'Screen')}</div>`;
const projectItems = (id) => `<div class="tls four">${tile('rename', id, 'Rename')}${tile('versions', id, 'Versions')}${tile('files', id, 'Files')}${tile('erase', id, 'Delete', undefined, 'bad')}</div>`;
DO.menu = (_, el) => { const id = S.siteMeta.storeId; menu(el, '<div class="rows">' + mi('step', 'home', 'All colonies') + mi('step', 'land', 'Change land or plots') + mi('place', '', 'Location and north') + mi('expert', '', 'For the architect') + '</div>' + (id ? projectItems(id) : '') + settings() + `<p class="saved" id="saved">${esc(saved)}</p>`); };
DO.place = () => placeSheet();
DO.settings = (_, el) => menu(el, settings());
DO.card = (id, el) => menu(el, projectItems(id));
const again = () => { refresh3d(); draw(); const b = isOpen() && $('[data-do=menu],[data-do=settings]'); if (b) DO[b.dataset.do](0, b); };
DO.unit = (v) => { setUnit(v); again(); };
DO.theme = (v) => { setUI({ theme: v }); try { localStorage.setItem('colony:theme', v); } catch { /* private window */ } document.documentElement.dataset.theme = v; again(); };
keepOpen('unit', 'theme');

const projectName = (id) => nameOf(list?.find((p) => p.id === id)?.name || S.siteMeta.name);
DO.rename = (id) => { sheet('Rename', `<form data-on="rename" data-id="${id}"><input name="n" maxlength="120" value="${esc(projectName(id))}" aria-label="Name" required><div class="two"><button type="button" class="plain" data-do="shut">Cancel</button><button class="go">Save</button></div></form>`); const i = $('.sheet input'); i.focus(); i.select(); };
ON.rename = async (f) => {
  const id = f.dataset.id, name = f.elements.n.value.trim(); if (!name) return;
  try { await api('projects/' + id, { method: 'PUT', json: { name } }); } catch (e) { return toast('Not renamed: ' + e.message, 'error'); }
  shut(); if (id === S.siteMeta.storeId) { S.siteMeta.name = name; persist(); } const p = list?.find((x) => x.id === id); if (p) p.name = name; draw(); if (V.step === 'colony') refresh3d();
};
DO.erase = async (id) => {
  if (!await ask('Delete this colony?', `"${esc(projectName(id))}", its earlier versions and its files go for good.`, 'Delete', 'danger')) return;
  const open_ = id === S.siteMeta.storeId; if (open_) { await saver.flush(); saver.hold(true); }
  try { await api('projects/' + id, { method: 'DELETE' }); localStorage.removeItem(cardKey(id)); if (open_) newProject(); list = list?.filter((p) => p.id !== id); go('home'); } catch (e) { toast('Not deleted: ' + e.message, 'error', 8000); }
  saver.hold(false);
};
const when = (d) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
DO.versions = async (id) => {
  try {
    const { versions } = await api(`projects/${id}/versions`), now = id === S.siteMeta.storeId ? S.result?.stamp : null;
    const kept = versions.filter((v, i) => !v.stamp || (v.stamp !== now && versions.findIndex((o) => o.stamp === v.stamp) === i));   // each set of plans once, as it was last
    const holds = (n) => (n?.length ? `${n.length} ${n.length === 1 ? 'plan' : 'plans'}, ${Math.min(...n) === Math.max(...n) ? n[0] : `${Math.min(...n)} to ${Math.max(...n)}`} plots` : 'No plans yet');
    sheet('Earlier versions', kept.length ? kept.map((v) => `<button class="line old" data-do="bring" data-v="${id}|${v.id}|${esc(when(v.savedAt))}"><span>${v.plots ? `<b>${holds(v.plots)}</b><i>${esc(when(v.savedAt))}</i>` : `<b>${esc(when(v.savedAt))}</b>`}</span><em>Bring back</em></button>`).join('') : '<p class="dim">None yet. One is kept each time new plans are made.</p>');
  } catch (e) { toast(e.message, 'error'); }
};
DO.bring = async (v) => {
  const [id, versionId, at] = v.split('|');
  if (!await ask('Bring this version back?', `The colony goes back to ${esc(at)}. How it is now stays in Earlier versions.`, 'Bring it back')) return;
  const open_ = id === S.siteMeta.storeId; if (open_) { await saver.flush(); saver.hold(true); }
  try { await api(`projects/${id}/restore`, { method: 'POST', json: { versionId } }); S.result = null; if (open_) S.siteMeta = { ...S.siteMeta, storeId: undefined }; if (open_) showSaved(await fetchProject(id)); saver.hold(false); await open(id); }
  catch (e) { toast('Not brought back: ' + e.message, 'error', 8000); saver.hold(false); }
};
DO.files = (id) => { injectStyles(); openFiles(id, projectName(id)); };

/* ---------- for the architect: everything a client is not asked ---------- */
const lenIn = (m) => Math.round((unit() === 'sqm' ? m : m / FT) * 10) / 10, lenOut = (v) => (unit() === 'sqm' ? +v : v * FT);
const num = (act, value, extra = '') => `<input type="number" step="any" min="0" data-on="${act}" value="${value ?? ''}" ${extra}>`;
let expertFrom = '';
DO.expert = (v) => {
  if (v !== undefined) expertFrom = v;
  const b = S.brief, r = plcRates(b), u = unit() === 'sqm' ? 'm' : 'ft', own = b.roads.auto === false, f = (t, c) => `<label>${t}${c}</label>`;
  const ofKind = (k) => S.amenityCfg.findIndex((a) => a.kind === k), service = (k, t) => { const i = ofKind(k); return i < 0 ? '' : f(t, `<select data-on="service" data-i="${i}">${opts([[1, 'As the rules need'], [0, 'Leave out']], S.amenityCfg[i].enabled ? 1 : 0)}</select>`); };
  sheet('For the architect', `<div class="fields">
    ${f('Road widths', `<select data-on="roads">${opts([['auto', 'State table'], ['own', 'My own']], own ? 'own' : 'auto')}</select>`)}
    ${own ? [['main', 'Main road'], ['street', 'Street'], ['lane', 'Lane']].map(([k, t]) => f(`${t}, ${u}`, num('road', lenIn(b.roads[k]), `data-k="${k}"`))).join('') : ''}
    ${f('Vastu', `<select data-on="vastu">${opts([[1, 'Follow'], [0, 'Ignore']], b.options.preferEastFacing ? 1 : 0)}</select>`)}
    ${f('North, degrees from the top', num('degrees', (360 - Math.round(b.northDeg || 0)) % 360, 'max="359"'))}
    ${service('utility', 'Sewage plant')}${service('substation', 'Substation')}
    ${f(`Gap at the boundary, ${u}`, num('gap', lenIn(b.boundarySetback)))}${f('Least open space, %', num('green', b.greenMinPct, 'max="60"'))}${f('People in one home', num('people', b.personsPerDwelling ?? 4.5, 'min="2" max="8"'))}
    <h3>Extra price, %</h3>${[['corner', 'Corner'], ['park', 'Facing a garden'], ['road', 'On the main road'], ['east', 'East or north-east'], ['cap', 'Highest total']].map(([k, t]) => f(t, num('plc', r[k], `max="50" data-k="${k}"`))).join('')}
  </div>${hasSite() ? '<button class="go wide" data-do="make">Make new plans</button>' : ''}<p class="dim small">Prices change at once. The rest is used when new plans are made.</p>`, '', expertFrom);
};
keepOpen('expert');
const put = (fn) => (v, el) => { fn(v, el); persist(); emit('brief'); }, within = (v, a, z, or) => (v === '' || !Number.isFinite(+v) ? or : Math.max(a, Math.min(z, +v)));
ON.roads = put((v) => { S.brief.roads.auto = v !== 'own'; DO.expert(); });
ON.road = put((v, el) => { if (+v > 0) S.brief.roads[el.dataset.k] = Math.max(3, lenOut(+v)); });
ON.vastu = put((v) => { S.brief.options.preferEastFacing = v === '1'; });
ON.degrees = (v) => { if (v !== '') app.north(+v); };
ON.service = put((v, el) => { S.amenityCfg[el.dataset.i].enabled = v === '1'; });
ON.gap = put((v) => { if (v !== '') S.brief.boundarySetback = lenOut(within(v, 0, 60, 0)); });
ON.green = put((v) => { S.brief.greenMinPct = within(v, 0, 60, S.brief.greenMinPct); });
ON.people = put((v) => { S.brief.personsPerDwelling = within(v, 2, 8, 4.5); });
ON.plc = put((v, el) => { S.brief.plc = { ...plcRates(S.brief), [el.dataset.k]: within(v, 0, 50, 0) }; if (V.step === 'colony') { drawColony(); refresh3d(); } });

/* ---------- north and state rules for the plans that exist ---------- */
const SIDE = { 0: 'at the top', 90: 'at the right', 180: 'at the bottom', 270: 'at the left' }, sideOf = (a) => SIDE[a] || `${a} degrees from the top`;
app.north = (arrow) => {
  const now = (Math.round(arrow) + 360) % 360, was = S.brief.northConfirmed && S.result ? (360 - Math.round(S.brief.northDeg || 0)) % 360 : now;
  if (was !== now) toast(`North was ${sideOf(was)} of the drawing, now it is ${sideOf(now)}.`, 'info', 12000, ['Undo', () => { app.north(was); shut(); }]);     // facing and prices follow north: never changed unseen
  S.brief.northDeg = (360 - now) % 360; S.brief.northConfirmed = true; persist(); rememberNorth();
  for (const l of S.result?.variants || []) { finishVastu(l, S.brief); delete l.plc; }     // the price for the east side follows north
  emit('brief'); refresh3d(); if (V.step === 'colony') drawColony();
};
app.norms = (profile) => {
  S.brief.profile = profile; if (S.result?.brief) S.result.brief.profile = profile; persist();
  for (const v of S.result?.variants || []) v.compliance = checkCompliance(v, buildBrief(), profile);
  emit('brief');
};

/* ---------- making the plans ---------- */
DO.make = async () => { if (!S.result || await ask('Make 10 new plans?', 'They take the place of the present plans. The present ones stay in Earlier versions.', 'Make them')) generate(); };
async function generate() {
  if (S.gen.running) return; const b = buildBrief();
  if (!hasSite()) return go('new'); if (!b.plotTypes.length) return go('plots');
  if (!b.plotTypes.some((t) => +t.share > 0)) b.plotTypes.forEach((t) => (t.share = 100 / b.plotTypes.length));
  S.gen = { running: true, pct: 0, stage: 'land', from: Date.now() }; go('making');
  try {
    const res = await runGenerate(b, (p) => { S.gen.pct = Math.max(S.gen.pct, p.pct ?? 0); S.gen.stage = p.stage; showProgress(); });
    res.stamp = Date.now(); S.result = res; S.vi = 0; S.sel = null;          // the engine's own first choice comes first
    S.gen = { running: false, pct: 1, msg: '' }; emit('result');
    outputs = await outputFiles().catch(() => []); saver.checkpoint(); go('plans');
  } catch (e) { console.error(e); S.gen = { running: false, pct: 0, msg: '' }; toast('The plans could not be made: ' + (e.message || e), 'error', 9000); go('facilities'); }
}

/* ---------- keyboard ---------- */
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (isOpen()) return shut(); if (V.ref) DO.unsel(); return; }
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey || isOpen() || V.step !== 'colony') return;
  if (e.key === 'ArrowRight') DO.turn(1); else if (e.key === 'ArrowLeft') DO.turn(-1);
  else if (/^[0-9]$/.test(e.key)) selectVariant(e.key === '0' ? 9 : +e.key - 1);
});

/* ---------- start ---------- */
window.__S = S;                            // dev aid
window.colony = { S, generate, loadSample: async (i = 0) => { const x = SAMPLES[i]; await app.fresh(); setSite(x.outer, { source: 'sample', name: x.name, sampleId: x.id }, { entry: x.entry, context: x.context, roadSideEdges: x.roadSideEdges }); go('land'); } };
(async () => {
  document.body.dataset.step = 'home';
  const asked = requestedProject(), step = location.hash.slice(1);
  if (asked) { if (hasSite() && !S.siteMeta.storeId) { saver.start(true); await saver.flush(); } S.result = null; forgetRequest(); return open(asked); }
  if (hasSite() && (!S.siteMeta.storeId || (step && step !== 'home'))) await resume();
  go(DRAW[step] ? step : 'home', true);
})().catch((e) => { console.error(e); toast('The colony could not be loaded: ' + e.message, 'error', 10000); go('home', true); });
