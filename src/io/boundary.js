// Boundary picking on top of parseDXF() output. Pure JS.
import { ensureCCW, ensureCW, ringInsideRing } from './geom.js';
import { resolveUnits } from './units.js';

const STRONG = /bound|plot[\s_-]?line|site|land|propert|survey/i;
const WEAK = /plan/i;
const DEMOTE = /setback|offset|inner|buffer|green|tree|road|building|bldg|text|label|dim/i;
const NEG = /border|frame|sheet|title|viewport|vport|grid|dim|text|hatch|anno|legend|north|logo|section|elev|detail|road|\brd\b|street|contour|tree|building|bldg|fenc|setback|proposed|defpoints/i;

/** Lower tier = more likely to be the site boundary layer. */
export function layerTier(name) {
  const n = String(name || '');
  if (STRONG.test(n)) return DEMOTE.test(n) ? 1.5 : 0;
  if (NEG.test(n)) return 3;
  if (WEAK.test(n)) return 1;
  return 2;
}

function unitScale(parsed, opts) {
  const u = (opts && opts.units != null ? resolveUnits(opts.units) : null) || parsed.units || { toMetres: 1 };
  return { k: u.toMetres || 1, units: u };
}

const sameLayer = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/**
 * Ranked boundary candidates (closed polygons only) for a UI picker.
 * @param {object} parsed  parseDXF() result
 * @param {{layer?:string, units?:string|number}} [opts]
 * @returns {{id:number, layer:string, ring:number[][], areaM2:number, perimeterM:number, nPts:number, tier:number,
 *            source:string, gapClosed:boolean, recommended:boolean, reason:string}[]}   ring in METRES, CCW
 *  `id` is the index into parsed.polygons (pass to pickBoundary({id})).
 */
export function listCandidates(parsed, opts = {}) {
  const polys = (parsed && parsed.polygons) || [];
  const { k } = unitScale(parsed || {}, opts);
  const out = [];
  polys.forEach((p, id) => {
    if (!p.closed) return;
    if (opts.layer && !sameLayer(p.layer, opts.layer)) return;
    const areaM2 = p.area * k * k;
    if (!(areaM2 >= 1)) return;
    const tier = opts.layer ? 0 : layerTier(p.layer);
    out.push({
      id, layer: p.layer, ring: p.ring.map(([x, y]) => [x * k, y * k]), areaM2, perimeterM: p.perimeter * k,
      nPts: p.ring.length, tier, source: p.source, gapClosed: !!p.gapClosed, recommended: false, reason: '',
    });
  });
  out.sort((a, b) => a.tier - b.tier || b.areaM2 - a.areaM2);
  out.forEach((c, i) => {
    c.recommended = i === 0;
    c.reason = opts.layer ? 'requested layer'
      : c.tier === 0 ? 'layer name looks like a site boundary'
      : c.tier === 1 ? 'layer name looks like a plan outline'
      : c.tier === 1.5 ? 'layer name mentions site but looks like an inner/derived outline'
      : c.tier === 3 ? 'layer looks like a frame/road/annotation layer'
      : 'closed polygon';
    if (c.gapClosed) c.reason += ' (small gap closed)';
  });
  return out;
}

/**
 * Pick the site boundary.
 * @param {object} parsed  parseDXF() result
 * @param {{layer?:string, id?:number, units?:string|number, recenter?:boolean}} [opts]
 * @returns {{outer:number[][], holes:number[][][], layer:string, areaM2:number, perimeterM:number, id:number,
 *            units:object, origin:[number,number], source:string, gapClosed:boolean, candidates:number, warnings:string[]}|null}
 *  Coordinates in METRES (drawing x/y * units.toMetres, minus `origin` if recenter). outer is CCW, holes are CW.
 *  Returns null when the drawing has no usable closed polygon.
 */
export function pickBoundary(parsed, opts = {}) {
  const warnings = [];
  let cands = listCandidates(parsed, opts);
  if (!cands.length && opts.layer) {
    warnings.push(`layer "${opts.layer}" has no closed polygon; falling back to automatic choice`);
    cands = listCandidates(parsed, { ...opts, layer: undefined });
  }
  if (!cands.length) return null;
  let c = cands[0];
  if (opts.id != null) {
    const f = cands.find((x) => x.id === opts.id);
    if (f) c = f;
    else warnings.push(`polygon id ${opts.id} is not a closed polygon; using best candidate`);
  }
  const { k, units } = unitScale(parsed, opts);
  const src = parsed.polygons[c.id];

  // holes: closed polygons fully inside the outer on the same layer (compared in drawing units)
  const tol = Math.max(1e-6 * Math.sqrt(src.area), 1e-6);
  let holes = parsed.polygons.filter((p, i) => i !== c.id && p.closed && p.layer === src.layer && p.area < src.area * 0.98 && ringInsideRing(p.ring, src.ring, tol));
  holes = holes.filter((h) => !holes.some((o) => o !== h && o.area > h.area && ringInsideRing(h.ring, o.ring, tol)));

  let ox = 0, oy = 0;
  if (opts.recenter) {
    ox = Math.min(...src.ring.map((p) => p[0])) * k;
    oy = Math.min(...src.ring.map((p) => p[1])) * k;
  }
  const toM = (r) => r.map(([x, y]) => [x * k - ox, y * k - oy]);
  const outer = ensureCCW(toM(src.ring));
  const holesM = holes.map((h) => ensureCW(toM(h.ring)));
  const holesArea = holes.reduce((s, h) => s + h.area, 0);
  return {
    outer, holes: holesM, layer: src.layer, areaM2: (src.area - holesArea) * k * k, perimeterM: src.perimeter * k,
    id: c.id, units, origin: [ox, oy], source: src.source, gapClosed: !!src.gapClosed, candidates: cands.length, warnings,
  };
}
