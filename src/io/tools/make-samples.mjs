// Generates samples/site_lshape.dxf, samples/site_rect.dxf, samples/site_irregular.dxf (deterministic).
// Run:  node src/io/tools/make-samples.mjs
// (Node-only script - uses fs - which is why it lives outside the browser-safe src/io/*.js files.)
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tessellateBulges } from '../dxf.js';
import { signedArea } from '../geom.js';

const outDir = fileURLToPath(new URL('../../../samples/', import.meta.url));
mkdirSync(outDir, { recursive: true });

// ------------------------------------------------------------------ tiny DXF builder
class Dxf {
  constructor({ version = 'AC1009', insunits = 6, eol = '\r\n', layers = [], codepage = 'ANSI_1252' }) {
    this.version = version; this.insunits = insunits; this.eol = eol; this.layers = layers; this.codepage = codepage;
    this.ents = [];
    this.h = 0x100;
    this.r2000 = version !== 'AC1009';
  }
  handle() { return (this.h++).toString(16).toUpperCase(); }
  e(c, v) { this.ents.push(String(c).padStart(3), String(v)); }
  start(type, layer, sub) {
    this.e(0, type);
    if (this.r2000) { this.e(5, this.handle()); this.e(100, 'AcDbEntity'); }
    this.e(8, layer);
    if (this.r2000 && sub) this.e(100, sub);
  }
  poly(layer, pts, closed) {
    if (this.r2000) {
      this.start('LWPOLYLINE', layer, 'AcDbPolyline');
      this.e(90, pts.length); this.e(70, closed ? 1 : 0); this.e(43, '0.0');
      for (const p of pts) { this.e(10, p[0].toFixed(4)); this.e(20, p[1].toFixed(4)); }
    } else {
      this.start('POLYLINE', layer);
      this.e(66, 1); this.e(10, '0.0'); this.e(20, '0.0'); this.e(30, '0.0'); this.e(70, closed ? 1 : 0);
      for (const p of pts) { this.e(0, 'VERTEX'); this.e(8, layer); this.e(10, p[0].toFixed(4)); this.e(20, p[1].toFixed(4)); this.e(30, '0.0'); }
      this.e(0, 'SEQEND'); this.e(8, layer);
    }
  }
  line(layer, a, b, prec = 4) {
    this.start('LINE', layer, 'AcDbLine');
    this.e(10, a[0].toFixed(prec)); this.e(20, a[1].toFixed(prec)); this.e(30, '0.0');
    this.e(11, b[0].toFixed(prec)); this.e(21, b[1].toFixed(prec)); this.e(31, '0.0');
  }
  arc(layer, c, r, a0deg, a1deg) {
    this.start('ARC', layer, 'AcDbCircle');
    this.e(10, c[0].toFixed(6)); this.e(20, c[1].toFixed(6)); this.e(30, '0.0'); this.e(40, r.toFixed(6));
    this.e(100, 'AcDbArc'); this.e(50, a0deg.toFixed(6)); this.e(51, a1deg.toFixed(6));
  }
  text(layer, s, p, h, rot = 0) {
    this.start('TEXT', layer, 'AcDbText');
    this.e(10, p[0].toFixed(4)); this.e(20, p[1].toFixed(4)); this.e(30, '0.0'); this.e(40, h); this.e(1, s);
    if (rot) this.e(50, rot);
    if (this.r2000) this.e(100, 'AcDbText');
  }
  mtext(layer, s, p, h) {
    this.start('MTEXT', layer, 'AcDbMText');
    this.e(10, p[0].toFixed(4)); this.e(20, p[1].toFixed(4)); this.e(30, '0.0'); this.e(40, h); this.e(41, 60); this.e(71, 1); this.e(1, s);
  }
  toString() {
    const o = [];
    const pr = (c, v) => o.push(String(c).padStart(3), String(v));
    pr(0, 'SECTION'); pr(2, 'HEADER');
    pr(9, '$ACADVER'); pr(1, this.version);
    pr(9, '$DWGCODEPAGE'); pr(3, this.codepage);
    pr(9, '$INSUNITS'); pr(70, this.insunits);
    pr(9, '$MEASUREMENT'); pr(70, this.insunits === 2 ? 0 : 1);
    pr(0, 'ENDSEC');
    pr(0, 'SECTION'); pr(2, 'TABLES');
    pr(0, 'TABLE'); pr(2, 'LAYER'); pr(70, this.layers.length + 1);
    for (const [name, color] of [['0', 7], ...this.layers]) {
      pr(0, 'LAYER'); if (this.r2000) { pr(5, this.handle()); pr(100, 'AcDbSymbolTableRecord'); pr(100, 'AcDbLayerTableRecord'); }
      pr(2, name); pr(70, 0); pr(62, color); pr(6, 'CONTINUOUS');
    }
    pr(0, 'ENDTAB'); pr(0, 'ENDSEC');
    pr(0, 'SECTION'); pr(2, 'ENTITIES');
    const s = o.join(this.eol) + this.eol + this.ents.join(this.eol) + this.eol;
    return s + ['  0', 'ENDSEC', '  0', 'EOF'].join(this.eol) + this.eol;
  }
}

function scaleToArea(pts, bulges, targetArea) {
  const verts = pts.map((p, i) => ({ x: p[0], y: p[1], b: bulges[i] || 0 }));
  const a = Math.abs(signedArea(tessellateBulges(verts, true, (1 * Math.PI) / 180)));
  const k = Math.sqrt(targetArea / a);
  return pts.map((p) => [p[0] * k, p[1] * k]);
}

// ------------------------------------------------------------------ 1. L-shaped ~4 acre site (metres, R2000 style)
{
  const base = [
    [0, 0], [62, -3], [64, 30], [100, 34], [104, -6], [152, -10], [156, 38], [120, 52], [118, 76], [165, 84], [160, 155], [18, 150], [8, 88], [34, 74], [30, 44], [-4, 34],
  ];
  const ring = scaleToArea(base, [], 16187).map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]);
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const d = new Dxf({ version: 'AC1015', insunits: 6, eol: '\r\n', layers: [['SITE_BOUNDARY', 1], ['BORDER', 8], ['EXISTING ROAD', 2], ['ANNOTATION', 7], ['NORTH', 7]] });
  d.poly('BORDER', [[minX - 60, minY - 50], [maxX + 70, minY - 50], [maxX + 70, maxY + 60], [minX - 60, maxY + 60]], true);
  d.poly('SITE_BOUNDARY', ring, true);
  // existing public roads: along the west and north sides (outside the boundary)
  const wx = minX - 16, ny = maxY + 14;
  d.poly('EXISTING ROAD', [[wx, ny + 4], [wx, minY + 20], [wx + 6, minY - 10]], false);
  d.poly('EXISTING ROAD', [[wx - 4, ny], [maxX + 10, ny], [maxX + 30, ny - 4]], false);
  d.poly('EXISTING ROAD', [[wx + 12, ny - 12], [maxX + 5, ny - 12]], false);
  d.text('ANNOTATION', '12 M WIDE ROAD', [wx - 3, (minY + maxY) / 2], 2.5, 90);
  d.text('ANNOTATION', 'EXISTING ROAD 18.0M', [(minX + maxX) / 2 - 30, ny + 3], 2.5);
  d.text('ANNOTATION', 'SITE AREA = 4.0 ACRES (16187 SQ.M)', [minX + 5, maxY + 28], 3);
  d.text('ANNOTATION', "PLOT SIZES: 30'x50' & 40'x60'", [minX + 5, maxY + 38], 2.5);
  d.text('ANNOTATION', '9.14 X 15.24 M PLOTS', [minX + 5, maxY + 44], 2.5);
  d.text('ANNOTATION', 'MAIN GATE / ENTRY', [maxX - 70, maxY - 4], 2.5);
  d.mtext('ANNOTATION', '{\\fArial|b1;SURVEY NO. 45/2}\\PVILLAGE: SAMPLEPUR\\PNORTH SIDE: 18 M ROAD', [maxX - 40, minY + 10], 2.5);
  d.line('NORTH', [maxX + 40, maxY - 40], [maxX + 40, maxY - 15]);
  d.line('NORTH', [maxX + 40, maxY - 15], [maxX + 37, maxY - 22]);
  d.line('NORTH', [maxX + 40, maxY - 15], [maxX + 43, maxY - 22]);
  d.text('NORTH', 'N', [maxX + 38.5, maxY - 10], 4);
  writeFileSync(outDir + 'site_lshape.dxf', d.toString());
}

// ------------------------------------------------------------------ 2. rectangular site, 180 x 90 m (R12 style, LF)
{
  const d = new Dxf({ version: 'AC1009', insunits: 6, eol: '\n', layers: [['BOUNDARY', 1], ['ROAD', 8], ['NOTES', 7]] });
  d.poly('BOUNDARY', [[0, 0], [180, 0], [180, 90], [0, 90]], true);
  d.poly('BOUNDARY', [[120, 40], [132, 40], [132, 50], [120, 50]], true); // existing well / HT pole enclosure -> hole
  d.line('ROAD', [-20, -9], [200, -9]);
  d.line('ROAD', [-20, -21], [200, -21]);
  d.text('NOTES', 'ROAD 12M', [60, -16], 3);
  d.text('NOTES', 'PLOT BOUNDARY - 180 X 90 M', [10, 95], 3);
  d.text('NOTES', 'AREA 1.62 HECTARES', [10, 100], 3);
  d.text('NOTES', 'N', [-10, 80], 5);
  writeFileSync(outDir + 'site_rect.dxf', d.toString());
}

// ------------------------------------------------------------------ 3. irregular site in FEET, loose LINE/ARC boundary
{
  const base = [[0, 0], [310, 22], [352, 190], [300, 330], [150, 372], [20, 300], [-18, 140]];
  const bul = [0, 0, 0.28, 0, 0, 0, 0]; // side 2->3 is a curved (arc) boundary
  const ring = scaleToArea(base, bul, 108900); // 2.5 acres in sq ft
  const OX = 5230.5, OY = 8120.25;
  const P = ring.map((p) => [p[0] + OX, p[1] + OY]);
  const d = new Dxf({ version: 'AC1009', insunits: 2, eol: '\r\n', layers: [['PLOT LINE', 1], ['EXISTING ROAD', 2], ['NOTES', 7], ['TREES', 3]] });
  const n = P.length;
  for (let i = 0; i < n; i++) {
    const a = P[i], b = P[(i + 1) % n];
    // sub-tolerance noise on endpoints to prove stitching tolerance (< 1e-3 ft)
    const jitter = (p, k) => [p[0] + (((i * 7 + k * 3) % 5) - 2) * 1.5e-4, p[1] + (((i * 5 + k * 11) % 5) - 2) * 1.5e-4];
    if (bul[i]) {
      const th = 4 * Math.atan(bul[i]);
      const c = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const off = c / 2 / Math.tan(th / 2);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const C = [m[0] + (-(b[1] - a[1]) / c) * off, m[1] + ((b[0] - a[0]) / c) * off];
      const r = Math.hypot(a[0] - C[0], a[1] - C[1]);
      const a0 = (Math.atan2(a[1] - C[1], a[0] - C[0]) * 180) / Math.PI;
      const a1 = (Math.atan2(b[1] - C[1], b[0] - C[0]) * 180) / Math.PI;
      d.arc('PLOT LINE', C, r, a0, a1);
    } else {
      // alternate direction of drawing so lines are not all head-to-tail
      if (i % 2 === 0) d.line('PLOT LINE', jitter(a, 0), jitter(b, 1), 5);
      else d.line('PLOT LINE', jitter(b, 1), jitter(a, 0), 5);
    }
  }
  // existing road along the south and east sides
  d.line('EXISTING ROAD', [P[0][0] - 60, P[0][1] - 50], [P[1][0] + 40, P[1][1] - 55]);
  d.line('EXISTING ROAD', [P[1][0] + 40, P[1][1] - 55], [P[2][0] + 70, P[2][1] + 10]);
  d.line('EXISTING ROAD', [P[0][0] - 60, P[0][1] - 80], [P[1][0] + 70, P[1][1] - 85]);
  d.text('NOTES', "40 FT WIDE ROAD", [P[0][0] + 60, P[0][1] - 40], 6);
  d.text('NOTES', 'AREA: 2.5 ACRES (108,900 SQ.FT.)', [P[5][0], P[5][1] + 40], 7);
  d.text('NOTES', "PLOTS 30'x50' / 40'x60'", [P[5][0], P[5][1] + 52], 6);
  d.text('NOTES', 'ENTRY FROM SOUTH ROAD', [P[0][0] + 100, P[0][1] + 20], 5);
  d.text('NOTES', 'N 12%%d E', [P[3][0] + 30, P[3][1]], 8);
  d.text('NOTES', 'N', [P[2][0] + 90, P[2][1] + 60], 14);
  d.text('NOTES', '° survey ref. 22/B (Gat No. 117)', [P[4][0], P[4][1] + 20], 5);
  for (let i = 0; i < 4; i++) {
    d.start('CIRCLE', 'TREES');
    d.e(10, (P[0][0] + 100 + i * 25).toFixed(3)); d.e(20, (P[0][1] + 80).toFixed(3)); d.e(30, '0.0'); d.e(40, '4.0');
  }
  writeFileSync(outDir + 'site_irregular.dxf', Buffer.from(d.toString(), 'latin1'));
}
console.log('samples written to', outDir);
