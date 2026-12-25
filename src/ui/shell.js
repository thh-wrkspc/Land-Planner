// The frame of the screen: one page at a time, one small menu or window over it, and one table of actions.
// Markup carries data-do="name" (tap) or data-on="name" (change / submit); DO and ON hold what they run.
import { ic } from './dom.js';

export const $ = (s, r = document) => r.querySelector(s);
export const top = $('#top'), main = $('#main'), over = $('#over');
/** what is on screen now (never saved) */
export const V = { step: 'home', cam: 'iso', gate: 0, colour: 'none', span: 'day', at: { day: 36, week: 18, year: 0 }, flat: false, only: null, ref: null, names: false, around: true };
export const DO = {}, ON = {};
const KEEP = new Set();                    // actions that leave the open menu or window as it is
export const keepOpen = (...names) => names.forEach((n) => KEEP.add(n));
export const small = () => innerWidth <= 820;

/** one question on one page; drawing the same page again keeps its place and does not animate */
export function page(title, sub, body, foot = '') {
  const same = page.was === V.step, y = main.scrollTop; page.was = V.step;
  main.innerHTML = `<section class="page ${same ? 'still' : ''}"><h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}${body}</section>${foot ? `<div class="foot">${foot}</div>` : ''}`;
  main.scrollTop = same ? y : 0;
}
export const pick = (act, list, cur, label) => `<div class="mark" role="group" aria-label="${label}">${list.map(([v, t]) => `<button data-do="${act}" data-v="${v}" class="${v === cur ? 'on' : ''}" aria-pressed="${v === cur}">${t}</button>`).join('')}</div>`;
export const opts = (list, cur) => list.map(([v, t]) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${t}</option>`).join('');

/* ---------- menus and windows ---------- */
let back = null;                           // where the keyboard was before the window opened
export const isOpen = () => !!over.innerHTML;
export const shut = () => { if (!isOpen()) return; over.innerHTML = ''; back?.isConnected && back.focus({ preventScroll: true }); back = null; };
function put(html) { back ||= document.activeElement; over.innerHTML = html; }
/** `from` = the action that opens the window this one was opened from: it gets a way back */
export function sheet(title, body, cls = '', from = '') {
  const y = over.querySelector('.sheet .b')?.scrollTop || 0;
  put(`<div class="shade"><section class="card sheet ${cls}" role="dialog" aria-modal="true" aria-label="${title}"><header>${from ? `<button class="round" data-do="${from}" aria-label="Back">${ic('left', 17)}</button>` : ''}<h2>${title}</h2><button class="round" data-do="shut" aria-label="Close">${ic('x', 16)}</button></header><div class="b">${body}</div></section></div>`);
  over.querySelector('.b').scrollTop = y;
}
export function menu(at, html) {
  const r = at.getBoundingClientRect(), up = r.top > innerHeight / 2, w = 288, x = Math.max(12, Math.min(r.left, innerWidth - w - 12));
  put(`<div class="shade clear"><div class="card menu" style="width:${w}px;left:${x}px;${up ? `bottom:${innerHeight - r.top + 12}px` : `top:${r.bottom + 8}px`}">${html}</div></div>`);
}
const SIGN = { home: 'home', land: 'site', place: 'compass', expert: 'sliders', rename: 'pencil', versions: 'refresh', files: 'file', erase: 'trash', flat: 'plan', none: 'house', size: 'plots', price: 'star', facing: 'compass', busy: 'road', sales: 'person', names: 'pin', around: 'layers' };
const sign = (act, v, n) => ic(SIGN[act] || SIGN[v] || 'right', n), press = (on) => (on === undefined ? '' : `aria-pressed="${!!on}"`);
/** a row that opens something; with `on` it is a switch */
export const mi = (act, v, t, on) => `<button class="mi" data-do="${act}" data-v="${v}" ${press(on)}><i class="sq">${sign(act, v, 17)}</i><span>${t}</span>${on === undefined ? ic('right', 15) : '<i class="sw"></i>'}</button>`;
/** a small tile: icon over one word */
export const tile = (act, v, t, on, cls = '') => `<button class="tl ${cls}" data-do="${act}" data-v="${v}" ${press(on)}>${sign(act, v, 18)}<span>${t}</span></button>`;
/** a yes / no question; resolves true only on the yes button */
export const ask = (title, text, yes, cls = '') => new Promise((res) => {
  sheet(title, `<p class="dim">${text}</p><div class="two"><button class="plain" data-do="shut">Cancel</button><button class="go ${cls}" data-do="yes">${yes}</button></div>`);
  DO.yes = () => res(true);
});

/* ---------- one place for every tap ---------- */
DO.shut = shut;
document.addEventListener('click', (e) => {
  if (e.target.classList.contains('shade')) return shut();
  const b = e.target.closest('[data-do]'); if (!b || b.disabled) return;
  const a = b.dataset.do; if (isOpen() && !KEEP.has(a)) shut();
  DO[a]?.(b.dataset.v, b, e);
});
document.addEventListener('change', (e) => { const el = e.target.closest('[data-on]'); if (el && el.tagName !== 'FORM') ON[el.dataset.on]?.(el.value, el); });
document.addEventListener('submit', (e) => { e.preventDefault(); ON[e.target.dataset.on]?.(e.target); });
