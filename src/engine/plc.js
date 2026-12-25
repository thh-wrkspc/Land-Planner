// Prime location charges (PLC): which plots sit in a better place, and how much extra they usually carry.
// Pure geometry on a finished layout. The default rates are market practice, not a rule (docs/rules.md); the brief can change them.
import { inPolys, polyArea, polysBBox } from './geometry.js';
import { trueBearing } from './vastu.js';

export const PLC_DEFAULTS = { corner: 10, park: 5, road: 10, roadFrom: 18, east: 5, cap: 15 };
export const PLC_LABELS = { corner: 'Corner', park: 'Garden, play area or temple', road: 'Main road', east: 'East / north-east' };

/** the brief's rates over the defaults; anything that is not a sensible number is ignored */
export function plcRates(brief) {
  const r = { ...PLC_DEFAULTS };
  for (const k of Object.keys(r)) { const v = brief?.plc?.[k]; if (v !== null && v !== '' && Number.isFinite(+v) && +v >= 0 && +v <= (k === 'roadFrom' ? 60 : 50)) r[k] = +v; }
  return r;
}

/** points just outside every edge of a plot ring (whichever way the ring runs) */
function outside(ring, d) {
  let a = 0; for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; }
  const s = a >= 0 ? 1 : -1, out = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length], dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy); if (l < 1.5) continue;
    for (const t of [0.25, 0.5, 0.75]) out.push([p[0] + dx * t + s * dy / l * d, p[1] + dy * t - s * dx / l * d]);
  }
  return out;
}
/** points straight out from the front of a plot, over its road: a garden there is what the house looks at */
function across(p) {
  if (p.frontEdge?.length !== 2) return [];
  const [a, b] = p.frontEdge, m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], c = p.outer.reduce((t, q) => [t[0] + q[0] / p.outer.length, t[1] + q[1] / p.outer.length], [0, 0]);
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, side = (m[0] - c[0]) * dy - (m[1] - c[1]) * dx >= 0 ? 1 : -1;
  return [10, 14].map((d) => [m[0] + side * dy / l * d, m[1] - side * dx / l * d]);
}
const boxed = (polys) => polys.map((p) => ({ p, b: polysBBox([p]) }));
const hit = (pts, set) => pts.some(([x, y]) => set.some(({ p, b }) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && inPolys([x, y], [p])));

/** Writes plot.plc = { pct, tags } on every plot and L.plc = the summary. Safe to call again (after an edit, or with other rates). */
export function applyPlc(L, brief) {
  const rates = plcRates(brief), north = brief?.northConfirmed ? +brief.northDeg || 0 : null;
  const parks = boxed((L.amenities || []).filter((a) => a.kind === 'park' || a.kind === 'kids' || a.kind === 'temple').map((a) => a.polygon));
  // the premium road: a really wide one, or the colony's entrance road when it is wider than the other streets
  const roads = L.roads || [], narrowest = Math.min(...roads.map((r) => r.width), Infinity);
  const main = boxed(roads.filter((r) => r.width >= rates.roadFrom || (r.kind === 'main' && r.width > narrowest + 0.5)).map((r) => r.polygon));
  const counts = { corner: 0, park: 0, road: 0, east: 0 };
  let premium = 0, area = 0, weighted = 0;
  for (const p of L.plots) {
    const pts = outside(p.outer, 0.8), tags = [];
    if (p.corner) tags.push('corner');
    p.onPark = !!parks.length && (hit(pts, parks) || hit(across(p), parks)); // beside a garden, a play area or the temple (front, side or back), or facing one over the road (the plot list and the park view read this too)
    if (p.onPark) tags.push('park');
    if (main.length && hit(pts, main)) tags.push('road');
    if (north !== null && p.frontEdge?.length === 2) {
      const c = p.outer.reduce((t, q) => [t[0] + q[0] / p.outer.length, t[1] + q[1] / p.outer.length], [0, 0]), [a, b] = p.frontEdge;
      const deg = trueBearing([(a[0] + b[0]) / 2 - c[0], (a[1] + b[1]) / 2 - c[1]], north);
      if (deg >= 22.5 && deg < 112.5) tags.push('east');
    }
    const pct = Math.min(rates.cap, tags.reduce((t, k) => t + rates[k], 0)), m2 = p.area || polyArea({ outer: p.outer });
    p.plc = { pct, tags };
    for (const k of tags) counts[k]++;
    if (pct > 0) premium++;
    area += m2; weighted += m2 * pct;
  }
  L.plc = { rates, counts, premium, avgPct: area ? +(weighted / area).toFixed(2) : 0 };
  return L;
}

/** the layout's PLC summary, worked out now when the layout has none or was made with other rates */
export function plcFor(L, brief) {
  const r = plcRates(brief);
  if (!L.plc || Object.keys(r).some((k) => L.plc.rates?.[k] !== r[k]) || L.plots.some((p) => !p.plc)) applyPlc(L, brief);
  return L.plc;
}
