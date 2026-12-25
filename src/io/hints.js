// Rough-data extraction from TEXT / MTEXT / layer names of a parsed DXF. Pure JS.
import { stitchChains, polylineLength } from './geom.js';
import { scanString, GATE_RE, NORTH_RE, areaToM2 } from './textscan.js';
import { resolveUnits } from './units.js';

export const ROAD_LAYER_RE = /road|(^|[^a-z])rd([^a-z]|$)|street|existing/i;
const ROAD_LAYER_EXCLUDE = /building|bldg|tree|structure|house|well|pole|fence|boundary|text|dim|hatch|plot|contour|wall|compound|pond|tank/i;
export const isRoadLayer = (name) => ROAD_LAYER_RE.test(name) && !ROAD_LAYER_EXCLUDE.test(name.replace(/existing[\s_-]*(road|rd|street)/i, 'ROAD'));

const uniq = (arr) => [...new Set(arr)];

/**
 * Scan a parseDXF() result for planning hints.
 * @returns {{
 *   roadWidthsM:number[],                     // largest first, unique
 *   plotSizes:{w:number,d:number,unit:'ft'|'m',text:string,guessed?:boolean,wM:number,dM:number}[],
 *   areas:{value:number,unit:string,m2:number|null,text?:string}[],
 *   roadLayers:string[],
 *   notes:string[],
 *   existingRoads:{pts:number[][],layer:string,closed:boolean,length:number}[],   // METRES
 *   gates:{text:string,xy:number[],layer:string}[],                               // METRES
 *   north:{found:boolean,xy:number[]|null,rotationDeg:number}
 * }}
 * @param {object} parsed
 * @param {{units?:string|number}} [opts]  override units (default parsed.units)
 */
export function extractRoughData(parsed, opts = {}) {
  const u = (opts.units != null ? resolveUnits(opts.units) : null) || (parsed && parsed.units) || { toMetres: 1 };
  const k = u.toMetres || 1;
  const texts = (parsed && parsed.texts) || [];
  const layers = (parsed && parsed.layers) || [];
  const roadW = [];
  const plotSizes = [];
  const areas = [];
  const notes = [];
  const gates = [];
  let north = { found: false, xy: null, rotationDeg: 0 };

  const addScan = (s, src) => {
    for (const w of s.roadWidthsM) roadW.push(w);
    for (const p of s.plotSizes) {
      const f = p.unit === 'ft' ? 0.3048 : 1;
      if (!plotSizes.some((q) => q.w === p.w && q.d === p.d && q.unit === p.unit)) plotSizes.push({ ...p, wM: +(p.w * f).toFixed(3), dM: +(p.d * f).toFixed(3), source: src });
    }
    for (const a of s.areas) {
      if (!areas.some((q) => q.value === a.value && q.unit === a.unit)) areas.push({ value: a.value, unit: a.unit, m2: areaToM2(a.value, a.unit), source: src });
    }
  };

  const unparsed = [];
  for (const t of texts) {
    const flat = String(t.text).replace(/\s*\n\s*/g, ' ').trim();
    if (!flat) continue;
    const s = scanString(flat);
    addScan(s, 'text');
    const hit = s.roadWidthsM.length || s.plotSizes.length || s.areas.length;
    if (NORTH_RE.test(flat) && !north.found) north = { found: true, xy: [t.xy[0] * k, t.xy[1] * k], rotationDeg: t.rotation || 0 };
    if (GATE_RE.test(flat)) gates.push({ text: flat, xy: [t.xy[0] * k, t.xy[1] * k], layer: t.layer });
    if (!hit && !GATE_RE.test(flat) && !NORTH_RE.test(flat) && flat.length >= 4 && flat.length <= 120) unparsed.push(flat);
  }
  for (const l of layers) {
    const nm = String(l.name).replace(/[_]+/g, ' ');
    const s = scanString(nm);
    addScan(s, 'layer');
    if (/north/i.test(nm) && !north.found) north = { found: true, xy: null, rotationDeg: 0 };
    if (GATE_RE.test(nm) && l.count) notes.push(`Layer "${l.name}" suggests entry/gate`);
  }

  const roadLayers = layers.filter((l) => isRoadLayer(String(l.name))).map((l) => l.name);
  const roadSet = new Set(roadLayers);

  // existing roads: entities on road layers, stitched into polylines (metres)
  const existingRoads = [];
  const segsBy = new Map();
  let span = 0;
  if (parsed && parsed.bbox) span = Math.max(parsed.bbox.w, parsed.bbox.h);
  const tol = Math.max(1e-3, span * 1e-9);
  for (const e of (parsed && parsed.entities) || []) {
    if (e.kind !== 'poly' || !roadSet.has(e.layer)) continue;
    if (e.closed) { existingRoads.push({ pts: e.pts.map(([x, y]) => [x * k, y * k]), layer: e.layer, closed: true }); continue; }
    let l = segsBy.get(e.layer);
    if (!l) segsBy.set(e.layer, (l = []));
    l.push(e.pts);
  }
  for (const [layer, segs] of segsBy) {
    for (const ch of stitchChains(segs, tol)) {
      existingRoads.push({ pts: ch.pts.map(([x, y]) => [x * k, y * k]), layer, closed: ch.closed });
    }
  }
  for (const r of existingRoads) r.length = polylineLength(r.closed ? r.pts.concat([r.pts[0]]) : r.pts);

  if (roadLayers.length) notes.push(`Road/existing layers: ${roadLayers.join(', ')} (${existingRoads.length} polyline(s))`);
  if (north.found) notes.push('North arrow / "N" found' + (north.rotationDeg ? ` (text rotated ${Math.round(north.rotationDeg)} deg)` : ''));
  for (const g of gates) notes.push(`Entry/gate text: "${g.text}"`);
  for (const s of unparsed.slice(0, 25)) notes.push(s);

  return {
    roadWidthsM: uniq(roadW).sort((a, b) => b - a),
    plotSizes,
    areas,
    roadLayers,
    notes,
    existingRoads,
    gates,
    north,
  };
}
