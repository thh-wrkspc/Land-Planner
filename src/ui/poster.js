// Finished pictures of a colony: drawn anew in a hidden 3D view, never a copy of the screen. The poster (PNG) and the pictures of the brochure come from here.
import { mountViewer } from './adapters.js';
import { poleOfInaccessibility } from '../render3d/labels.js';
import { lineUp } from '../io/brochure.js';
import { facilityName, area, isService, distToRing } from './words.js';
import { len, way } from './facts.js';
import { massFrame } from '../render3d/masses.js';

const PAPER = '#f6f5f3', INK = '#1c1b1f', DIM = '#6b6870', GO = '#7b1e3a', FACE = 'Inter, "Segoe UI", system-ui, sans-serif';
const rest = (ms) => new Promise((r) => setTimeout(r, ms));
const centre = (o) => { let a = 0, x = 0, y = 0; o.forEach((p, i) => { const q = o[(i + 1) % o.length], k = p[0] * q[1] - q[0] * p[1]; a += k; x += (p[0] + q[0]) * k; y += (p[1] + q[1]) * k; }); return Math.abs(a) < 1e-6 ? o[0] : [x / 3 / a, y / 3 / a]; };

/** a hidden 3D view for a few pictures; the graphics memory goes back afterwards */
async function studio(l, w, h, work) {
  const box = document.createElement('div'); box.style.cssText = `position:fixed;left:-9999px;top:0;width:${w}px;height:${h}px`; box.setAttribute('aria-hidden', 'true'); document.body.append(box); let v;
  try { v = await mountViewer(box, { theme: 'day', labels: false, northArrow: false, shadowSize: 4096, surroundings: true, paper: { day: PAPER, night: '#131215' } }); v.setLayout(l); v.resize(); await rest(80); return await work(v, box); } finally { v?.dispose(); box.remove(); }
}
/** the colony as large as the picture allows: `room` = the free part of the box, as shares of its width and height */
function fill(v, l, box, room) {
  const { camera, controls } = v.three; controls.minDistance = 4;
  const seen = () => { const r = box.getBoundingClientRect(), q = l.site.outer.flatMap((p) => [v.screenOf(p[0], p[1], 0), v.screenOf(p[0], p[1], 9)]).filter(Boolean), xs = q.map((p) => p[0] - r.left), ys = q.map((p) => p[1] - r.top); return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), w: r.width, h: r.height }; };
  for (let i = 0; i < 6; i++) {
    const b = seen(), k = Math.max((b.x1 - b.x0) / (b.w * (room.x1 - room.x0)), (b.y1 - b.y0) / (b.h * (room.y1 - room.y0))), off = camera.position.clone().sub(controls.target); camera.position.copy(controls.target).add(off.multiplyScalar(k)); controls.update(); camera.updateMatrixWorld();
    const c = seen(), dx = (c.x0 + c.x1) / 2 - (c.w * (room.x0 + room.x1)) / 2, dy = (c.y0 + c.y1) / 2 - (c.h * (room.y0 + room.y1)) / 2, t = controls.target, o = v.screenOf(t.x, -t.z), a = v.screenOf(t.x + 5, -t.z), n = v.screenOf(t.x, -t.z + 5); if (!o || !a || !n) break;
    const ax = (a[0] - o[0]) / 5, ay = (a[1] - o[1]) / 5, nx = (n[0] - o[0]) / 5, ny = (n[1] - o[1]) / 5, det = ax * ny - nx * ay; if (Math.abs(det) < 1e-9) break;
    const mx = (dx * ny - nx * dy) / det, my = (ax * dy - dx * ay) / det; t.x += mx; t.z -= my; camera.position.x += mx; camera.position.z -= my; controls.update(); camera.updateMatrixWorld();
  }
}
/** a step nearer to one place, seen from the same side as the whole colony */
function near(v, c, r, tilt = 0.62, turn = 0, from = null) {
  const { camera, controls } = v.three, d = r / Math.tan((camera.fov * Math.PI) / 360), a = (from ?? Math.atan2(camera.position.z - controls.target.z, camera.position.x - controls.target.x)) + turn;
  controls.minDistance = 4; controls.target.set(c[0], 2, -c[1]); camera.position.set(c[0] + Math.cos(a) * Math.cos(tilt) * d, 2 + Math.sin(tilt) * d, -c[1] + Math.sin(a) * Math.cos(tilt) * d); controls.update();
}
const SAY = { park: ['Garden', 'Open green space for every family'], temple: ['Temple', 'A quiet corner for every morning'], clubhouse: ['Clubhouse', 'Hall, gym and meeting place'], sports: ['Sports', 'Games within a short walk'], kids: ['Play area', 'Swings, slides and sand'], commercial: ['Shops', 'Daily shopping without leaving'], community: ['Community hall', 'Room for weddings and festivals'], custom: ['', 'Made for the families here'] }, MANY = { park: 'gardens', kids: 'play areas', commercial: 'shop blocks', sports: 'courts' };
/** the places a buyer wants to see, most telling first */
export function sights(l) {
  const out = [], g = (l.site.gates || []).find((x) => x.primary) || l.site.gates?.[0], inn = g?.normal || [0, 1]; if (g) out.push({ title: 'Main gate', text: 'The entrance to the colony', figs: [[len(g.width || 0), 'wide entry road'], ...(l.site.gates.length > 1 ? [[String(l.site.gates.length), 'gates in all']] : []), [String(l.plots.length), 'plots inside']], c: [g.xy[0] + inn[0] * 10, g.xy[1] + inn[1] * 10], at: g.xy, r: 30, front: Math.atan2(inn[1], -inn[0]) });
  const told = (a) => { const same = l.amenities.filter((x) => x.kind === a.kind).length, close = l.plots.filter((p) => distToRing(centre(p.outer), a.polygon.outer) < 100).length; return [[area(a.area), same > 1 && MANY[a.kind] ? 'the largest one' : 'of land'], ...(close ? [[String(close), `plots within ${way(100)}`]] : []), ...(same > 1 && MANY[a.kind] ? [[String(same), `${MANY[a.kind]} in all`]] : [])]; };
  for (const k of ['park', 'clubhouse', 'temple', 'sports', 'kids', 'commercial', 'community', 'custom']) { const a = l.amenities.filter((x) => x.kind === k).sort((p, q) => q.area - p.area)[0]; if (!a) continue; if (['clubhouse', 'commercial', 'community', 'custom'].includes(k)) { const f = massFrame(a); out.push({ title: k === 'custom' ? facilityName(a) : SAY[k][0], text: SAY[k][1], figs: told(a), c: f.c, at: f.c, r: Math.max(15, Math.min(40, f.a * 0.95)), tilt: 0.7 }); continue; } const m = poleOfInaccessibility(a.polygon, 0.5), c = [m[0], m[1]], big = Math.sqrt(a.area); out.push({ title: k === 'sports' || k === 'park' ? (facilityName(a).length < 24 ? facilityName(a).replace(/\s+\d+$/, '') : SAY[k][0]) : SAY[k][0], text: SAY[k][1], figs: told(a), c, at: c, r: Math.max(20, Math.min(58, big * 0.95), a.area < 1500 ? Math.min(40, 0.8 * Math.max(...a.polygon.outer.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1])))) : 0), tilt: a.area < 1500 ? 0.88 : 0.62 }); }
  return out;
}
const jpeg = async (c, q = 0.9) => ({ w: c.width, h: c.height, data: new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/jpeg', q))).arrayBuffer()) });

/** the picture runs out into one colour at its top (first share) and bottom (second share), so that words and small pictures stand on calm ground */
function wash(c, tone, up, down) {
  const x = c.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); for (const [a, b] of [[0, up * c.height], [c.height, (1 - down) * c.height]]) { if (a === b) continue; const g = x.createLinearGradient(0, a, 0, b); g.addColorStop(0, tone); g.addColorStop(0.55, tone + 'd9'); g.addColorStop(1, tone + '00'); x.fillStyle = g; x.fillRect(0, Math.min(a, b), c.width, Math.abs(b - a)); } return c;
}
/** a plot of every size that shows it best: well formed, inside a row. With one or two sizes also a corner plot and one beside a garden */
function samples(l) {
  const out = l.stats.byType.filter((t) => t.achieved).map((t) => { const p = l.plots.filter((x) => x.typeId === t.typeId).sort((a, b) => (a.outer.length - b.outer.length) || (!!a.corner - !!b.corner))[0]; return p && { typeId: t.typeId, p }; }).filter(Boolean).slice(0, 6), has = (p) => out.some((o) => o.p === p);
  if (out.length < 3) for (const [note, fits] of [['Corner plot', (p) => p.corner], ['Beside a garden', (p) => p.onPark && !p.corner]]) { const p = l.plots.filter((x) => fits(x) && !has(x)).sort((a, b) => a.outer.length - b.outer.length)[0]; if (p) out.push({ typeId: p.typeId, p, note }); }
  return out;
}
/** every picture of the brochure, taken in one go: from the air, the same with the spots of its close looks, the places, two large views, a home on each plot size, and the evening */
export const brochurePictures = (l) => studio(l, 1260, 697, async (v, box) => {
  const size = async (w, h) => { box.style.width = `${w}px`; box.style.height = `${h}px`; v.resize(); v.setView('iso', true); await rest(30); }, clear = () => v.setInsets({ left: 0, right: 0, top: 0, bottom: 0 }), all = sights(l), shot = async (long, q) => jpeg(v.picture(long, true), q);
  clear(); v.setView('iso', true); await rest(60); fill(v, l, box, { x0: 0.1, x1: 0.9, y0: 0.1, y1: 0.93 }); await rest(40); const hero = await shot(2800, 0.88);
  await size(1260, 891); fill(v, l, box, { x0: 0.08, x1: 0.92, y0: 0.17, y1: 0.66 }); await rest(40);
  const r = box.getBoundingClientRect(), looks = all.slice(0, 9), spots = looks.map((s) => { const q = v.screenOf(s.at[0], s.at[1], 3); return q && [(q[0] - r.left) / r.width, (q[1] - r.top) / r.height]; }), air = { img: await jpeg(wash(v.picture(2800, true), PAPER, 0.18, 0.3), 0.88), spots };
  await size(900, 640); const shots = []; for (const s of looks) { near(v, s.c, s.r * (looks.indexOf(s) > 4 ? 1.35 : 1), s.tilt || 0.5, s.front == null ? 0 : -0.4, s.front ?? null); await rest(30); shots.push({ ...s, img: await shot(1400) }); }
  await size(640, 640); const rounds = []; for (const s of looks.slice(0, 5)) { near(v, s.c, s.r, s.tilt); await rest(30); rounds.push(await shot(700)); }
  await size(1260, 697); const wide = [];
  for (const [s, k, tilt, turn, text] of [[all.find((x) => x.title === 'Main gate'), 1, 0.46, 0.35, 'Wide, green and easy to find'], [l.amenities.filter((a) => a.kind === 'park').sort((a, b) => b.area - a.area).map((a) => { const m = poleOfInaccessibility(a.polygon, 0.5); return { title: 'The garden', figs: all.find((x) => x.c && Math.hypot(x.c[0] - m[0], x.c[1] - m[1]) < 1)?.figs, c: [m[0], m[1]], r: Math.max(24, Math.min(60, Math.sqrt(a.area) * 0.8)) }; })[0], 1, 0.4, -0.6, 'Open green space, with homes all around it']]) { if (!s) continue; v.setView('iso', true); near(v, s.c, s.r * k, tilt, turn, s.front ?? null); await rest(40); wide.push({ title: s.title, text, figs: s.figs, img: await shot(2600, 0.88) }); }
  await size(760, 560); const homes = []; for (const { typeId, p, note } of samples(l)) { const m = centre(p.outer), f = p.frontEdge, d = [(f[0][0] + f[1][0]) / 2 - m[0], (f[0][1] + f[1][1]) / 2 - m[1]]; near(v, m, 1.5 * Math.max(...p.outer.map((q) => Math.hypot(q[0] - m[0], q[1] - m[1]))) + 3, 0.42, 0.45, Math.atan2(-d[1], d[0])); await rest(30); homes.push({ typeId, note, img: await shot(1100) }); }
  v.setTheme('night'); await size(1260, 891); fill(v, l, box, { x0: 0.06, x1: 0.94, y0: 0.1, y1: 0.74 }); await rest(60); const night = await jpeg(wash(v.picture(2600, true), '#131215', 0, 0.36), 0.88);
  return { hero, air: { ...air, looks: looks.slice(0, 5).map((s, i) => ({ title: s.title, spot: spots[i], img: rounds[i] })) }, shots, wide, homes, night };
});

/** the poster: name, the colony from the air with its town fading away, close looks joined to their places, and the few figures that matter */
export async function poster(l, { name, northDeg = null }) {
  const W = 2400, H = 3000, iw = 2400, ih = 1660, top = 400, k = 2; await document.fonts?.ready;
  const { pic, spots, looks, north } = await studio(l, iw / k, ih / k, async (v, box) => {
    v.setInsets({ left: 0, right: 0, top: 0, bottom: 0 }); v.setView('iso', true); await rest(80); fill(v, l, box, { x0: 0.07, x1: 0.93, y0: 0.08, y1: 0.76 }); await rest(40);
    const r = box.getBoundingClientRect(), all = sights(l).slice(0, 4), spots = all.map((s) => { const p = v.screenOf(s.at[0], s.at[1], 3); return p && [(p[0] - r.left) * k, (p[1] - r.top) * k + top]; }), pic = v.picture(iw, true), looks = [];
    let north = null; if (northDeg != null) { const c = centre(l.site.outer), t = (-northDeg * Math.PI) / 180, p = v.screenOf(c[0], c[1]), q = v.screenOf(c[0] + Math.sin(t) * 30, c[1] + Math.cos(t) * 30); if (p && q) north = Math.atan2(q[0] - p[0], p[1] - q[1]); }
    v.setInsets({ left: 0, right: 0, top: 0, bottom: 0 }); box.style.width = box.style.height = '640px'; v.resize(); v.setView('iso', true); await rest(40);
    for (const s of all) { near(v, s.c, s.r, s.tilt); await rest(40); looks.push({ ...s, img: v.picture(900, true) }); }
    return { pic, spots, looks, north };
  });
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'), text = (s, px, py, size, o = {}) => { x.font = `${o.w || 400} ${size}px ${FACE}`; x.fillStyle = o.c || INK; x.textAlign = o.a || 'left'; x.letterSpacing = `${(o.t || 0) * size}px`; x.fillText(s, px, py); }, widthOf = (s, size, w) => { x.font = `${w} ${size}px ${FACE}`; x.letterSpacing = '0px'; return x.measureText(s).width; };
  x.fillStyle = PAPER; x.fillRect(0, 0, W, H); x.imageSmoothingQuality = 'high'; x.drawImage(pic, 0, top, iw, ih);
  const veil = (x0, y0, x1, y1, a, b, w, h) => { const g = x.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, PAPER); g.addColorStop(1, PAPER + '00'); x.fillStyle = g; x.fillRect(a, b, w, h); };       // the town runs out into the paper on all four sides
  veil(0, top, 0, top + 300, 0, top, W, 300); veil(0, top + ih, 0, top + ih - 520, 0, top + ih - 520, W, 520); veil(0, 0, 170, 0, 0, top, 170, ih); veil(W, 0, W - 170, 0, W - 170, top, 170, ih);
  const M = 130, size = Math.min(150, (150 * (W - 2 * M - 220)) / widthOf(name, 150, 700)); text(name, M - 6, 250, size, { w: 700, t: -0.03 }); text(l.name, M, 340, 58, { c: DIM });
  if (north != null) { x.save(); x.translate(W - M - 50, 205); const p = north; x.rotate(p); x.beginPath(); x.moveTo(0, -78); x.lineTo(34, 40); x.lineTo(0, 16); x.lineTo(-34, 40); x.closePath(); x.fillStyle = GO; x.fill(); x.restore(); const nx = W - M - 50 + Math.sin(p) * 112, ny = 205 - Math.cos(p) * 112; text('N', nx, ny + 16, 46, { w: 700, a: 'center' }); }
  // close looks, in the order that keeps their lines apart
  const R = 226, y = 2170, set = looks.map((s, i) => ({ ...s, spot: spots[i] })), step = (W - 2 * M - 2 * R) / Math.max(1, set.length - 1), X = (i) => (set.length === 1 ? W / 2 : M + R + i * step), order = lineUp(set.map((s, i) => s.spot || [X(i), y]), set.map((_, i) => X(i)), y - R - 130).map((k) => set[k]);
  order.forEach((s, i) => { if (!s.spot) return; const [a, b] = s.spot, cx = X(i); for (const [col, w] of [['#ffffff', 11], [GO, 5]]) { x.strokeStyle = col; x.lineWidth = w; x.lineJoin = 'round'; x.beginPath(); x.moveTo(a, b); x.lineTo(cx, Math.max(b + 60, y - R - 130)); x.lineTo(cx, y - R); x.stroke(); } x.beginPath(); x.arc(a, b, 17, 0, 7); x.fillStyle = '#fff'; x.fill(); x.beginPath(); x.arc(a, b, 11, 0, 7); x.fillStyle = GO; x.fill(); });
  order.forEach((s, i) => { const cx = X(i); x.save(); x.beginPath(); x.arc(cx, y, R, 0, 7); x.fillStyle = '#fff'; x.shadowColor = '#1c1b1f40'; x.shadowBlur = 40; x.shadowOffsetY = 12; x.fill(); x.shadowColor = 'transparent'; x.clip(); x.drawImage(s.img, cx - R, y - R, 2 * R, 2 * R); x.restore(); x.beginPath(); x.arc(cx, y, R, 0, 7); x.lineWidth = 12; x.strokeStyle = '#fff'; x.stroke(); text(s.title, cx, y + R + 76, 46, { w: 620, a: 'center' }); });
  const st = l.stats, n = l.site.gates?.length || 1, fig = [[String(l.plots.length), 'plots'], [(st.siteArea / 4046.8564).toFixed(2), 'acres'], [area(st.avgPlotArea), 'average plot'], [`${Math.round(st.pct.open)}%`, 'gardens and play'], [String(n), n === 1 ? 'gate' : 'gates']];
  const big = 88, ws = fig.map(([a, b]) => Math.max(widthOf(a, big, 700), widthOf(b, 40, 400))), gap = (W - 2 * M - ws.reduce((a, b) => a + b, 0)) / (fig.length - 1); let fx = M; x.fillStyle = '#ddd8d5'; x.fillRect(M, 2590, W - 2 * M, 3);
  fig.forEach(([a, b], i) => { text(a, fx, 2742, big, { w: 700, t: -0.02, c: i ? INK : GO }); text(b, fx, 2810, 40, { c: DIM }); fx += ws[i] + gap; });
  const kinds = [...new Set(l.amenities.filter((a) => !isService(a) && a.kind !== 'plaza' && !a.partOf).map((a) => facilityName(a).replace(/\s+\d+$/, '').replace(/^Garden .*/, 'Garden')))]; let line = ''; for (const t of kinds) { const nx = line ? `${line},  ${t}` : t; if (widthOf(nx, 40, 400) > W - 2 * M) break; line = nx; } text(line, M, 2918, 40, { c: DIM });
  return c;
}
