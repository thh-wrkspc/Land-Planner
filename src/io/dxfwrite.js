// Layout -> ASCII DXF writer.
//
// FORMAT CHOICE: AutoCAD R12 (AC1009) style - classic POLYLINE/VERTEX/SEQEND, TEXT, LINE; no handles, no
// subclass markers, no LWPOLYLINE/MTEXT. R12 is the lowest common denominator that AutoCAD (all versions),
// BricsCAD, LibreCAD, QCAD, DraftSight, Fusion and Rhino open without "recover" prompts, and it avoids the
// handle/BLOCK_RECORD/OBJECTS bookkeeping that makes hand-written R2000+ files fragile. $INSUNITS and $MEASUREMENT
// are still written in the HEADER (readers that know them honour them; R12 readers skip them).
// parseDXF() reads this output back (round-trip tested).
import { M_PER_FT, SQFT_PER_M2, ACRE_M2, ringCentroid, ringArea, asPolygons } from './geom.js';

// LAYER NAMES ARE A STABLE CONTRACT (CAD users build templates, plot styles and scripts on them): never rename; add new layers at the end only.
// UNITS: coordinates are in metres, local site coordinates (x east, y north, origin = the drawing's own origin, no geographic position); the header says
// $INSUNITS = 6 (metres), $MEASUREMENT = 1 (metric). With opts.units = 'ft' everything is converted to feet and $INSUNITS = 2.
// PLOT TEXT: PLOT_NO carries the plot number = the plot id without the "P-" prefix and without leading zeros (P-005 -> 5): the same number the plan, the 3D
// model and the schedule table show; the CSV 'id' column carries the full id (P-005). PLOT_AREA carries the area in sq ft / sq m, PLOT_DIM the edge lengths.
//   SITE_BOUNDARY  site outline (and holes)              ROADS          road polygons              ROAD_CENTRE  road centre lines (when the layout has them)
//   PLOTS          one closed polyline per plot          PLOT_NO        plot number (TEXT)         PLOT_AREA    plot area, three units (TEXT)
//   PLOT_DIM       width / depth of the plot (TEXT)      AMENITIES      amenity polygons           AMENITY_TEXT amenity name and area (TEXT)
//   GREEN          green / open-space polygons           ENTRY          gate marker and label      NORTH        north arrow (always +Y)
//   TITLE          title block with the land-budget figures (TEXT)
export const DXF_LAYERS = [
  ['SITE_BOUNDARY', 1], ['ROADS', 8], ['ROAD_CENTRE', 2], ['PLOTS', 30], ['PLOT_NO', 7], ['PLOT_AREA', 9],
  ['PLOT_DIM', 8], ['AMENITIES', 6], ['AMENITY_TEXT', 7], ['GREEN', 3], ['ENTRY', 5], ['NORTH', 7], ['TITLE', 7],
];

const ascii = (s) =>
  String(s ?? '')
    .replace(/²/g, '2')
    .replace(/×/g, 'x')
    .replace(/°/g, ' deg')
    .replace(/[–—]/g, '-')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7E]/g, '?');

const fmtInt = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const fmt1 = (n) => (Math.round(n * 10) / 10).toFixed(1);

function plotNumber(p, i) {
  const id = String(p.id ?? '');
  const m = /^[A-Za-z]*[-_ ]?0*(\d+)$/.exec(id);
  return m ? m[1] : id || String(i + 1);
}

/**
 * Write a Layout (see SPEC.md) as an ASCII DXF string.
 * @param {object} layout
 * @param {{units?:'m'|'ft', textHeight?:number (metres), includeDims?:boolean, includeCentreLines?:boolean,
 *          origin?:[number,number] (metres added to every coordinate), title?:string, eol?:string}} [opts]
 * @returns {string}
 */
export function writeDXF(layout, opts = {}) {
  const o = { units: 'm', textHeight: null, includeDims: true, includeCentreLines: true, origin: [0, 0], title: null, eol: '\r\n', ...opts };
  const ft = /^f/i.test(String(o.units));
  const U = ft ? 1 / M_PER_FT : 1; // metres -> output drawing units
  const [OX, OY] = o.origin || [0, 0];
  const L = layout || {};
  const site = L.site || {};
  const plots = L.plots || [];
  const roads = L.roads || [];
  const amenities = L.amenities || [];
  const greens = L.greens || [];
  const stats = L.stats || {};

  const out = [];
  const pair = (c, v) => { out.push(String(c).padStart(3, ' ')); out.push(String(v)); };
  const num = (v) => {
    let s = (Math.round(v * 1e5) / 1e5).toString();
    if (/e/i.test(s)) s = v.toFixed(5);
    return s;
  };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const track = (x, y) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
  const X = (x) => (x + OX) * U;
  const Y = (y) => (y + OY) * U;

  // ---- entity emitters (collected in `ents`, header/tables are written around them)
  const ents = [];
  const E = (c, v) => { ents.push(String(c).padStart(3, ' ')); ents.push(String(v)); };
  const polyline = (layer, ring, closed = true, color = null) => {
    if (!ring || ring.length < 2) return;
    E(0, 'POLYLINE'); E(8, layer); if (color != null) E(62, color);
    E(66, 1); E(10, '0.0'); E(20, '0.0'); E(30, '0.0'); E(70, closed ? 1 : 0);
    for (const p of ring) {
      const x = X(p[0]), y = Y(p[1]);
      track(x, y);
      E(0, 'VERTEX'); E(8, layer); E(10, num(x)); E(20, num(y)); E(30, '0.0');
    }
    E(0, 'SEQEND'); E(8, layer);
  };
  const line = (layer, a, b) => {
    const ax = X(a[0]), ay = Y(a[1]), bx = X(b[0]), by = Y(b[1]);
    track(ax, ay); track(bx, by);
    E(0, 'LINE'); E(8, layer); E(10, num(ax)); E(20, num(ay)); E(30, '0.0'); E(11, num(bx)); E(21, num(by)); E(31, '0.0');
  };
  // h in metres; align 'c' = centre/middle, 'l' = left/baseline
  const text = (layer, str, p, h, rot = 0, align = 'c') => {
    const s = ascii(str);
    if (!s) return;
    const x = X(p[0]), y = Y(p[1]);
    track(x, y);
    E(0, 'TEXT'); E(8, layer);
    E(10, num(x)); E(20, num(y)); E(30, '0.0'); E(40, num(h * U)); E(1, s);
    if (rot) E(50, num(rot));
    if (align === 'c') { E(72, 1); E(11, num(x)); E(21, num(y)); E(31, '0.0'); E(73, 2); }
  };
  const polysOf = (layer, poly) => { for (const p of asPolygons(poly)) { polyline(layer, p.outer, true); for (const h of p.holes) polyline(layer, h, true); } };

  // ---- text sizing
  const dims = plots.map((p) => Math.min(p.w || 0, p.d || 0)).filter((v) => v > 0).sort((a, b) => a - b);
  const medianDim = dims.length ? dims[Math.floor(dims.length / 2)] : 9;
  const TH = o.textHeight > 0 ? o.textHeight : Math.max(0.5, Math.min(1.4, medianDim * 0.11));

  // ---- site
  const outer = site.outer || [];
  polysOf('SITE_BOUNDARY', { outer, holes: site.holes || [] });
  let bb = null;
  for (const p of outer) bb = bb ? { minX: Math.min(bb.minX, p[0]), minY: Math.min(bb.minY, p[1]), maxX: Math.max(bb.maxX, p[0]), maxY: Math.max(bb.maxY, p[1]) } : { minX: p[0], minY: p[1], maxX: p[0], maxY: p[1] };
  if (!bb) {
    for (const p of plots) for (const q of p.outer || []) bb = bb ? { minX: Math.min(bb.minX, q[0]), minY: Math.min(bb.minY, q[1]), maxX: Math.max(bb.maxX, q[0]), maxY: Math.max(bb.maxY, q[1]) } : { minX: q[0], minY: q[1], maxX: q[0], maxY: q[1] };
  }
  bb = bb || { minX: 0, minY: 0, maxX: 100, maxY: 100 };
  const bw = bb.maxX - bb.minX, bh = bb.maxY - bb.minY, span = Math.max(bw, bh, 1);

  // ---- roads
  for (const r of roads) {
    polysOf('ROADS', r.polygon);
    if (o.includeCentreLines) {
      const c = r.centre || r.centreline || r.centerline || r.spine || r.axis;
      if (Array.isArray(c) && c.length >= 2) {
        if (Array.isArray(c[0][0])) for (const seg of c) polyline('ROAD_CENTRE', seg, false);
        else if (typeof c[0][0] === 'number') polyline('ROAD_CENTRE', c, false);
      } else if (c && c.a && c.b) line('ROAD_CENTRE', c.a, c.b);
    }
  }

  // ---- greens, amenities
  for (const g of greens) polysOf('GREEN', g.polygon);
  for (const a of amenities) {
    polysOf('AMENITIES', a.polygon);
    const polys = asPolygons(a.polygon);
    const anchor = a.anchor || (polys[0] ? ringCentroid(polys[0].outer) : null);
    if (anchor) {
      text('AMENITY_TEXT', a.name || a.kind || a.id, [anchor[0], anchor[1] + TH * 0.6], TH * 0.9);
      const ar = a.area || (polys[0] ? ringArea(polys[0].outer) : 0);
      if (ar) text('AMENITY_TEXT', `${fmtInt(ar)} sq m`, [anchor[0], anchor[1] - TH * 0.6], TH * 0.6);
    }
  }

  // ---- plots
  plots.forEach((p, i) => {
    const ring = p.outer || [];
    if (ring.length < 3) return;
    polyline('PLOTS', ring, true);
    const c = ringCentroid(ring);
    const area = p.area || ringArea(ring);
    text('PLOT_NO', plotNumber(p, i), [c[0], c[1] + TH * 0.9], TH);
    const ah = TH * 0.55, step = ah * 1.35;
    text('PLOT_AREA', `${fmtInt(area * SQFT_PER_M2)} sq ft`, [c[0], c[1] - ah * 0.2], ah);
    text('PLOT_AREA', `${fmt1(area)} sq m`, [c[0], c[1] - ah * 0.2 - step], ah);
    if (o.includeDims) {
      // find the edge matching frontEdge (else edge 0): width along it, depth along the next edge
      let fi = 0;
      const fe = p.frontEdge;
      if (fe && fe.length === 2) {
        const dEdge = (k) => {
          const a = ring[k], b = ring[(k + 1) % ring.length];
          return Math.min(Math.hypot(a[0] - fe[0][0], a[1] - fe[0][1]) + Math.hypot(b[0] - fe[1][0], b[1] - fe[1][1]), Math.hypot(a[0] - fe[1][0], a[1] - fe[1][1]) + Math.hypot(b[0] - fe[0][0], b[1] - fe[0][1]));
        };
        let best = Infinity;
        for (let k = 0; k < ring.length; k++) { const d = dEdge(k); if (d < best) { best = d; fi = k; } }
      }
      const edgeText = (k) => {
        const a = ring[k], b = ring[(k + 1) % ring.length];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        let ang = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
        if (ang > 90) ang -= 180; else if (ang < -90) ang += 180;
        const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        // nudge towards plot centre so the text sits inside
        const dx = c[0] - mx, dy = c[1] - my, dl = Math.hypot(dx, dy) || 1;
        const nudge = TH * 0.55;
        const label = ft ? `${(len / M_PER_FT).toFixed(1)}'` : `${len.toFixed(2)}`;
        text('PLOT_DIM', label, [mx + (dx / dl) * nudge, my + (dy / dl) * nudge], TH * 0.5, ang);
      };
      edgeText(fi);
      edgeText((fi + 1) % ring.length);
    }
  });

  // ---- entry marker
  const entry = site.entry;
  if (entry && entry.xy) {
    const n = entry.normal || [0, 1];
    const nl = Math.hypot(n[0], n[1]) || 1;
    const nx = n[0] / nl, ny = n[1] / nl;
    const w = (entry.width || 9) / 2;
    const [ex, ey] = entry.xy;
    line('ENTRY', [ex - ny * w, ey + nx * w], [ex + ny * w, ey - nx * w]);
    polyline('ENTRY', [[ex + nx * 3, ey + ny * 3], [ex - nx * 0.5 - ny * 1.5, ey - ny * 0.5 + nx * 1.5], [ex - nx * 0.5 + ny * 1.5, ey - ny * 0.5 - nx * 1.5]], true);
    text('ENTRY', 'ENTRY', [ex - nx * 3.5, ey - ny * 3.5], TH, 0);
  }

  // ---- north arrow (always +Y)
  {
    const S = Math.max(8, span * 0.07);
    const cx = bb.maxX + S * 1.6, cy = bb.maxY - S * 2.2;
    line('NORTH', [cx, cy], [cx, cy + S * 1.6]);
    polyline('NORTH', [[cx, cy + S * 1.7], [cx - S * 0.28, cy + S * 0.95], [cx + S * 0.28, cy + S * 0.95]], true);
    text('NORTH', 'N', [cx, cy + S * 2.1], Math.max(TH * 1.4, S * 0.35));
  }

  // ---- title block with stats
  {
    const siteArea = stats.siteArea || site.area || ringArea(outer);
    const plotCount = stats.plotCount ?? plots.length;
    const plotArea = stats.plotArea ?? plots.reduce((s, p) => s + (p.area || 0), 0);
    const pct = stats.pct || {};
    const lines = [];
    const title = o.title || [L.name, L.id && `(${L.id})`, L.style && `- ${L.style}`].filter(Boolean).join(' ') || 'COLONY LAYOUT';
    lines.push([title, 1.7]);
    lines.push([`Site area: ${fmtInt(siteArea)} sq m = ${(siteArea / ACRE_M2).toFixed(2)} acres = ${fmtInt(siteArea * SQFT_PER_M2)} sq ft`, 1]);
    lines.push([`Plots: ${plotCount}   Plot area: ${fmtInt(plotArea)} sq m   Efficiency: ${fmt1(stats.efficiency ?? (siteArea ? (plotArea / siteArea) * 100 : 0))}%   Corner plots: ${stats.cornerPlots ?? plots.filter((p) => p.corner).length}`, 1]);
    if (pct.plots != null) lines.push([`Plots ${fmt1(pct.plots)}%   Roads ${fmt1(pct.roads)}%   Amenities ${fmt1(pct.amenities)}%   Green ${fmt1(pct.green)}%`, 1]);
    if (stats.roadLength != null) lines.push([`Road length: ${fmtInt(stats.roadLength)} m   Blocks: ${stats.blocks ?? '-'}`, 1]);
    for (const t of stats.byType || []) lines.push([`Type ${t.typeId} (${t.label}): ${t.achieved} nos` + (t.requested != null ? ` of ${t.requested} requested` : ''), 0.9]);
    if (L.score && L.score.total != null) lines.push([`Score: ${Math.round(L.score.total)}/100`, 1]);
    let y = bb.minY - span * 0.04 - TH * 2;
    for (const [s, k] of lines) {
      text('TITLE', s, [bb.minX, y], TH * 1.1 * k, 0, 'l');
      y -= TH * 1.1 * k * 1.9;
    }
  }

  // ---- assemble
  const hdrVar = (name, ...pairs) => { pair(9, name); for (let i = 0; i < pairs.length; i += 2) pair(pairs[i], pairs[i + 1]); };
  if (x0 === Infinity) { x0 = y0 = 0; x1 = y1 = 100; }
  pair(0, 'SECTION'); pair(2, 'HEADER');
  hdrVar('$ACADVER', 1, 'AC1009');
  hdrVar('$INSBASE', 10, '0.0', 20, '0.0', 30, '0.0');
  hdrVar('$EXTMIN', 10, num(x0), 20, num(y0), 30, '0.0');
  hdrVar('$EXTMAX', 10, num(x1), 20, num(y1), 30, '0.0');
  hdrVar('$LIMMIN', 10, num(x0), 20, num(y0));
  hdrVar('$LIMMAX', 10, num(x1), 20, num(y1));
  hdrVar('$LUNITS', 70, 2);
  hdrVar('$LUPREC', 70, 3);
  hdrVar('$INSUNITS', 70, ft ? 2 : 6);
  hdrVar('$MEASUREMENT', 70, ft ? 0 : 1);
  pair(0, 'ENDSEC');

  pair(0, 'SECTION'); pair(2, 'TABLES');
  pair(0, 'TABLE'); pair(2, 'LTYPE'); pair(70, 1);
  pair(0, 'LTYPE'); pair(2, 'CONTINUOUS'); pair(70, 0); pair(3, 'Solid line'); pair(72, 65); pair(73, 0); pair(40, '0.0');
  pair(0, 'ENDTAB');
  pair(0, 'TABLE'); pair(2, 'LAYER'); pair(70, DXF_LAYERS.length + 1);
  pair(0, 'LAYER'); pair(2, '0'); pair(70, 0); pair(62, 7); pair(6, 'CONTINUOUS');
  for (const [name, color] of DXF_LAYERS) { pair(0, 'LAYER'); pair(2, name); pair(70, 0); pair(62, color); pair(6, 'CONTINUOUS'); }
  pair(0, 'ENDTAB');
  pair(0, 'TABLE'); pair(2, 'STYLE'); pair(70, 1);
  pair(0, 'STYLE'); pair(2, 'STANDARD'); pair(70, 0); pair(40, '0.0'); pair(41, '1.0'); pair(50, '0.0'); pair(71, 0); pair(42, '0.2'); pair(3, 'txt'); pair(4, '');
  pair(0, 'ENDTAB');
  pair(0, 'ENDSEC');

  pair(0, 'SECTION'); pair(2, 'BLOCKS'); pair(0, 'ENDSEC');

  pair(0, 'SECTION'); pair(2, 'ENTITIES');
  for (const s of ents) out.push(s);
  pair(0, 'ENDSEC');
  pair(0, 'EOF');
  return out.join(o.eol) + o.eol;
}
