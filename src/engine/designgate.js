// Design gate: the defects the team has reported more than once, checked on EVERY variant after generation (and by scripts/design-check.mjs).
// A variant that fails is ranked below clean ones and carries the reasons in facts.designGate; nothing here changes a layout.
import { polyArea, ringCentroid, bbox, offset, interArea, inPoly, union } from './geometry.js';

export const GATE_LIMITS = { bigLeftover: 1500, stripMin: 900, templeFromGate: 0.7, serviceFromTemple: 75, serviceContact: 0.55, roadTouch: 14 };

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mapRoads = L => (L.roads || []).map(r => r.polygon).filter(Boolean);

/** amenity kinds the brief asks for that the layout does not have at all */
export const missingKinds = (L, brief) => [...new Set((brief.amenities || []).filter(a => a.area || a.pct || a.count).map(a => a.kind))].filter(k => !(L.amenities || []).some(x => x.kind === k));

export function designGate(L, brief) {
  const LIM = GATE_LIMITS, issues = [], site = L.site, siteC = ringCentroid(site.outer);
  // 0. what was asked for is there: more plots never make up for a temple or an STP that was left out
  for (const k of missingKinds(L, brief)) issues.push({ id: 'amenity-missing', text: `Asked for but not placed: ${brief.amenities.find(a => a.kind === k).name || k}` });
  const roadPolys = mapRoads(L), roadsU = roadPolys.length ? union(roadPolys.map(p => ({ outer: p.outer, holes: p.holes || [] }))) : [];
  const touchRoad = (poly, d = 0.9) => roadsU.length ? interArea(offset([poly], d), roadsU) / d : 0; // approx metres of frontage on a road
  // 1. no big loose land: one leftover piece or plantation strip over 1,500 m2 is wasted land
  for (const g of L.greens || []) if (g.kind === 'leftover' && g.area > LIM.bigLeftover) issues.push({ id: 'big-leftover', text: `Leftover green of ${Math.round(g.area)} m2 that no street reaches` });
  const strips = (L.amenities || []).filter(a => /Plantation strip/.test(a.name));
  for (const a of strips) { if (a.area > LIM.bigLeftover) issues.push({ id: 'big-strip', text: `${a.name} is ${Math.round(a.area)} m2` }); if (touchRoad(a.polygon) < LIM.roadTouch) issues.push({ id: 'strip-access', text: `${a.name} has no way in (street frontage under ${LIM.roadTouch} m)` }); if (a.area < LIM.stripMin) issues.push({ id: 'small-strip', text: `${a.name} is only ${Math.round(a.area)} m2` }); }
  // 2. temple: reachable from a street, not in a far corner, and no service compound next to it
  const temple = (L.amenities || []).find(a => a.kind === 'temple');
  if (temple) {
    const gate = (site.gates && site.gates[0] && site.gates[0].xy) || siteC, far = Math.max(...site.outer.map(p => dist(p, gate)));
    if (touchRoad(temple.polygon) < 6) issues.push({ id: 'temple-access', text: 'Temple does not touch a street' });
    if (dist(ringCentroid(temple.polygon.outer), gate) > LIM.templeFromGate * far) issues.push({ id: 'temple-far', text: 'Temple is in a far corner of the site' });
    for (const s of (L.amenities || []).filter(a => a.kind === 'substation' || a.kind === 'utility')) if (dist(ringCentroid(s.polygon.outer), ringCentroid(temple.polygon.outer)) < LIM.serviceFromTemple) issues.push({ id: 'service-near-temple', text: `${s.name} is closer than ${LIM.serviceFromTemple} m to the temple` });
  }
  // 3. substations / STP: not boxed in by plots (share of their boundary band that touches plots)
  if (L.plots.length) {
    const plotsU = union(L.plots.map(p => ({ outer: p.outer, holes: [] })));
    for (const s of (L.amenities || []).filter(a => a.kind === 'substation' || a.kind === 'utility')) { const band = offset([s.polygon], 1.2), ring = band.length ? band : []; if (!ring.length) continue; const a1 = ring.reduce((t, p) => t + polyArea(p), 0) - polyArea(s.polygon), c = interArea(ring, plotsU) / Math.max(1, a1); if (c > LIM.serviceContact) issues.push({ id: 'service-in-plots', text: `${s.name} is surrounded by plots (${Math.round(c * 100)} % of its edge)` }); }
  }
  // 3b. plot size: a plot well above its chosen size (a stretched or merged plot) is a layout defect, except boundary / irregular plots
  { const big = L.plots.filter(p => p.planned && p.area > 1.5 * p.planned && !(p.flags || []).includes('edge') && !p.grown); if (big.length) issues.push({ id: 'plot-oversize', text: `${big.length} plots are over 1.5x their chosen size (e.g. ${big[0].id}: ${Math.round(big[0].area)} m2 instead of ${Math.round(big[0].planned)})` }); }
  // 4. entrance: the gate road runs straight from the gate (the median / booth stand on it), the gate is wide enough to be a portal
  for (const g of site.gates || []) if (g.primary) {
    const [gx, gy] = g.xy, [nx, ny] = g.normal, tx = -ny, ty = nx; let ok = 0;
    for (let d = 3; d <= 24; d += 3) if ([-1.6, 0, 1.6].every(o => roadPolys.some(p => inPoly([gx + nx * d + tx * o, gy + ny * d + ty * o], p)))) ok = d; else break;
    if (ok < 15) issues.push({ id: 'entry-road', text: 'The road behind the entrance gate is not straight along the gate direction' });
    if ((g.width || 0) < 11) issues.push({ id: 'entry-width', text: 'Entrance is narrower than a grand gate (11 m)' });
  }
  // 5. rules the planner already computes: shapes of roads, plot size, one connected network, utilities
  for (const id of ['road-taper', 'plot-chosen', 'network', 'plot-min', 'overlap']) { const ch = (L.compliance?.checks || []).find(c => c.id === id); if (ch && ch.status === 'fail') issues.push({ id, text: ch.label + ': ' + (ch.value || '') }); }
  return { pass: issues.length === 0, issues };
}
