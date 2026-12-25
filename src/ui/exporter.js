// Exports: drawing set (PDF) / A3 sheet / brochure / DXF / CSV / poster (PNG).
import { S, variant } from './state.js';
import { loadIO } from './adapters.js';
import { typeLabelOf, centroid } from './util.js';
import { getStatus, statusLabel } from './status.js';
import { PLC_LABELS } from '../engine/plc.js';
import { sizeVsType } from './cards.js';
import { nameOf, unit } from './words.js';

const theme = () => (S.ui.theme === 'dark' ? 'night' : 'day');
export function download(name, data, mime) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
const fname = (l, ext) => `colony-${l.id}-${l.name.replace(/\W+/g, '-').toLowerCase()}.${ext}`;
const str = (v) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));

/** every plot in one Excel-ready file, in words a client reads */
export function plotSheet(l) {
  const r1 = (v) => Math.round(v * 10) / 10, face = { N: 'North', NE: 'North-east', E: 'East', SE: 'South-east', S: 'South', SW: 'South-west', W: 'West', NW: 'North-west' };
  const why = (p) => (p.plc?.tags || []).map((t) => PLC_LABELS[t] || t).join(', ');
  const head = ['Plot', 'Size', 'Area (sq ft)', 'Area (sq m)', 'Sides, front first (ft)', 'Facing', 'Corner', 'Garden side', 'Extra price (%)', 'Extra price for', 'Status'];
  const rows = l.plots.map((p) => [String(p.id).replace(/^P-0*/, ''), typeLabelOf(l, p), Math.round(p.area / 0.09290304), r1(p.area),
    (p.sides?.length ? p.sides : [p.w, p.d]).map((v) => r1(v / 0.3048)).join(' / '), S.brief.northConfirmed ? face[p.facing] || p.facing || '' : 'North not set', p.corner ? 'Yes' : 'No', p.onPark ? 'Yes' : 'No', p.plc?.pct || 0, why(p), statusLabel(getStatus(l, p.id))]);
  return '\ufeff' + [head, ...rows].map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(',')).join('\r\n') + '\r\n';
}
/* ---- fallback (used only when the io writer is missing) ---- */
function fbDXF(l) {
  // Minimal but valid R12 ASCII DXF: header ($INSUNITS = 6 metres, $EXTMIN / $EXTMAX), layer table, TEXT for plot numbers and amenity names.
  // Layer names are the same as the main writer in src/io/dxfwrite.js (DXF_LAYERS; documented there): SITE_BOUNDARY, ROADS, PLOTS, PLOT_NO, AMENITIES, AMENITY_TEXT, GREEN. Plot text = plot id without "P-" and zero padding.
  const pairs = []; const P = (c, v) => pairs.push(String(c).padStart(3, ' '), String(v));
  const ents = []; const E = (c, v) => ents.push(String(c).padStart(3, ' '), String(v));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; const trk = (x, y) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
  const n3 = (v) => (Math.round(v * 1000) / 1000).toString();
  const ascii = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\u00b2/g, '2').replace(/[^\x20-\x7E]/g, '?');
  const poly = (r, layer) => { if (!r || r.length < 2) return; E(0, 'POLYLINE'); E(8, layer); E(66, 1); E(10, '0.0'); E(20, '0.0'); E(30, '0.0'); E(70, 1); for (const p of r) { trk(p[0], p[1]); E(0, 'VERTEX'); E(8, layer); E(10, n3(p[0])); E(20, n3(p[1])); E(30, '0.0'); } E(0, 'SEQEND'); E(8, layer); };
  const rings = (g, layer) => { poly(g.outer, layer); (g.holes || []).forEach((h) => poly(h, layer)); };
  const dims = l.plots.map((p) => Math.min(p.w || 0, p.d || 0)).filter((v) => v > 0).sort((a, b) => a - b), th = Math.max(0.5, Math.min(1.4, (dims[Math.floor(dims.length / 2)] || 9) * 0.11));
  const text = (s, c, h, layer) => { const t = ascii(s); if (!t) return; trk(c[0], c[1]); E(0, 'TEXT'); E(8, layer); E(10, n3(c[0])); E(20, n3(c[1])); E(30, '0.0'); E(40, n3(h)); E(1, t); E(72, 1); E(11, n3(c[0])); E(21, n3(c[1])); E(31, '0.0'); E(73, 2); };
  rings({ outer: l.site.outer, holes: l.site.holes }, 'SITE_BOUNDARY'); l.roads.forEach((r) => rings(r.polygon, 'ROADS')); l.greens.forEach((g) => rings(g.polygon, 'GREEN'));
  l.amenities.forEach((a) => { rings(a.polygon, 'AMENITIES'); text(a.name || a.kind, a.anchor || centroid(a.polygon.outer), th * 0.9, 'AMENITY_TEXT'); });
  l.plots.forEach((p) => { poly(p.outer, 'PLOTS'); text(String(p.id).replace(/^P-0*/, ''), centroid(p.outer), th, 'PLOT_NO'); });
  if (x0 === Infinity) { x0 = y0 = 0; x1 = y1 = 100; }
  P(0, 'SECTION'); P(2, 'HEADER'); P(9, '$ACADVER'); P(1, 'AC1009'); P(9, '$EXTMIN'); P(10, n3(x0)); P(20, n3(y0)); P(30, '0.0'); P(9, '$EXTMAX'); P(10, n3(x1)); P(20, n3(y1)); P(30, '0.0');
  P(9, '$INSUNITS'); P(70, 6); P(9, '$MEASUREMENT'); P(70, 1); P(0, 'ENDSEC');
  P(0, 'SECTION'); P(2, 'TABLES'); P(0, 'TABLE'); P(2, 'LTYPE'); P(70, 1); P(0, 'LTYPE'); P(2, 'CONTINUOUS'); P(70, 0); P(3, 'Solid line'); P(72, 65); P(73, 0); P(40, '0.0'); P(0, 'ENDTAB');
  const LAYERS = [['SITE_BOUNDARY', 1], ['ROADS', 8], ['PLOTS', 30], ['PLOT_NO', 7], ['AMENITIES', 6], ['AMENITY_TEXT', 7], ['GREEN', 3]];
  P(0, 'TABLE'); P(2, 'LAYER'); P(70, LAYERS.length + 1); P(0, 'LAYER'); P(2, '0'); P(70, 0); P(62, 7); P(6, 'CONTINUOUS');
  for (const [n, c] of LAYERS) { P(0, 'LAYER'); P(2, n); P(70, 0); P(62, c); P(6, 'CONTINUOUS'); }
  P(0, 'ENDTAB'); P(0, 'TABLE'); P(2, 'STYLE'); P(70, 1); P(0, 'STYLE'); P(2, 'STANDARD'); P(70, 0); P(40, '0.0'); P(41, '1.0'); P(50, '0.0'); P(71, 0); P(42, '0.2'); P(3, 'txt'); P(4, ''); P(0, 'ENDTAB'); P(0, 'ENDSEC');
  P(0, 'SECTION'); P(2, 'ENTITIES'); pairs.push(...ents); P(0, 'ENDSEC'); P(0, 'EOF');
  return pairs.join('\r\n') + '\r\n';
}

async function viaIO(fn, l, fallback) {
  const io = await loadIO();
  if (io?.[fn]) { try { return await io[fn](l, { theme: theme(), brief: S.brief, plotStatus: (p) => getStatus(l, p.id), sides: true, sizeVsType: (p) => sizeVsType(p)?.pct ?? null }); } catch (e) { console.warn(fn, e); } }
  return fallback();
}

export async function exportAs(kind) {
  const l = variant(); if (!l) throw new Error('Generate layouts first.');
  switch (kind) {
    case 'drawings': {
      const { drawingSetPdf } = await import('../io/drawingset.js');
      const pdf = await drawingSetPdf(l, paper());
      return download(fname(l, 'pdf').replace('.pdf', '-drawing-set.pdf'), pdf, 'application/pdf');
    }
    case 'a3': { const { onePagePdf } = await import('../io/drawingset.js'); return download(fname(l, 'pdf').replace('.pdf', '-a3.pdf'), await onePagePdf(l, paper()), 'application/pdf'); }
    case 'dxf': return download(fname(l, 'dxf'), str(await viaIO('writeDXF', l, () => fbDXF(l))), 'application/dxf');
    case 'csv': return download(fname(l, 'csv'), plotSheet(l), 'text/csv');
    case 'png': return exportPNG(l);
    case 'sheet': return brochure(l);
  }
}

/** the drawing, plan and plot schedule of the layout on screen, as stored with the saved project */
export async function outputFiles() {
  const l = variant(); if (!l) return [];
  return [
    { name: fname(l, 'dxf'), text: str(await viaIO('writeDXF', l, () => fbDXF(l))) },
    { name: fname(l, 'csv'), text: plotSheet(l) },
  ];
}

const today = () => new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
/** the name on paper: the built-in fonts of a PDF only have Latin letters */
const paper = () => ({ project: nameOf(S.siteMeta?.name) || 'Colony layout', date: today(), northDeg: S.brief.northDeg || 0, northConfirmed: !!S.brief.northConfirmed });
async function exportPNG(l) {
  const { poster } = await import('./poster.js'), c = await poster(l, { name: paper().project, northDeg: S.brief.northConfirmed ? S.brief.northDeg || 0 : null });
  return download(fname(l, 'png'), await new Promise((res) => c.toBlob(res, 'image/png')));
}
async function brochure(l) {
  const [{ brochurePictures }, { brochurePdf }] = await Promise.all([import('./poster.js'), import('../io/brochure.js')]);
  const pics = await brochurePictures(l);
  return download(fname(l, 'pdf').replace('.pdf', '-brochure.pdf'), await brochurePdf(l, { ...paper(), ...pics, metric: unit() === 'sqm', types: (S.result?.brief || S.brief).plotTypes }), 'application/pdf');
}
