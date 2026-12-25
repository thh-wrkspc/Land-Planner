// Stats + scoring + warnings for a Layout.
import { polyArea, polysArea, union, diff } from './geometry.js';
import { walkAccess } from './walk.js';

const R = (v, n = 1) => +v.toFixed(n);
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);

export function scoreLayout(L, brief) {
  // The score and the model must use the same complete land ledger. Survey
  // rounding and clipped zone joins can leave small areas with no owner.
  // Record them explicitly as leftover land; never paint them as a garden.
  const owned = [
    ...(L.plots || []).map(p => ({ outer: p.outer, holes: [] })),
    ...(L.roads || []).map(r => r.polygon),
    ...(L.amenities || []).map(a => a.polygon),
    ...(L.greens || []).map(g => g.polygon),
  ].filter(Boolean);
  const gaps = diff([{ outer: L.site.outer, holes: L.site.holes || [] }], union(owned)).filter(p => polyArea(p) > 0.5);
  if (gaps.length) {
    const first = L.greens.length + 1;
    gaps.forEach((p, i) => L.greens.push({ id: `G-U${first + i}`, kind: 'leftover', accessible: false, area: R(polyArea(p)), polygon: p, note: 'Unallocated land; not a planned garden' }));
  }
  const site = L.site.area;
  const plotArea = sum(L.plots, p => p.area);
  const roadArea = L.roads.length ? polysArea(union(L.roads.map(r => r.polygon))) : 0; // union: road pieces overlap at junctions / widened wedges, a plain sum counts that land twice
  const amenArea = sum(L.amenities, a => a.area);
  const greenArea = sum(L.greens.filter(g => g.kind !== 'leftover' && g.kind !== 'buffer'), g => g.area); // neither leftover land nor boundary buffers are planned open space
  const leftoverArea = sum(L.greens.filter(g => g.kind === 'leftover'), g => g.area);
  const bufferArea = sum(L.greens.filter(g => g.kind === 'buffer'), g => g.area);
  const usableGreen = sum(L.greens.filter(g => g.accessible !== false && g.kind !== 'leftover' && g.kind !== 'buffer'), g => g.area);
  const parkLike = sum(L.amenities.filter(a => ['park', 'sports', 'kids'].includes(a.kind)), a => a.area);
  const other = Math.max(0, site - plotArea - roadArea - amenArea - greenArea);
  const pct = x => R(x / site * 100);
  const n = L.plots.length;
  const corners = L.plots.filter(p => p.corner).length;
  const areas = L.plots.map(p => p.area);
  const typeShareArea = brief.plotTypes.reduce((s, t) => s + t.share * t.w * t.d, 0);
  L.stats = {
    siteArea: R(site), plotCount: n, plotArea: R(plotArea), roadArea: R(roadArea), amenityArea: R(amenArea), greenArea: R(greenArea), leftoverArea: R(leftoverArea), bufferArea: R(bufferArea), otherArea: R(other),
    pct: { plots: pct(plotArea), roads: pct(roadArea), amenities: pct(amenArea), green: pct(greenArea), open: pct(usableGreen + parkLike) },
    efficiency: pct(plotArea), cornerPlots: corners,
    byType: brief.plotTypes.map(t => {
      const ps = L.plots.filter(p => p.typeId === t.id);
      return { typeId: t.id, label: t.label, requested: brief.targetPlots ? Math.round(brief.targetPlots * t.share / 100) : null, sharePct: R(t.share), achieved: ps.length, area: R(sum(ps, p => p.area)) };
    }),
    avgPlotArea: n ? R(plotArea / n) : 0, minPlot: n ? Math.min(...areas) : 0, maxPlot: n ? Math.max(...areas) : 0,
    roadLength: R(sum(L.roads, r => r.length)), blocks: new Set(L.plots.map(p => p.block)).size,
    facing: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].reduce((o, k) => (o[k] = L.plots.filter(p => p.facing === k).length, o), {}),
  };
  const roadPct = L.stats.pct.roads, openPct = L.stats.pct.open, w = [];
  // target match: type share by count vs requested share
  const shareErr = n ? sum(L.stats.byType, t => Math.abs(t.achieved / n * 100 - t.sharePct)) / 2 : 100;
  const tm = brief.targetPlots ? clamp(1 - Math.abs(n - brief.targetPlots) / brief.targetPlots) * 0.7 + clamp(1 - shareErr / 40) * 0.3 : clamp(1 - shareErr / 40);
  const east = L.plots.filter(p => ['E', 'NE', 'N', 'SE'].includes(p.facing)).length;
  const covered = 1 - other / site;
  // Walk access: share of plots whose ROAD route reaches a garden (300 m), shops (500 m) and clubhouse / hall (500 m). ASSUMPTIONS in walk.js:
  // footpath along every road; 300 / 500 m are guidelines, not law. 2.5 m raster and no play / gate pass keep it to about 20 ms per layout.
  let walk = null;
  try { walk = walkAccess(L, { cell: 2.5, fast: true }); } catch (e) { w.push('Walk access could not be computed: ' + e.message); }
  const parts = {
    yield: clamp(L.stats.efficiency / 62),
    targetMatch: tm,
    green: clamp(openPct / Math.max(1, brief.greenMinPct)) * 0.85 + (openPct <= brief.greenMinPct * 2.2 ? 0.15 : 0.05),
    // Road share scale from docs/rules.md: roads normally take 20-30 % of a plotted colony (Rajasthan guideline 20-22 %, street land
    // 20 to >40 % internationally). Full marks at 20 % or less, zero at 40 %. (It used to hit zero at 30 %, i.e. it fully penalised the normal upper band.)
    roadEconomy: clamp(1 - (roadPct - 20) / 20),
    corners: n ? clamp(corners / n / 0.16) : 0,
    access: walk ? walk.access : 1,
    compactness: clamp(1 - other / site / 0.06) * 0.6 + clamp(covered) * 0.4,
    orientation: n ? (brief.options.preferEastFacing ? east / n : 0.5) : 0,
  };
  const wts = { yield: .30, targetMatch: .15, green: .10, roadEconomy: .15, corners: .08, access: .07, compactness: .10, orientation: .05 };
  const total = 100 * Object.keys(wts).reduce((s, k) => s + wts[k] * parts[k], 0);
  L.score = { total: R(total), parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, R(v, 3)])), walk: walk ? { parkPct: walk.parkPct, shopPct: walk.shopPct, clubPct: walk.clubPct, detour: walk.detour } : null };
  if (openPct < brief.greenMinPct) w.push(`Open space ${openPct}% is below the ${brief.greenMinPct}% minimum.`);
  if (brief.targetPlots && n < brief.targetPlots * 0.95) w.push(`Only ${n} plots fit against the target of ${brief.targetPlots}.`);
  for (const t of L.stats.byType) if (n && Math.abs(t.achieved / n * 100 - t.sharePct) > 15) w.push(`Type ${t.typeId} (${t.label}) is ${R(t.achieved / n * 100, 0)}% of plots vs ${R(t.sharePct, 0)}% requested.`);
  { // Several brief entries of one kind (kids play areas 1-4, substations, courts) are placed as one group by the generators, so they are compared as a group: the total wanted against the total placed
    const needOf = a => a.area ?? (a.pct != null ? a.pct / 100 * site : 0), groups = new Map();
    for (const a of brief.amenities) { const key = ['park', 'temple'].includes(a.kind) ? 'id:' + a.id : a.kind === 'custom' ? 'name:' + a.name.replace(/\s*\d+$/, '') : 'kind:' + a.kind; const g = groups.get(key) || { names: [], need: 0, kind: a.kind, id: a.id }; g.names.push(a.name); g.need += needOf(a) * Math.max(1, a.count || 1) / Math.max(1, a.count || 1); groups.set(key, g); }
    for (const [key, g] of groups) {
      const got = key.startsWith('id:') ? sum(L.amenities.filter(x => x.id === g.id || x.id.startsWith(g.id + '-')), x => x.area) : sum(L.amenities.filter(x => x.kind === g.kind && (g.kind !== 'custom' || x.name.replace(/\s*\d+$/, '') === key.slice(5))), x => x.area);
      const label = g.names.length > 1 ? g.names[0].replace(/\s*\d+(\s+\d+)?$/, '') + ' (all ' + g.names.length + ')' : g.names[0];
      if (g.need >= 10 && got < g.need * 0.85) w.push(`${label}: ${R(got, 0)} m² placed of ${R(g.need, 0)} m² requested.`);
    }
  }
  if (roadPct > 30) w.push(`Roads take ${roadPct}% of the site — high.`);
  L.warnings = L.warnings.concat(w);
  return L;
}
