// Global store: brief + UI state, pub/sub topics, localStorage persistence.
import { FT, setUnits, ringArea, ringPerimeter } from './util.js';
import { defaultBrief } from '../engine/brief.js';
import { plcFor } from '../engine/plc.js';

const KEY = 'colony.planner.v8'; // v5: boundary margin 0.6 m (older saved briefs kept the 1 m margin that drew a useless green ring); v4: simplified UI
const subs = {};
export const on = (topic, fn) => { (subs[topic] ||= new Set()).add(fn); return () => subs[topic].delete(fn); };
export const emit = (topic, data) => { for (const fn of [...(subs[topic] || [])]) { try { fn(data); } catch (e) { console.error(topic, e); } } };

export const AMENITY_V = 2; // bump when the defaults above change: saved amenity sizes from an older version are dropped (on/off choices are kept)
export const AMENITY_DEFAULTS = [
  { kind: 'park', name: 'Gardens', enabled: true, mode: 'pct', pct: 10, area: 1200, priority: 5 },
  { kind: 'clubhouse', name: 'Clubhouse', enabled: true, mode: 'auto', pct: 1.5, area: 1200, priority: 4 },
  { kind: 'temple', name: 'Temple', enabled: true, mode: 'auto', pct: 0.5, area: 450, priority: 2 },
  { kind: 'commercial', name: 'Commercial', enabled: true, mode: 'auto', pct: 0.8, area: 320, priority: 3 },
  { kind: 'sports', name: 'Sports court', enabled: true, mode: 'auto', pct: 1.0, area: 900, priority: 2 },
  { kind: 'kids', name: 'Kids play area', enabled: true, mode: 'auto', pct: 0.4, area: 350, priority: 3 },
  { kind: 'utility', name: 'STP / utility', enabled: true, mode: 'auto', pct: 0.4, area: 372, priority: 3 },
  { kind: 'substation', name: 'Electrical substation', enabled: true, mode: 'auto', pct: 0.16, area: 144, priority: 3 },
  { kind: 'community', name: 'Community hall', enabled: true, mode: 'auto', pct: 0.6, area: 600, priority: 2 },
  { kind: 'ews', name: 'EWS housing', enabled: false, mode: 'pct', pct: 2, area: 320, priority: 1 },
];

export const neutralName = (n) => String(n ?? '');
export const autoLabel = (w, d) => `${Math.round((w / FT) * 10) / 10}x${Math.round((d / FT) * 10) / 10} ft`.replace(/\.0(?=x| ft)/g, '');
const mkType = (id, wft, dft, share) => ({ id, w: wft * FT, d: dft * FT, share, label: autoLabel(wft * FT, dft * FT), auto: true });

function defaults() {
  const base = defaultBrief();
  return {
    brief: {
      site: { outer: [], holes: [] }, // no site until the user brings a drawing or coordinates
      entry: null, roadSideEdges: [], context: null,
      plotTypes: base.plotTypes.map((t) => ({ ...t, auto: true })),
      targetPlots: null,
      personsPerDwelling: 4.5, // ASSUMPTION (not a rule): people per dwelling, used for population / water / sewage; range 2 to 8
      entryCount: 0, // 0 = auto (planner decides)
      roads: { ...base.roads, auto: true }, // auto = widths from the state rules; Custom sets auto=false
      boundarySetback: 0.6, greenMinPct: 10, profile: 'MP',
      options: { ...base.options, variants: 10 },
    },
    amenityCfg: AMENITY_DEFAULTS.map((a) => ({ ...a })),
    siteMeta: { source: 'none', name: '' },
    ui: { units: { len: 'ft', area: 'sqft' }, theme: 'light', view: 'model', colorMode: 'type', method: 'algo', aiModel: 'z-ai/glm-5.4', labels: true, dims: true, drawerOpen: true, drawerTab: 'approval', leftOpen: true, sections: { history: false, site: true, plots: false, amenities: false, rules: false }, siteEdit: false },
  };
}

export const S = {
  ...defaults(),
  result: null, vi: 0, sel: null, hover: null, heat: null,
  gen: { running: false, pct: 0, msg: '' },
  dxf: null, rough: [], // transient
};

export function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw?.brief?.site?.outer?.length >= 3) {
      const d = defaults();
      S.brief = { ...d.brief, ...raw.brief, roads: { ...d.brief.roads, ...raw.brief.roads }, options: { ...d.brief.options, ...raw.brief.options, variants: 10 } };
      S.brief.entryCount = Math.max(0, Math.min(10, S.brief.entryCount | 0));
      if (raw.amenityCfg?.length) S.amenityCfg = [...AMENITY_DEFAULTS.map((a) => { const sv = raw.amenityCfg.find((x) => x.kind === a.kind && !x.custom) || {}; return { ...a, ...(raw.amenityV === AMENITY_V ? sv : ('enabled' in sv ? { enabled: sv.enabled } : {})) }; }), ...raw.amenityCfg.filter((x) => x.custom)];
      S.siteMeta = raw.siteMeta ? { ...raw.siteMeta, name: neutralName(raw.siteMeta.name) } : d.siteMeta;
      S.ui = { ...d.ui, ...raw.ui, units: { ...d.ui.units, ...raw.ui?.units }, sections: { ...d.ui.sections, ...raw.ui?.sections }, method: 'algo' }; // the planner is algorithm-only on screen; an AI mode saved earlier is not revived
    }
  } catch (e) { console.warn('load failed', e); }
  setUnits(S.ui.units);
}
let tmr;
export function persist() {
  clearTimeout(tmr);
  tmr = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify({ amenityV: AMENITY_V, brief: S.brief, amenityCfg: S.amenityCfg, siteMeta: S.siteMeta, ui: S.ui })); } catch { /* quota */ }
  }, 250);
}
export function resetAll() { localStorage.removeItem(KEY); Object.assign(S, defaults(), { result: null, vi: 0, sel: null }); setUnits(S.ui.units); persist(); emit('brief'); emit('units'); emit('result'); }

/** an empty colony; the units, the look and the sale marks of this browser stay */
export function newProject() {
  const d = defaults();
  Object.assign(S, { brief: d.brief, amenityCfg: d.amenityCfg, siteMeta: d.siteMeta, result: null, vi: 0, sel: null, dxf: null, rough: [] });
  persist(); emit('brief'); emit('result');
}

export function buildBrief() {
  const b = JSON.parse(JSON.stringify(S.brief));
  b.plotTypes = b.plotTypes.map(({ id, label, w, d, share }) => ({ id, label, w, d, share }));
  b.amenities = S.amenityCfg.filter((a) => a.enabled).map((a) => ({
    id: a.custom ? a.id : a.kind, kind: a.custom ? (a.asKind || 'custom') : a.kind, place: a.place, needsRoad: a.custom ? a.needsRoad !== false : undefined, name: a.name, pct: a.mode === 'size' ? null : a.pct, area: a.mode === 'size' ? Math.round(a.w * a.d * 10) / 10 : null, w: a.mode === 'size' ? a.w : undefined, d: a.mode === 'size' ? a.d : undefined, priority: a.priority, auto: a.mode === 'auto' || undefined, count: a.kind === 'utility' || a.kind === 'park' ? 1 : Math.max(1, Math.min(8, a.count | 0 || 1)),
  }));
  b.options.variants = 10; // always 10 variants
  { const v = Number(b.personsPerDwelling); b.personsPerDwelling = Number.isFinite(v) && v > 0 ? Math.max(2, Math.min(8, Math.round(v * 10) / 10)) : 4.5; }
  b.entryCount = Math.max(0, Math.min(10, b.entryCount | 0));
  if (b.roads.auto !== false) b.roads.auto = true;
  b.site.holes = b.site.holes || [];
  return b;
}

/** The amenity list of a typical sale plan (gardens with a play lawn, a temple, a multipurpose court, a pickleball court, a service area / utility, the entry court): no clubhouse, shops or community hall. */
export function applySalePlanAmenities() {
  const keep = new Set(['park', 'temple', 'kids', 'utility', 'substation']);
  S.amenityCfg = S.amenityCfg.filter((a) => !a.salePlan && a.kind !== 'sports').map((a) => (a.custom ? a : { ...a, enabled: keep.has(a.kind) }));
  const at = S.amenityCfg.findIndex((a) => a.kind === 'kids') + 1 || S.amenityCfg.length;
  S.amenityCfg.splice(at, 0,
    { kind: 'sports', name: 'Multipurpose court', enabled: true, mode: 'size', w: 32, d: 21, pct: 1, area: 672, priority: 2, count: 1, salePlan: true },
    { kind: 'custom', custom: true, asKind: 'sports', id: 'sports-pickleball', name: 'Pickleball court', enabled: true, mode: 'size', w: 21, d: 14.5, pct: 0.3, area: 305, priority: 2, count: 1, needsRoad: true, salePlan: true });
  persist(); emit('brief');
}
export function resetAmenityDefaults() {
  S.amenityCfg = AMENITY_DEFAULTS.map(a => ({ ...a }));
  persist(); emit('brief');
}
export function siteStats() {
  const r = S.brief.site.outer; return { area: ringArea(r), perimeter: ringPerimeter(r), edges: r.length };
}
export const variant = () => { const l = S.result?.variants?.[S.vi] || null; if (l?.plots) plcFor(l, S.brief); return l; }; // prime location charges are worked out for layouts saved before they existed, or with other rates

/* mutations */
export function setBrief(patch, topic = 'brief') { Object.assign(S.brief, patch); persist(); emit(topic); }
export function setSite(outer, meta, extra = {}) {
  S.brief.site = { outer: outer.map((p) => [p[0], p[1]]), holes: extra.holes || [] };
  S.brief.entry = extra.entry ?? null; S.brief.roadSideEdges = extra.roadSideEdges ?? []; S.brief.context = extra.context ?? null;
  S.siteMeta = meta ? { ...meta, name: neutralName(meta.name) } : meta; persist(); emit('brief'); emit('site');
}
export function setUI(patch, topic) { Object.assign(S.ui, patch); persist(); if (topic) emit(topic); }
export function setUnitsPref(u) { Object.assign(S.ui.units, u); setUnits(S.ui.units); persist(); emit('units'); }
export function selectVariant(i) { if (!S.result) return; S.vi = Math.max(0, Math.min(S.result.variants.length - 1, i)); S.sel = null; emit('variant'); }
export function selectPlot(id, locate = false) { S.sel = id; emit('select', { id, locate }); }
