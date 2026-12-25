// "Locate" for the approval checklist: which plots / roads / amenities / greens / points does a check talk about?
// Uses only what the compliance result already provides: ids the check carries (ids / items / refs), ids and names written in its value / detail text,
// and, for the checks that are about a known kind of object, that kind of object. No engine change.
import { S, emit } from './state.js';

const PLOT_ID = /\bP-\d+\b/g;
const KIND_BY_CHECK = {
  amenities: ['park-dim', 'park-area', 'park-aspect', 'park-one', 'park-access', 'garden-walk'],
  club: ['club-reach'], allAm: ['amen-access', 'amen-road'],
  leftover: ['green-dead', 'leftover-area'], roads: ['network', 'road-taper', 'road-width', 'mp-min-road'], mainRoad: ['entry-width'],
  gates: ['gates', 'outside-road'], deadEnds: ['deadend', 'turning', 'mp-turnspace', 'mp-deadend-len'],
};
// checks about one specific kind of amenity: outline only those amenities (STP check -> the STP, not the substation; temple check -> the temple ...)
const AMENITY_KINDS_BY_CHECK = {
  'stp-away': ['utility'], 'utility': ['utility', 'substation'], 'temple-junction': ['temple'],
};
const has = (kind, id) => KIND_BY_CHECK[kind].includes(id);

/** -> { refs:[{kind,item}], pts:[{xy,r,label}] } or null when the check points at nothing we can show */
export function locateTargets(l, k, profile) {
  if (!l || !k || (k.status !== 'fail' && k.status !== 'warn')) return null;
  const refs = [], pts = [], seen = new Set();
  const add = (kind, item) => { if (!item) return; const key = kind + ':' + item.id; if (seen.has(key)) return; seen.add(key); refs.push({ kind, item }); };
  const text = `${k.value ?? ''} ${k.detail ?? ''}`;
  const coll = { plot: l.plots, amenity: l.amenities, road: l.roads, green: l.greens };
  // 1. ids carried by the check itself (if the engine ever adds them)
  for (const r of [].concat(k.ids || k.items || k.refs || [])) {
    const id = typeof r === 'string' ? r : r?.id, kd = typeof r === 'object' ? (r.kind || r.type) : null;
    for (const [kind, arr] of Object.entries(coll)) if (!kd || kd === kind) { const it = arr?.find((x) => x.id === id); if (it) add(kind, it); }
  }
  // 2. ids and names written in the check text, e.g. "3 odd-shaped (P-0012, P-0034)", "Clubhouse cut off"
  for (const id of new Set(text.match(PLOT_ID) || [])) add('plot', l.plots.find((p) => p.id === id));
  for (const a of l.amenities || []) if ((a.name && text.includes(a.name)) || (a.id && new RegExp('(^|[^\\w-])' + String(a.id).replace(/[^\w-]/g, '') + '([^\\w-]|$)').test(text) && String(a.id).length > 2)) add('amenity', a);
  for (const g of l.greens || []) if (g.id && String(g.id).length > 2 && text.includes(g.id)) add('green', g);
  // 3. the kind of object the check is about
  if (!refs.length) {
    const id = k.id;
    if (has('amenities', id)) (l.amenities || []).filter((a) => a.kind === 'park').forEach((a) => add('amenity', a));
    else if (has('club', id)) (l.amenities || []).filter((a) => a.kind === 'clubhouse').forEach((a) => add('amenity', a));
    else if (AMENITY_KINDS_BY_CHECK[id]) (l.amenities || []).filter((a) => AMENITY_KINDS_BY_CHECK[id].includes(a.kind)).forEach((a) => add('amenity', a));
    else if (has('allAm', id)) (l.amenities || []).forEach((a) => add('amenity', a));
    else if (has('leftover', id)) (l.greens || []).filter((g) => g.kind === 'leftover').forEach((g) => add('green', g));
    else if (has('roads', id)) (l.roads || []).forEach((r) => add('road', r));
    else if (has('mainRoad', id)) (l.roads || []).filter((r) => r.kind === 'main').forEach((r) => add('road', r));
    else if (has('gates', id)) { const gs = l.site?.gates?.length ? l.site.gates : l.site?.entry ? [{ ...l.site.entry, primary: true }] : []; gs.forEach((g, i) => g.xy && pts.push({ xy: g.xy, r: 8, label: g.primary ? 'Entry' : 'Gate ' + (i + 1) })); }
    else if (has('deadEnds', id)) (l.deadEnds || []).forEach((d) => d.xy && pts.push({ xy: d.xy, r: 7, label: 'Dead end' + (d.len ? ' ' + Math.round(d.len) + ' m' : '') }));
    else if (id === 'plot-min' && profile) { // plots under the profile's minimum area / frontage
      const bad = (l.plots || []).filter((p) => p.area + 0.01 < profile.minPlotArea || Math.min(p.w, p.d) + 0.01 < profile.minFrontage);
      bad.slice(0, 200).forEach((p) => add('plot', p));
    }
  }
  return refs.length || pts.length ? { refs, pts, label: k.label } : null;
}

/** tell the model view / flat plan to fly to the targets and outline them */
export function doLocate(t) { S.locate = t; emit('locate', t); }
