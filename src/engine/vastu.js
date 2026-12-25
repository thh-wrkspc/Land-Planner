// North angle + Vastu-style counts (docs/north.md). Common-practice guidance, NOT a Vastu certificate.
// Convention: brief.northDeg = compass bearing of the drawing's +Y axis (0 = drawing up is true north; 358 = about 2 degrees west of north).
import { polyArea, inPolys, inPoly, ringCentroid, minAreaRectAngle, rotPoly, bbox } from './geometry.js';

const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const DISCLAIMER = 'Common-practice guidance, not a Vastu certificate.';
const norm = d => ((d % 360) + 360) % 360;
const dir8 = deg => DIRS[Math.round(norm(deg) / 45) % 8];
/** Compass bearing (true) of a drawing-space vector, given the north angle. */
export const trueBearing = (v, northDeg = 0) => norm(90 - Math.atan2(v[1], v[0]) * 180 / Math.PI + northDeg);
export const trueDir = (v, northDeg = 0) => dir8(trueBearing(v, northDeg));

/** Recompute every plot's facing (and the gate direction) from the real north. */
export function applyNorth(L, northDeg = 0) {
  for (const p of L.plots) {
    if (!p.frontEdge || p.frontEdge.length < 2) continue;
    const c = ringCentroid(p.outer), m = [(p.frontEdge[0][0] + p.frontEdge[1][0]) / 2, (p.frontEdge[0][1] + p.frontEdge[1][1]) / 2];
    const v = [m[0] - c[0], m[1] - c[1]]; if (!v[0] && !v[1]) continue;
    p.facingDeg = Math.round(trueBearing(v, northDeg)); p.facing = dir8(p.facingDeg);
  }
  L.site.northDeg = northDeg;
  const sc = ringCentroid(L.site.outer);
  for (const g of L.site.gates || []) g.compass = trueDir([g.xy[0] - sc[0], g.xy[1] - sc[1]], northDeg);
  return L;
}

const rectRatio = p => { const th = -minAreaRectAngle(p.outer), b = bbox(rotPoly({ outer: p.outer, holes: [] }, th).outer); return polyArea({ outer: p.outer }) / Math.max(1e-6, (b[2] - b[0]) * (b[3] - b[1])); };

export function vastuReport(L, brief) {
  const north = brief.northDeg || 0, n = L.plots.length || 1;
  const roads = L.roads.map(r => r.polygon), temples = L.amenities.filter(a => a.kind === 'temple').map(a => a.polygon);
  let good = 0, rect = 0, roadEnd = 0, templeFace = 0, ne = 0;
  for (const p of L.plots) {
    if (['N', 'NE', 'E'].includes(p.facing)) good++;
    if (p.facing === 'NE') ne++;
    if (p.outer.length === 4 ? rectRatio(p) >= 0.97 : false) rect++;
    if (!p.frontEdge) continue;
    const c = ringCentroid(p.outer), m = [(p.frontEdge[0][0] + p.frontEdge[1][0]) / 2, (p.frontEdge[0][1] + p.frontEdge[1][1]) / 2];
    let v = [m[0] - c[0], m[1] - c[1]]; const l = Math.hypot(v[0], v[1]) || 1; v = [v[0] / l, v[1] / l];
    let run = 0, hitT = false;
    for (let s = 1; s <= 30; s++) { const q = [m[0] + v[0] * (s * 1.5 + 0.3), m[1] + v[1] * (s * 1.5 + 0.3)];
      if (s * 1.5 <= 30 && temples.length && temples.some(t => inPoly(q, t))) hitT = true;
      if (inPolys(q, roads)) run += 1.5; else if (run) break; else if (s > 3) break; }
    if (run >= 24) roadEnd++; if (hitT) templeFace++;
  }
  const pc = x => Math.round(x / n * 100);
  const g = (L.site.gates || []).find(x => x.primary) || (L.site.gates || [])[0];
  const items = [
    { id: 'facing', label: 'Plots facing N, NE or E', value: pc(good) + ' %', note: `${good} of ${L.plots.length}; with plots on both sides of a street about 50 % is the most possible` },
    { id: 'shape', label: 'Plain rectangular plots', value: pc(rect) + ' %', note: 'square / rectangle preferred; cut or L-shaped avoided' },
    { id: 'road-end', label: 'Plots with a road ending at their front', value: String(roadEnd), note: 'a road should end at a park, amenity or gate, not at a plot front' },
    { id: 'temple', label: 'Plots whose front faces the temple (within 45 m)', value: String(templeFace), note: 'a house gate should not face a temple' },
    { id: 'gate', label: 'Main gate direction', value: g?.compass || '–', note: 'N, NE or E preferred' },
    ...[['temple', 'Temple direction', 'north-east preferred'], ['utility', 'STP direction', 'north-west preferred'], ['substation', 'Substation directions', 'one in the south-east preferred; the others are spread over the colony']]
      .filter(([kind]) => L.amenities.some(a => a.kind === kind))
      .map(([kind, label, note]) => ({ id: kind + '-dir', label, note, value: [...new Set(L.amenities.filter(a => a.kind === kind).map(a => { const c = ringCentroid(a.polygon.outer), sc = ringCentroid(L.site.outer); return trueDir([c[0] - sc[0], c[1] - sc[1]], north); }))].join(', ') })),
  ];
  return { northDeg: north, northConfirmed: !!brief.northConfirmed, goodFacingPct: pc(good), rectPct: pc(rect), roadEndPlots: roadEnd, templeFacingPlots: templeFace, neCornerPlots: ne, gate: g?.compass || null, items, disclaimer: DISCLAIMER };
}

/** Finish a layout: facing from real north, then the Vastu-style counts. */
export function finishVastu(L, brief) {
  applyNorth(L, brief.northDeg || 0);
  L.facts = { ...(L.facts || {}), vastu: vastuReport(L, brief) };
  return L;
}

/** North angle from one site edge: p1 -> p2 are two drawing points (metres) and ll1 -> ll2 the same two points as [lat, lng] read off a map.
 *  Returns { northDeg, drawingLen, mapLen, lenOk } or null. Needs no map service: the two coordinate pairs are copied from Google Maps (right click on the map). */
export function northFromEdge(p1, p2, ll1, ll2) {
  const vx = p2[0] - p1[0], vy = p2[1] - p1[1], dl = Math.hypot(vx, vy); if (!(dl > 1)) return null;
  const rad = Math.PI / 180, la1 = ll1[0] * rad, la2 = ll2[0] * rad, dLng = (ll2[1] - ll1[1]) * rad;
  const east = dLng * Math.cos((la1 + la2) / 2) * 6371000, nth = (la2 - la1) * 6371000, ml = Math.hypot(east, nth); if (!(ml > 1)) return null;
  const tb = norm(Math.atan2(east, nth) / rad);
  return { northDeg: Math.round(norm(tb - trueBearing([vx, vy], 0)) * 10) / 10, drawingLen: dl, mapLen: ml, lenOk: Math.abs(ml - dl) / dl < 0.12 };
}
/** Parse "26.9124, 75.7873" (what Google Maps copies) or a Maps link with @lat,lng. */
export function parseLatLng(s) {
  const m = String(s || '').match(/(-?\d{1,3}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)/); if (!m) return null;
  const a = +m[1], b = +m[2]; return Math.abs(a) <= 90 && Math.abs(b) <= 180 ? [a, b] : null;
}
