// What the client is told about a plot, a place, a road and a whole plan: small pictures and short cards instead of lines of text.
import { ic, esc } from './dom.js';
import { S } from './state.js';
import { looksLike } from '../engine/siting.js';
import { FT } from './util.js';
import { bbox } from './util.js';
import { distToRing, area, size, pct, unit, faces, ICON, facilityName, isService, plotNo } from './words.js';

const centre = (o) => { let a = 0, x = 0, y = 0; o.forEach((p, i) => { const q = o[(i + 1) % o.length], k = p[0] * q[1] - q[0] * p[1]; a += k; x += (p[0] + q[0]) * k; y += (p[1] + q[1]) * k; }); return Math.abs(a) < 1e-6 ? o[0] : [x / 3 / a, y / 3 / a]; };
export const len = (v) => (unit() === 'sqm' ? `${Math.round(v * 10) / 10} m` : `${Math.round(v / FT)} ft`);
export const way = (m) => (unit() === 'sqm' ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(Math.max(1, Math.round(m / FT / 50)) * 50).toLocaleString('en-IN')} ft`);
export const ringOf = (type, x) => (type === 'plot' ? x.outer : x.polygon.outer);
/** the spot of an item the line starts from: its middle, or for a bent road the point of it nearest to the middle */
export const spotOf = (type, x, near) => { const o = ringOf(type, x), c = centre(o); if (type !== 'road') return c; const q = near || c; return o.reduce((b, p) => (Math.hypot(p[0] - q[0], p[1] - q[1]) < Math.hypot(b[0] - q[0], b[1] - q[1]) ? p : b)); };

/** the plot drawn to scale with its front on the road, turned so that the road is at the bottom */
export function plotPicture(l, p) {
  const f = p.frontEdge, t = -Math.atan2(f[1][1] - f[0][1], f[1][0] - f[0][0]), m = centre(p.outer), rot = (a) => (q) => [(q[0] - m[0]) * Math.cos(a) - (q[1] - m[1]) * Math.sin(a), (q[0] - m[0]) * Math.sin(a) + (q[1] - m[1]) * Math.cos(a)];
  const a = rot(t)([(f[0][0] + f[1][0]) / 2, (f[0][1] + f[1][1]) / 2])[1] > 0 ? t + Math.PI : t, R = rot(a), o = p.outer.map(R), b = bbox([o]), k = Math.min(150 / b.w, 74 / b.h), X = (v) => 110 + (v - (b.minx + b.maxx) / 2) * k, Y = (v) => 14 + (b.maxy - v) * k, low = Y(b.miny);
  const road = frontRoad(l, p), n = o.length, dir = (i) => Math.atan2(o[(i + 1) % n][1] - o[i][1], o[(i + 1) % n][0] - o[i][0]), cs = o.map((_, i) => i).filter((i) => Math.abs(Math.atan2(Math.sin(dir(i) - dir((i + n - 1) % n)), Math.cos(dir(i) - dir((i + n - 1) % n)))) > 0.3);
  // every side from corner to corner; short pieces of a bend count as one side
  const sides = cs.map((i, k) => { const j = cs[(k + 1) % cs.length]; let v = 0; for (let q = i; q !== j; q = (q + 1) % n) v += Math.hypot(o[(q + 1) % n][0] - o[q][0], o[(q + 1) % n][1] - o[q][1]); const s = [(o[i][0] + o[j][0]) / 2, (o[i][1] + o[j][1]) / 2], dx = o[j][0] - o[i][0], dy = o[j][1] - o[i][1]; return { v, s, up: Math.abs(dx) >= Math.abs(dy), out: [dy, -dx].map((q) => q / (Math.hypot(dx, dy) || 1)) }; }).filter((e) => e.v * k > 17);
  const turned = o.reduce((t, q, i) => t + q[0] * o[(i + 1) % n][1] - o[(i + 1) % n][0] * q[1], 0) < 0 ? -1 : 1;
  const deg = (S.brief.northDeg || 0) + (a * 180) / Math.PI;
  return `<svg class="sketch" viewBox="0 0 220 ${low + 30}" role="img" aria-label="Shape of the plot"><rect class="rd" x="14" y="${low + 3}" width="192" height="20" rx="3"/><path class="cl" d="M24 ${low + 13}H196"/><path class="pl" d="M${o.map((q) => `${X(q[0]).toFixed(1)} ${Y(q[1]).toFixed(1)}`).join('L')}Z"/>${sides.map((e) => { const ox = e.out[0] * turned; return `<text x="${(X(e.s[0]) + (e.up ? 0 : ox * 6)).toFixed(1)}" y="${(Y(e.s[1]) + (e.up ? -4 : 4)).toFixed(1)}" text-anchor="${e.up ? 'middle' : ox > 0 ? 'start' : 'end'}">${len(e.v)}</text>`; }).join('')}${road ? `<text class="on" x="110" y="${low + 17}" text-anchor="middle">${len(road.width)} road</text>` : ''}${S.brief.northConfirmed ? `<g transform="translate(11 11) rotate(${(-deg).toFixed(1)})"><path class="n" d="M0-9L5 7L0 4L-5 7Z"/></g>` : ''}</svg>`;
}
/** how far a point is from the nearest edge of a polygon, its holes included: a ring road has plots along both of its sides */
const edgeDist = (p, g) => { let d = Infinity; for (const o of [g.outer, ...(g.holes || [])]) for (let i = 0, j = o.length - 1; i < o.length; j = i++) { const a = o[j], x = o[i][0] - a[0], y = o[i][1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y || 1))); d = Math.min(d, Math.hypot(p[0] - a[0] - t * x, p[1] - a[1] - t * y)); } return d; };
const fronts = new WeakMap();
export function frontRoad(l, p) {
  if (!fronts.has(p)) { const f = p.frontEdge, m = [(f[0][0] + f[1][0]) / 2, (f[0][1] + f[1][1]) / 2]; fronts.set(p, l.roads.map((r) => ({ r, d: edgeDist(m, r.polygon) })).filter((x) => x.d < 3).sort((a, b) => a.d - b.d)[0]?.r); }
  return fronts.get(p);
}

const TAG = { corner: ['plan', 'Corner plot'], park: ['tree', 'Beside a garden'], road: ['road', 'On the main road'], east: ['sun', 'East side'] };
/** what makes this plot worth having */
export const plotTags = (p) => { const t = (p.plc?.tags || []).slice(); if (p.corner && !t.includes('corner')) t.unshift('corner'); return [...t.filter((k) => k !== 'east' || !faces(p)).map((k) => TAG[k] || ['star', k]), ...(faces(p) ? [['compass', faces(p)]] : [])].map(([i, s]) => `<span class="tag">${ic(i, 15)}${s}</span>`).join(''); };
/** the places a buyer asks about, nearest of each kind */
export function nearby(l, from, skip) {
  const list = [], put = (i, t, d) => list.push({ i, t, d }), g = (l.site.gates || []).map((q) => Math.hypot(q.xy[0] - from[0], q.xy[1] - from[1]));
  if (g.length) put('pin', 'Gate', Math.min(...g));
  for (const [kinds, t, i] of [[['park'], 'Garden', 'tree'], [['kids'], 'Play area', 'person'], [['temple'], 'Temple', 'temple'], [['clubhouse'], 'Clubhouse', 'home'], [['commercial'], 'Shops', 'shop']]) { const d = l.amenities.filter((a) => kinds.includes(a.kind) && a.id !== skip).map((a) => distToRing(from, a.polygon.outer)); if (d.length) put(i, t, Math.min(...d)); }
  return list;
}
export const nearHtml = (list, n = 4) => `<div class="near">${list.slice(0, n).map((x) => `<span>${ic(x.i, 16)}<i>${x.t}</i><b>${x.d < 12 ? 'Next to it' : way(x.d)}</b></span>`).join('')}</div>`;

const GIVES = { park: 'Open green space for everyone', kids: 'Swings, slides and sand', temple: 'Placed where it is quiet and easy to reach', clubhouse: 'Hall, gym and meeting place', commercial: 'Daily shopping without leaving', sports: 'Court for everyday games', utility: 'Cleans the used water of all homes', substation: 'Brings power to the homes', plaza: 'Where visitors arrive and park', ews: 'Small homes the state asks for', community: 'Hall for functions' };
export function placeFacts(l, a) {
  const c = centre(a.polygon.outer), close = l.plots.filter((p) => distToRing(centre(p.outer), a.polygon.outer) < 100).length, inside = (a.parts || []).slice(1).map(facilityName);
  return `<div class="hero">${ic(ICON[looksLike(a)] || 'star', 26)}<div><b>${area(a.area)}</b><i>${GIVES[looksLike(a)] || 'For everyone in the colony'}</i></div></div>${inside.length ? `<p>Inside it: ${esc(inside.join(', '))}</p>` : ''}<div class="two2"><span><b>${pct((100 * a.area) / l.stats.siteArea) === '0%' ? 'Under 1%' : pct((100 * a.area) / l.stats.siteArea)}</b><i>of the land</i></span>${isService(a) ? '' : `<span><b>${close}</b><i>plots within ${way(100)}</i></span>`}</div>${nearHtml(nearby(l, c, a.id).filter((x) => x.t === 'Gate' || (isService(a) ? false : x.t === 'Garden')), 2)}`;
}
/** a road cut across: footpath, tar, footpath, to scale */
export function roadFacts(l, r) {
  const foot = Math.min(2.4, Math.max(1, r.width * 0.14)), k = 196 / r.width, tar = r.width - 2 * foot, homes = l.plots.filter((p) => frontRoad(l, p) === r).length;
  const car = (x, s) => `<g transform="translate(${x} 47) scale(${s} 1)"><path class="car" d="M-13 0v-8l4-1 4-6h11l5 6 3 1v8z"/><circle cx="-7" cy="0" r="3"/><circle cx="8" cy="0" r="3"/></g>`, tree = (x) => `<path class="tk" d="M${x} 48v-14"/><circle class="tr" cx="${x}" cy="27" r="9"/>`;
  return `<svg class="sketch" viewBox="0 0 220 74" role="img" aria-label="The road cut across"><rect class="fp" x="12" y="48" width="196" height="7"/><rect class="rd" x="${12 + foot * k}" y="50" width="${tar * k}" height="5"/>${tree(12 + (foot * k) / 2)}${tree(208 - (foot * k) / 2)}${car(110 - tar * k * 0.24, 1)}${car(110 + tar * k * 0.24, -1)}<text x="110" y="70" text-anchor="middle">${len(tar)} for cars, ${len(foot)} footpath each side</text></svg><div class="two2"><span><b>${len(r.width)}</b><i>wide</i></span><span><b>${homes || 'None'}</b><i>${homes === 1 ? 'plot opens on it' : 'plots open on it'}</i></span></div>`;
}

/* ---------- the whole plan ---------- */
const GREEN = ['park', 'kids', 'sports'], TOLD = [['p', 'Plots', (s) => s.plots], ['r', 'Roads', (s) => s.roads], ['g', 'Gardens', (s) => s.open]];
/** the plan told by its own picture: three colours, and how much of the land each one takes */
export function planFacts(l) {
  const s = l.stats, b = bbox([l.site.outer]), m = Math.max(b.w, b.h) * 0.012, way2 = (g) => [g.outer, ...(g.holes || [])].map((r) => `M${r.map((p) => `${p[0].toFixed(1)},${(-p[1]).toFixed(1)}`).join('L')}Z`).join(''), c = l.compliance;
  const part = (k, list) => `<path class="${k}" d="${list.map(way2).join('')}"/>`;
  return `<div class="told" data-lit=""><svg viewBox="${b.minx - m} ${-b.maxy - m} ${b.w + 2 * m} ${b.h + 2 * m}" role="img" aria-label="The plan in three colours"><path class="f" d="${way2(l.site)}"/>${part('r', l.roads.map((r) => r.polygon))}${part('g', [...l.greens.map((g) => g.polygon), ...l.amenities.filter((a) => GREEN.includes(a.kind)).map((a) => a.polygon)])}${part('p', l.plots)}</svg>
    <p class="say"><b>${l.plots.length} plots</b> of about <b>${area(s.avgPlotArea)}</b>, on <b>${(s.siteArea / 4046.8564).toFixed(2)} acre</b></p>
    <div class="shares">${TOLD.map(([k, t, v]) => `<button data-do="lit" data-v="${k}" aria-pressed="false"><i class="${k}"></i><b>${pct(v(s.pct))}</b><span>${t}</span></button>`).join('')}</div>
    ${c ? `<button class="rule ${c.failed ? 'no' : ''}" data-do="rules">${ic(c.failed ? 'alert' : 'check', 20)}<b>${c.failed ? `${c.failed} state ${c.failed === 1 ? 'rule' : 'rules'} broken` : 'No state rule is broken'}</b>${ic('right', 16)}</button>` : ''}</div>`;
}
export { centre, plotNo };
