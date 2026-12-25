// Detail card / tooltip markup shared by the flat plan and the 3D model view.
import { PLC_LABELS } from '../engine/plc.js';
import { fmtArea, fmtLen, fmtNum, AREA_UNITS, areaAll, getUnits, ringArea, typeLabelOf, isEdgePlot } from './util.js';
import { esc } from './dom.js';
import { wholeGarden } from '../engine/gardens.js';
import { AMENITY_META } from './util.js';
import { getStatus, statusLabel, statusRowHTML } from './status.js';
import { offset, interArea } from '../engine/geometry.js';

/** every road joined to `road`, directly or through other roads (it is in the list too) */
function joined(layout, road) {
  const roads = (layout.roads || []).filter((r) => r.polygon), grown = roads.map((r) => offset([r.polygon], 0.3));
  const touch = (i, j) => interArea(grown[i], grown[j]) > 0.05;
  const start = roads.indexOf(road), seen = new Set([start]), todo = [start];
  if (start < 0) return [road];
  while (todo.length) { const i = todo.pop(); roads.forEach((_, j) => { if (!seen.has(j) && touch(i, j)) { seen.add(j); todo.push(j); } }); }
  return [...seen].map((i) => roads[i]);
}

export function resolveRef(layout, ref) {
  if (!layout || !ref) return null;
  const id = ref.id, type = ref.type || ref.kind;
  const find = (arr) => arr?.find((x) => x.id === id);
  if (!type || type === 'plot') { const p = find(layout.plots); if (p) return { type: 'plot', item: p }; }
  if (!type || type === 'amenity') { const a = find(layout.amenities); if (a) return { type: 'amenity', item: wholeGarden(layout, a) }; }
  if (!type || type === 'road') { const r = find(layout.roads); if (r) return { type: 'road', item: r }; }
  if (!type || type === 'green') { const g = find(layout.greens); if (g) return { type: 'green', item: g }; }
  if (type) return resolveRef(layout, { id });
  return null;
}
/** Actual plot area against the area of the type the user chose: { pct (rounded, signed), reason } or null when there is no chosen size. The reason is the engine's flag on the plot. */
export function sizeVsType(p) {
  if (!p || !(p.planned > 0)) return null;
  const pct = Math.round(p.grownPct != null ? p.grownPct : ((p.area / p.planned) - 1) * 100), f = p.flags || [];
  const crooked = p.shape ? p.shape !== 'rectangle' : true, reason = (f.includes('edge') || f.includes('irregular')) && crooked ? 'edge or irregular plot, it takes the land the boundary leaves' : (f.includes('edge') || f.includes('completed')) ? 'rectangle that uses spare land beside or behind it' : f.includes('stretched') ? 'end plot of a row, it takes the width left over in the row' : f.includes('infill') ? 'filled into a pocket, flexed to fit' : 'block depth does not divide exactly';
  return { pct, reason, planned: p.planned };
}
const row = (k, v) => `<div class="dc-row"><span>${k}</span><b>${v}</b></div>`;
const FACE = { N: 'North', NE: 'North-east', E: 'East', SE: 'South-east', S: 'South', SW: 'South-west', W: 'West', NW: 'North-west' };

export function cardHTML(layout, ref, compact = false) {
  const r = resolveRef(layout, ref); if (!r) return '';
  const { type, item: x } = r;
  if (type === 'plot') {
    const flags = [x.corner && '<i class="tag tag-c">Corner</i>', x.onPark && '<i class="tag tag-p">Park-facing</i>', isEdgePlot(x) && '<i class="tag" style="background:rgba(120,130,150,.2)" title="Odd-shaped plot fitted into leftover land at the edge of the site">Edge / irregular</i>'].filter(Boolean).join('');
    return `<div class="dc-head"><span class="dc-kicker">Plot</span><strong>${esc(x.id)}</strong>${flags}</div>`
      + row('Type', esc(typeLabelOf(layout, x))) + (() => { const sv = sizeVsType(x); return sv && Math.abs(sv.pct) >= 1 ? row('Chosen size', `${fmtArea(sv.planned, 'sqft')} (${typeLabelOf(layout, x)}) <i>(this plot is ${sv.pct > 0 ? '+' : ''}${sv.pct}%: ${sv.reason})</i>`) : ''; })() + (x.shape && x.shape !== 'rectangle' && x.sides && x.sides.length >= 3 ? row('Sides', `${x.sides.map((v, i) => fmtLen(v, undefined, i === x.sides.length - 1)).join(' · ')} <i>(front first; ${x.shape === 'irregular' ? x.sides.length + '-sided, not a rectangle' : 'four-sided, not a rectangle'}: it has no single width × depth)</i>`) : row('Size', `${fmtLen(x.w, undefined, false)} × ${fmtLen(x.d)}`))
      + (compact ? row('Area', fmtArea(x.area)) : row('Area', fmtArea(x.area, 'sqft')) + row('', fmtArea(x.area, 'sqyd')) + row('', fmtArea(x.area, 'm2')))
      + row('Facing', FACE[x.facing] || x.facing || '–') + row('Block', esc(x.block || '–'))
      + (x.plc ? row('Prime location', x.plc.pct ? `+${x.plc.pct}% (${x.plc.tags.map((k) => PLC_LABELS[k]).join(', ')})` : 'Base rate') : '')
      + (compact ? (getStatus(layout, x.id) !== 'available' ? row('Status', statusLabel(getStatus(layout, x.id))) : '') : statusRowHTML(layout, x));
  }
  if (type === 'amenity') {
    const m = AMENITY_META[x.kind] || {};
    return `<div class="dc-head"><span class="dc-kicker">${esc(m.label || 'Amenity')}</span><strong>${esc(x.name)}</strong></div>`
      + row('Area', fmtArea(x.area, 'sqft')) + row('', fmtArea(x.area, 'sqyd')) + row('', fmtArea(x.area, 'm2')) + row('Share of site', ((x.area / layout.stats.siteArea) * 100).toFixed(2) + '%')
      + (x.parts?.length > 1 ? row('Inside it', x.parts.slice(1).map((a) => esc(a.name)).join(', ')) : '');
  }
  if (type === 'road') {
    // joined roads are selected as one, so the card gives the whole network and then the stretch that was tapped
    const all = joined(layout, x), widths = [...new Set(all.map((r) => r.width))].sort((a, b) => b - a);
    if (all.length < 2) return `<div class="dc-head"><span class="dc-kicker">Road</span><strong>${esc(x.kind)} road</strong></div>` + row('Width (ROW)', fmtLen(x.width)) + row('Length', fmtLen(x.length, 0)) + row('Area', fmtArea(ringArea(x.polygon.outer)));
    return `<div class="dc-head"><span class="dc-kicker">Road</span><strong>Connected road network</strong></div>` + row('Streets joined', all.length) + row('Total length', fmtLen(all.reduce((t, r) => t + r.length, 0), 0))
      + row('Widths (ROW)', widths.map((w) => fmtLen(w)).join(', ')) + row('Tapped here', `${esc(x.kind)} road, ${fmtLen(x.width)} wide`);
  }
  const unused = x.kind === 'leftover', margin = x.kind === 'buffer';
  return `<div class="dc-head"><span class="dc-kicker">${unused ? 'Unallocated land' : margin ? 'Boundary margin' : 'Open space'}</span><strong>${unused ? 'Leftover' : margin ? 'Buffer' : esc(x.kind + ' green')}</strong></div>` + row('Area', fmtArea(x.area, 'sqft')) + row('', fmtArea(x.area, 'm2')) + (x.note ? `<p class="muted" style="margin:6px 0 0;max-width:210px">${esc(x.note)}</p>` : '');
}
