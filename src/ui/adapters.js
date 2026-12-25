// Graceful adapters over sibling modules (io, engine, render3d). Every import is optional.
import { ensureCCW } from './util.js';
import { extractContext } from '../io/context.js';
import { findLand } from '../io/land.js';

/* ---------- loaders (try/catch so esbuild treats unresolved imports as optional) ---------- */
let ioP, engP, vwP;
export function loadIO() { return (ioP ||= (async () => { try { return await import('../io/index.js'); } catch (e) { console.warn('io module unavailable', e?.message); return null; } })()); }
export function loadEngine() { return (engP ||= (async () => { try { return await import('../engine/index.js'); } catch (e) { console.warn('engine module unavailable', e?.message); return null; } })()); }
export function loadViewer() { return (vwP ||= (async () => { try { return await import('../render3d/viewer.js'); } catch (e) { console.warn('3D viewer unavailable', e?.message); return null; } })()); }

/* ---------- generate ---------- */
// each stage's share of the whole time, as measured on a 23 acre site
const STAGES = { land: [0, 0.16], streets: [0.16, 0.72], plots: [0.88, 0.12] };
const progressOf = (p) => { const s = STAGES[p.stage]; return s ? { pct: s[0] + s[1] * p.part, stage: p.stage } : { pct: p.total ? Math.min(0.99, p.done / p.total) : p.pct ?? 0, stage: 'streets' }; };
export async function runGenerate(brief, onProgress) {
  {
    if (typeof Worker !== 'undefined') {
      let worker;
      try { worker = new Worker(new URL('./engine_worker.js', import.meta.url), { type: 'module' }); }
      catch (error) { console.warn('Layout worker unavailable; running on the main thread', error); }
      if (worker) return await new Promise((resolve, reject) => {
          worker.onmessage = ({ data }) => {
            if (data.type === 'progress') {
              const p = data.progress;
              onProgress?.(progressOf(p));
            } else if (data.type === 'result') { worker.terminate(); resolve(data.result); }
            else if (data.type === 'error') { worker.terminate(); reject(new Error(data.message)); }
          };
          worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message || 'Layout worker failed')); };
          worker.postMessage({ type: 'generate', brief });
        });
    }
    const eng = await loadEngine();
    if (eng?.generate) {
      const res = await eng.generate(brief, { onProgress: (p) => onProgress?.(progressOf(p)) });
      if (res?.variants?.length) return res;
    }
  }
  throw new Error('The planner could not start.');
}

/* ---------- DXF / DWG ---------- */
// Drawing-unit choices. 'auto' = whatever the file declares / the io module guesses.
export const CAD_UNITS = [['auto', 'Auto (from file)'], ['ft', 'Feet'], ['m', 'Metres'], ['mm', 'Millimetres'], ['cm', 'Centimetres'], ['in', 'Inches']];
const TO_M = { ft: 0.3048, m: 1, mm: 0.001, cm: 0.01, in: 0.0254 };
const INS = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm' };
const ringArea2 = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a / 2); };

/** The unit the file names, unless the land would then be under an acre or bigger than a town: file headers are often left at inches or millimetres. A header of inches in a drawing made in feet turns 22 acres into 640 sq m. */
const isLand = (m2) => m2 > 4000 && m2 < 2e7;
function landUnit(area, said) { return said && isLand(area * TO_M[said] ** 2) ? said : (said ? (said === 'in' || said === 'ft' ? ['ft', 'm'] : ['m', 'ft']) : ['m', 'ft', 'mm', 'in', 'cm']).find((u) => isLand(area * TO_M[u] ** 2)) || said || null; }
/** The names of rooms: a house plan has several, a colony's drawing none. */
const ROOMS = [/bed ?room/i, /toilet|bath ?room/i, /kitchen/i, /living|drawing room/i, /dining/i, /pooja|puja/i, /balcony/i, /wardrobe|dressing/i];
const isHouse = (parsed) => { const t = ((parsed.whole || parsed).texts || []).map((x) => String(x.text)); return ROOMS.filter((r) => t.some((x) => r.test(x))).length >= 3; };
/** Read a DXF or DWG file. Returns a source object used by buildCandidates(). */
export async function readCAD(file) {
  const isDwg = /\.dwg$/i.test(file.name);
  if (isDwg) {
    let dwg;
    try { dwg = await import('../io/dwg.js'); } catch (e) { console.error(e); throw new Error('DWG reader could not be loaded. Export the drawing as DXF and upload that.'); }
    const parsed = await dwg.parseDWG(await file.arrayBuffer());
    const ranked = dwg.boundaryCandidates(parsed);
    if (!ranked.length) throw new Error('No land boundary was found in this drawing.');
    const det = dwg.detectUnits ? dwg.detectUnits(parsed) : { unit: null };
    const said = INS[parsed.insUnits], decl = det.unit || landUnit(ranked[0].area, said), sure = !!det.unit || (!!said && decl === said);
    const note = det.unit ? `detected from the drawing's own dimension annotations (${det.evidence})` + (INS[parsed.insUnits] && INS[parsed.insUnits] !== det.unit ? `; the file header says ${INS[parsed.insUnits]} but the annotations disagree` : '') : null;
    const rough = dwgHints(dwg.extractDwgFacts ? dwg.extractDwgFacts(parsed, TO_M[decl || 'm'] || 1) : null);
    return { kind: 'dwg', name: file.name, parsed, ranked, unit: decl || 'm', declared: sure ? decl : null, house: isHouse(parsed), unitNote: note, rough };
  }
  const io = await loadIO();
  if (!io?.parseDXF) throw new Error('The DXF reader (src/io) is not available.');
  const parsed = io.parseDXF(await file.arrayBuffer());
  const ranked = findLand({ ...parsed, lines: parsed.entities.filter((e) => e.kind === 'poly' && !e.closed) });
  if (!ranked.length) throw new Error('No land boundary was found in this drawing.');
  const du = parsed.units, said = Object.keys(TO_M).find((u) => Math.abs(TO_M[u] / du.toMetres - 1) < 1e-6), fits = landUnit(ranked[0].area, said);
  return { kind: 'dxf', name: file.name, parsed, ranked, io, unit: fits && fits !== said ? fits : 'auto', declared: (!fits || fits === said) && !du?.guessed ? du?.name || null : null, house: isHouse(parsed), guessed: !!du?.guessed, rough: roughHints(io, parsed) };
}

const FT_M = 0.3048;
function dwgHints(F) {
  const hints = []; if (!F) return hints;
  if (F.plotTypes.length) {
    const top = F.plotTypes.slice(0, 7), tot = top.reduce((t, p) => t + p.rows, 0);
    hints.push({ label: 'Plot sizes in drawing', text: top.map((p) => `${p.wft}\u00d7${p.dft} ft (${p.rows} ${p.plots ? 'plots' : 'labels'})`).join(', '), apply: (b) => { b.__plotTypes = top.map((p) => ({ w: p.wft * FT_M, d: p.dft * FT_M, share: Math.round((p.rows / tot) * 100), label: `${p.wft}x${p.dft} ft` })); } });
  }
  if (F.roadWidths.length) {
    const w = F.roadWidths.map((r) => r.width), common = F.roadWidths[0].width, hi = Math.max(...w), lo = Math.min(...w.filter((x) => x >= 7)) || common;
    hints.push({ label: 'Road widths in drawing', text: F.roadWidths.map((r) => `${r.width} m (${r.count}\u00d7)`).join(', '), apply: (b) => { b.roads = { main: hi, street: common, lane: Math.min(common, lo), auto: false }; } });
  }
  if (F.gardens) hints.push({ label: 'Gardens in drawing', text: `${F.gardens} gardens`, apply: null });
  if (F.stpSqft) hints.push({ label: 'STP space in drawing', text: `${F.stpSqft.toLocaleString('en-IN')} sq ft (\u2248 ${Math.round(F.stpSqft * 0.0929)} m\u00b2)`, apply: null });
  return hints;
}

/** Adds lazily computed (cached) `context` = { roads:[{path,width,layer,...}] } and `roadSideEdges` (indices into cand.ring) to a candidate.
 *  Outside roads are found around the ring in the same frame as the ring (metres, shifted by `origin`). Never throws. */
function withContext(cand, parsed, opts) {
  let res = null;
  const get = () => (res ||= (() => { try { return extractContext(parsed, cand.ring, opts); } catch (e) { return { roads: [], roadSideEdges: [] }; } })());
  Object.defineProperty(cand, 'context', { enumerable: true, configurable: true, get: () => ({ roads: get().roads }) });
  Object.defineProperty(cand, 'roadSideEdges', { enumerable: true, configurable: true, get: () => get().roadSideEdges });
  return cand;
}

/** The land in metres, moved to its own corner, for the chosen drawing unit; best first. Another outline is only kept when it is really another piece of land: it holds a good part of the drawing and has a different size.
 *  Each also carries `context` ({roads}) and `roadSideEdges` for the outside/public roads drawn around it (computed on first access). */
export function buildCandidates(src) {
  const k = src.unit === 'auto' ? src.parsed.units?.toMetres || 1 : TO_M[src.unit], best = src.ranked[0], most = Math.max(...src.ranked.map((c) => c.holds)), kept = [];
  for (const c of src.ranked) if (c === best || (c.holds >= 0.5 * most && kept.every((o) => Math.abs(c.area / o.area - 1) > 0.05))) kept.push(c);
  return kept.slice(0, 4).map((c, i) => {
    const mx = Math.min(...c.ring.map((p) => p[0])) * k, my = Math.min(...c.ring.map((p) => p[1])) * k;
    const move = (r) => r.map(([x, y]) => [x * k - mx, y * k - my]);
    const id = src.kind === 'dxf' ? src.parsed.polygons.indexOf(c) : -1, holes = id < 0 ? [] : src.io.pickBoundary(src.parsed, { units: { toMetres: k }, id, recenter: true })?.holes || [];
    return withContext({ id: i, layer: c.layer, ring: ensureCCW(move(c.ring)), holes, areaM2: c.area * k * k, nPts: c.ring.length }, c.whole ? { ...src.parsed, ...src.parsed.whole } : src.parsed, { scale: k, origin: [mx, my], ...(c.block && { block: c.block }), layer: c.layer });
  });
}
function roughHints(io, parsed, unit) {
  let r; try { r = io.extractRoughData(parsed, unit && unit !== 'auto' ? { units: unit } : {}); } catch (e) { console.warn(e); return []; }
  const hints = [], add = (label, text, apply) => hints.push({ label, text, apply });
  if (r?.roadWidthsM?.length) {
    const w = r.roadWidthsM.slice(0, 3);
    add('Road widths', w.map((x) => x.toFixed(1) + ' m').join(', '), (b) => { b.roads.main = w[0]; if (w[1]) b.roads.street = w[1]; if (w[2]) b.roads.lane = w[2]; b.roads.auto = false; });
  }
  if (r?.plotSizes?.length) {
    const ps = r.plotSizes.slice(0, 5);
    add('Plot sizes', ps.map((p) => p.text || `${p.w}x${p.d} ${p.unit}`).join(', '), (b) => { b.__plotTypes = ps.map((p) => ({ w: p.wM, d: p.dM })); });
  }
  for (const a of (r?.areas || []).slice(0, 3)) add('Area noted', `${a.value} ${a.unit}${a.m2 ? ' (' + Math.round(a.m2).toLocaleString('en-IN') + ' m\u00b2)' : ''}`, null);
  if (r?.gates?.length) add('Gate / entry', r.gates.map((g) => g.text).join(', '), null);
  if (r?.north?.found) add('North arrow', `rotated ${Math.round(r.north.rotationDeg)} deg in the drawing`, null);
  for (const n of (r?.notes || []).slice(0, 4)) add('Drawing note', String(n), null);
  return hints;
}
export function refreshRough(src) { return src.kind === 'dxf' ? roughHints(src.io, src.parsed, src.unit) : []; }

/* ---------- 3D viewer ---------- */
export async function mountViewer(container, opts) {
  const mod = await loadViewer();
  if (!mod?.createViewer) return null;
  return mod.createViewer(container, opts);
}
