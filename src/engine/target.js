// A typed plot count is met exactly. The row engine fits as many plots as the land takes; the ones beyond the
// count are given to the gardens: first the plots beside a garden (so it grows), otherwise a compact group at the
// far end from the gate. No road, amenity or remaining plot moves.
import { polyArea, union, offset, interArea, ringCentroid, bbox } from './geometry.js';

const R = (v, n = 1) => +v.toFixed(n);
const near = (a, b) => a[0] <= b[2] + 0.8 && b[0] <= a[2] + 0.8 && a[1] <= b[3] + 0.8 && b[1] <= a[3] + 0.8;
const centre = (ring) => ringCentroid(ring);

export function trimToTarget(L, target) {
  const extra = L.plots.length - (target | 0);
  if (!(target > 0) || extra <= 0) return 0;
  const plots = L.plots, n = plots.length;
  const parks = L.amenities.filter((a) => a.kind === 'park');
  const boxes = plots.map((p) => bbox(p.outer)), fat = plots.map((p) => offset([{ outer: p.outer, holes: [] }], 0.5));
  const touches = (i, poly, box) => near(boxes[i], box) && interArea(fat[i], [poly]) > 0.6;
  const beside = plots.map(() => []);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (near(boxes[i], boxes[j]) && interArea(fat[i], [{ outer: plots[j].outer, holes: [] }]) > 0.6) { beside[i].push(j); beside[j].push(i); }
  const parkBox = parks.map((a) => bbox(a.polygon.outer));
  const score = plots.map((p, i) => (parks.some((a, k) => touches(i, a.polygon, parkBox[k])) ? 2 : 0));
  const gate = L.site.entry?.xy || L.site.gates?.[0]?.xy || centre(L.site.outer);
  const mid = plots.map((p) => centre(p.outer)), fromGate = mid.map((c) => Math.hypot(c[0] - gate[0], c[1] - gate[1]));
  const out = new Set();
  while (out.size < extra) {
    let best = -1;
    for (let i = 0; i < n; i++) if (!out.has(i) && (best < 0 || score[i] > score[best] || (score[i] === score[best] && fromGate[i] > fromGate[best]))) best = i;
    out.add(best);
    for (const j of beside[best]) score[j] += 1;
  }

  // the freed plots, joined into pieces (a hair of overlap closes the shared edges)
  const freed = union(offset([...out].map((i) => ({ outer: plots[i].outer, holes: [] })), 0.3).map((p) => ({ outer: p.outer, holes: p.holes || [] })));
  const pieces = offset(freed, -0.3).filter((p) => polyArea(p) > 20);
  let nr = L.amenities.reduce((m, a) => Math.max(m, +(/^Garden (\d+)$/.exec(a.name)?.[1] || 0)), 0);
  for (const piece of pieces) {
    const box = bbox(piece.outer);
    const host = parks.find((a) => near(bbox(a.polygon.outer), box) && interArea(offset([piece], 0.8), [a.polygon]) > 0.6);
    if (host) {
      const joined = union(offset([host.polygon, piece], 0.4)), whole = offset(joined, -0.4).sort((a, b) => polyArea(b) - polyArea(a));
      // only when the two really become one piece; a garden touching at a corner stays its own garden
      if (whole.length === 1) { host.polygon = { outer: whole[0].outer.map((q) => [R(q[0], 2), R(q[1], 2)]), holes: (whole[0].holes || []).map((h) => h.map((q) => [R(q[0], 2), R(q[1], 2)])) }; host.area = R(polyArea(host.polygon)); host.anchor = centre(host.polygon.outer).map((v) => R(v)); continue; }
    }
    nr++;
    L.amenities.push({ id: 'park-t' + nr, kind: 'park', name: 'Garden ' + nr, polygon: { outer: piece.outer.map((q) => [R(q[0], 2), R(q[1], 2)]), holes: (piece.holes || []).map((h) => h.map((q) => [R(q[0], 2), R(q[1], 2)])) }, area: R(polyArea(piece)), anchor: centre(piece.outer).map((v) => R(v)), pocket: true });
  }
  L.plots = plots.filter((_, i) => !out.has(i));
  L.plots.forEach((p, i) => { if (/^P-\d+$/.test(p.id)) p.id = 'P-' + String(i + 1).padStart(3, '0'); });
  L.warnings = [...(L.warnings || []), `${out.size} plots more than the ${target} asked for fitted; their land is garden now.`];
  return out.size;
}
