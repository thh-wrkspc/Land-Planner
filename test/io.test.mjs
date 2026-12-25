import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDXF, pickBoundary, listCandidates, extractRoughData, writeDXF, writeCSV, writeSVG, writeGeoJSON, summaryText,
  guessUnits, cleanMText, decodeDXF, tessellateBulges,
} from '../src/io/index.js';

// ------------------------------------------------------------------ helpers
const pairs = (...a) => a.map((v, i) => (i % 2 ? String(v) : String(v).padStart(3))).join('\n');
const P = (code, val) => pairs(code, val);
/** Build a DXF text from entity strings. */
function dxf(entities, { insunits, extraHeader = '', eol = '\n', blocks = '', measurement } = {}) {
  const head = [P(9, '$ACADVER'), P(1, 'AC1015')];
  if (insunits != null) head.push(P(9, '$INSUNITS'), P(70, insunits));
  if (measurement != null) head.push(P(9, '$MEASUREMENT'), P(70, measurement));
  if (extraHeader) head.push(extraHeader);
  const s = [
    P(0, 'SECTION'), P(2, 'HEADER'), ...head, P(0, 'ENDSEC'),
    blocks ? [P(0, 'SECTION'), P(2, 'BLOCKS'), blocks, P(0, 'ENDSEC')].join('\n') : '',
    P(0, 'SECTION'), P(2, 'ENTITIES'), ...entities, P(0, 'ENDSEC'), P(0, 'EOF'),
  ].filter(Boolean).join('\n') + '\n';
  return eol === '\n' ? s : s.replace(/\n/g, eol);
}
const lwpoly = (layer, pts, closed = true, bulges = []) =>
  [P(0, 'LWPOLYLINE'), P(8, layer), P(90, pts.length), P(70, closed ? 1 : 0), ...pts.flatMap((p, i) => [P(10, p[0]), P(20, p[1]), ...(bulges[i] ? [P(42, bulges[i])] : [])])].join('\n');
const line = (layer, a, b) => [P(0, 'LINE'), P(8, layer), P(10, a[0]), P(20, a[1]), P(30, 0), P(11, b[0]), P(21, b[1]), P(31, 0)].join('\n');
const arc = (layer, c, r, a0, a1) => [P(0, 'ARC'), P(8, layer), P(10, c[0]), P(20, c[1]), P(40, r), P(50, a0), P(51, a1)].join('\n');
const text = (layer, s, p, h = 2) => [P(0, 'TEXT'), P(8, layer), P(10, p[0]), P(20, p[1]), P(40, h), P(1, s)].join('\n');
const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const area = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };

/** Synthetic Layout per SPEC.md: 120 x 80 m site, 2 rows x 5 plots of 9.144 x 15.24, a road, a road loop with a hole, an amenity, a green. */
function makeLayout() {
  const W = 9.144, D = 15.24;
  const plots = [];
  let n = 1;
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 5; i++) {
      const x = 10 + i * W, y = row === 0 ? 10 : 46 + 0;
      plots.push({
        id: 'P-' + String(n++).padStart(3, '0'), typeId: 'A', label: '30x50 ft', w: W, d: D, area: W * D,
        outer: rect(x, y, W, D), frontEdge: row === 0 ? [[x, y + D], [x + W, y + D]] : [[x, y], [x + W, y]],
        facing: row === 0 ? 'N' : 'S', corner: i === 0 || i === 4, block: 'B' + (row + 1), onPark: false, flags: [],
      });
    }
  }
  const roadA = { outer: rect(0, 30, 120, 12), holes: [] };
  const loop = { outer: rect(60, 50, 50, 25), holes: [rect(68, 58, 34, 9)] };
  return {
    id: 'V1', style: 'grid', name: 'Gridiron', short: 'test layout', logic: 'because', moves: ['move one'], tradeoff: 'none',
    params: { theta: 0 },
    site: { outer: rect(0, 0, 120, 80), holes: [], area: 9600, perimeter: 400, entry: { xy: [60, 0], normal: [0, 1], width: 12 } },
    roads: [
      { id: 'R1', kind: 'main', width: 12, polygon: roadA, length: 120 },
      { id: 'R2', kind: 'loop', width: 9, polygon: loop, length: 150 },
    ],
    plots,
    amenities: [{ id: 'A1', kind: 'clubhouse', name: 'Club House', area: 300, polygon: { outer: rect(5, 60, 20, 15), holes: [] }, anchor: [15, 67.5] }],
    greens: [{ id: 'G1', kind: 'pocket', area: 100, polygon: { outer: rect(30, 60, 10, 10), holes: [] } }],
    stats: {
      siteArea: 9600, plotCount: 10, plotArea: 10 * W * D, roadArea: 1440 + 1250 - 306, amenityArea: 300, greenArea: 100, otherArea: 0,
      pct: { plots: 14.5, roads: 25, amenities: 3.1, green: 1 }, efficiency: 14.5, cornerPlots: 4,
      byType: [{ typeId: 'A', label: '30x50 ft', requested: 10, achieved: 10, area: 10 * W * D }], avgPlotArea: W * D, minPlot: W * D, maxPlot: W * D, roadLength: 270, blocks: 2,
    },
    score: { total: 71.4, parts: { yield: 60, green: 40 } },
    warnings: ['green below target'],
  };
}

// ------------------------------------------------------------------ writeDXF -> parseDXF round trip
test('round-trip: writeDXF -> parseDXF finds plots, roads, site, texts (metres)', () => {
  const layout = makeLayout();
  const s = writeDXF(layout);
  assert.match(s, /\$INSUNITS\r?\n\s*70\r?\n\s*6/);
  assert.ok(s.trimEnd().endsWith('EOF'));
  const p = parseDXF(s);
  assert.equal(p.units.code, 6);
  assert.equal(p.units.guessed, false);
  assert.equal(p.units.toMetres, 1);
  const names = p.layers.map((l) => l.name);
  for (const nm of ['SITE_BOUNDARY', 'ROADS', 'PLOTS', 'PLOT_NO', 'PLOT_AREA', 'PLOT_DIM', 'AMENITIES', 'GREEN', 'NORTH', 'TITLE']) assert.ok(names.includes(nm), 'layer ' + nm);
  const plots = p.polygons.filter((q) => q.layer === 'PLOTS');
  assert.equal(plots.length, 10);
  for (const q of plots) assert.ok(Math.abs(q.area - 9.144 * 15.24) < 1e-3, 'plot area ' + q.area);
  const site = p.polygons.filter((q) => q.layer === 'SITE_BOUNDARY');
  assert.equal(site.length, 1);
  assert.ok(Math.abs(site[0].area - 9600) < 1e-6);
  assert.equal(p.polygons.filter((q) => q.layer === 'ROADS').length, 3); // 2 outers + 1 hole
  assert.equal(p.polygons.filter((q) => q.layer === 'AMENITIES').length, 1);
  const nums = p.texts.filter((t) => t.layer === 'PLOT_NO').map((t) => t.text);
  assert.deepEqual(nums.sort((a, b) => a - b), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'].sort((a, b) => a - b));
  const areaTxt = p.texts.filter((t) => t.layer === 'PLOT_AREA').map((t) => t.text);
  assert.ok(areaTxt.some((t) => /1500 sq ft|1,500 sq ft/.test(t)), 'sq ft text: ' + areaTxt.slice(0, 3));
  assert.ok(areaTxt.some((t) => /sq ft/.test(t)) && areaTxt.some((t) => /sq m/.test(t)));
  assert.ok(p.texts.some((t) => t.layer === 'TITLE' && /Gridiron/.test(t.text)));
  assert.ok(p.texts.some((t) => t.layer === 'PLOT_DIM'));

  const b = pickBoundary(p);
  assert.equal(b.layer, 'SITE_BOUNDARY');
  assert.ok(Math.abs(b.areaM2 - 9600) < 1e-6);
  assert.ok(area(b.outer) > 0, 'outer is CCW');
  const bp = pickBoundary(p, { layer: 'PLOTS' });
  assert.equal(bp.layer, 'PLOTS');
});

test('round-trip in feet: header says feet and boundary converts back to the same metres', () => {
  const layout = makeLayout();
  const p = parseDXF(writeDXF(layout, { units: 'ft', includeDims: false }));
  assert.equal(p.units.code, 2);
  assert.ok(Math.abs(p.units.toMetres - 0.3048) < 1e-12);
  const b = pickBoundary(p, { layer: 'SITE_BOUNDARY' });
  assert.ok(Math.abs(b.areaM2 - 9600) < 0.01, 'areaM2 ' + b.areaM2);
  assert.ok(p.texts.filter((t) => t.layer === 'PLOT_DIM').length === 0);
  const plot = p.polygons.find((q) => q.layer === 'PLOTS');
  assert.ok(Math.abs(plot.area * 0.3048 * 0.3048 - 9.144 * 15.24) < 1e-3);
});

test('writeDXF is robust to sparse layouts and non-ASCII text', () => {
  const s = writeDXF({ site: { outer: rect(0, 0, 50, 50) }, name: 'T\u00E9st \u00B2 \u2013 x' });
  assert.ok(/^[\x00-\x7F]*$/.test(s), 'ASCII only');
  const p = parseDXF(s);
  assert.equal(pickBoundary(p).areaM2, 2500);
  assert.doesNotThrow(() => writeDXF({}));
  assert.doesNotThrow(() => writeDXF(null));
});

test('writeDXF origin option offsets all coordinates', () => {
  const p = parseDXF(writeDXF({ site: { outer: rect(0, 0, 10, 10) } }, { origin: [1000, 2000] }));
  const b = pickBoundary(p);
  assert.deepEqual([b.outer[0][0], b.outer[0][1]], [1000, 2000]);
  const r = pickBoundary(p, { recenter: true });
  assert.deepEqual(r.origin, [1000, 2000]);
  assert.deepEqual(r.outer[0], [0, 0]);
});

// ------------------------------------------------------------------ bulge / arcs / curves
test('LWPOLYLINE bulge tessellates into an arc (full circle from two bulge-1 vertices)', () => {
  const s = dxf([lwpoly('CIRC', [[0, 0], [10, 0]], true, [1, 1])], { insunits: 6 });
  const p = parseDXF(s);
  assert.equal(p.polygons.length, 1);
  const a = p.polygons[0].area;
  assert.ok(Math.abs(a - Math.PI * 25) / (Math.PI * 25) < 2e-3, 'area ' + a);
  assert.ok(p.polygons[0].ring.length > 40);
});

test('bulge sign: positive bulge bows to the right of the travel direction (CCW arc)', () => {
  const pts = tessellateBulges([{ x: 0, y: 0, b: 1 }, { x: 10, y: 0, b: 0 }], false);
  const minY = Math.min(...pts.map((q) => q[1]));
  assert.ok(Math.abs(minY - -5) < 1e-6, 'semicircle below the chord, got ' + minY);
  const neg = tessellateBulges([{ x: 0, y: 0, b: -1 }, { x: 10, y: 0, b: 0 }], false);
  assert.ok(Math.abs(Math.max(...neg.map((q) => q[1])) - 5) < 1e-6);
});

test('rounded rectangle with bulged corners has area between rectangle and its bounding box', () => {
  // 20 x 10 rectangle whose short sides are semicircles (stadium): area = 10*10 + pi*25
  const s = dxf([lwpoly('S', [[0, 0], [10, 0], [10, 10], [0, 10]], true, [0, 1, 0, 1])], { insunits: 6 });
  const a = parseDXF(s).polygons[0].area;
  assert.ok(Math.abs(a - (100 + Math.PI * 25)) < 0.3, 'area ' + a);
});

test('CIRCLE, ELLIPSE, SPLINE, POLYLINE+VERTEX with bulge', () => {
  const circle = [P(0, 'CIRCLE'), P(8, 'C'), P(10, 5), P(20, 5), P(40, 5)].join('\n');
  const ellipse = [P(0, 'ELLIPSE'), P(8, 'E'), P(10, 0), P(20, 0), P(11, 10), P(21, 0), P(40, 0.5), P(41, 0), P(42, 6.283185307179586)].join('\n');
  // closed uniform B-spline square-ish: degree 3 with clamped knots over 5 control points
  const splineCtrl = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
  const knots = [0, 0, 0, 0, 0.5, 1, 1, 1, 1].map((k) => P(40, k)).join('\n');
  const spline = [P(0, 'SPLINE'), P(8, 'S'), P(70, 8), P(71, 3), P(72, 9), P(73, 5), knots, ...splineCtrl.flatMap((q) => [P(10, q[0]), P(20, q[1]), P(30, 0)])].join('\n');
  const pl = [
    P(0, 'POLYLINE'), P(8, 'PL'), P(66, 1), P(70, 1),
    P(0, 'VERTEX'), P(8, 'PL'), P(10, 0), P(20, 0), P(42, 1),
    P(0, 'VERTEX'), P(8, 'PL'), P(10, 4), P(20, 0),
    P(0, 'SEQEND'), P(8, 'PL'),
  ].join('\n');
  const p = parseDXF(dxf([circle, ellipse, spline, pl], { insunits: 6 }));
  const by = (l) => p.polygons.find((q) => q.layer === l);
  assert.ok(Math.abs(by('C').area - Math.PI * 25) / (Math.PI * 25) < 2e-3);
  assert.ok(Math.abs(by('E').area - Math.PI * 10 * 5) / (Math.PI * 50) < 5e-3, 'ellipse ' + by('E').area);
  assert.ok(by('S').closed);
  assert.ok(by('PL') && Math.abs(by('PL').area - Math.PI * 2) / (Math.PI * 2) < 5e-3, 'poly-with-bulge ' + (by('PL') && by('PL').area));
  assert.ok(p.polygons.find((q) => q.layer === 'S').area > 20);
});

// ------------------------------------------------------------------ stitching
test('loose LINEs (reversed, out of order, tiny gaps) stitch into a closed polygon', () => {
  const e = [
    line('PLOT LINE', [100, 0], [100, 50]),
    line('PLOT LINE', [0, 0], [100.0004, 0.0003]),
    line('PLOT LINE', [0, 50], [0, 0]),
    line('PLOT LINE', [100, 50.0002], [0, 50]),
  ];
  const p = parseDXF(dxf(e, { insunits: 6 }));
  const closed = p.polygons.filter((q) => q.closed);
  assert.equal(closed.length, 1);
  assert.equal(closed[0].source, 'stitched');
  assert.equal(closed[0].ring.length, 4);
  assert.ok(Math.abs(closed[0].area - 5000) < 0.1);
  assert.equal(pickBoundary(p).layer, 'PLOT LINE');
});

test('LINE + ARC segments stitch (quarter-circle corner)', () => {
  const e = [
    line('B', [0, 0], [20, 0]),
    arc('B', [20, 10], 10, 270, 360), // from (20,0) to (30,10)
    line('B', [30, 10], [30, 30]),
    line('B', [30, 30], [0, 30]),
    line('B', [0, 30], [0, 0]),
  ];
  const p = parseDXF(dxf(e, { insunits: 6 }));
  const c = p.polygons.filter((q) => q.closed);
  assert.equal(c.length, 1);
  const expected = 30 * 30 - (10 * 10 - (Math.PI * 100) / 4) - 0; // corner at (30,0) replaced by the arc
  assert.ok(Math.abs(c[0].area - expected) < 0.5, `area ${c[0].area} vs ${expected}`);
});

test('open chain with a small end gap is closed and flagged; a big gap stays open', () => {
  const small = [line('G', [0, 0], [100, 0]), line('G', [100, 0], [100, 100]), line('G', [100, 100], [0, 100]), line('G', [0, 100], [0, 0.4])];
  const p = parseDXF(dxf(small, { insunits: 6 }));
  const c = p.polygons.filter((q) => q.closed);
  assert.equal(c.length, 1);
  assert.equal(c[0].gapClosed, true);
  const big = [line('G', [0, 0], [100, 0]), line('G', [100, 0], [100, 100]), line('G', [100, 100], [0, 100]), line('G', [0, 100], [0, 40])];
  const q = parseDXF(dxf(big, { insunits: 6 }));
  assert.equal(q.polygons.filter((x) => x.closed).length, 0);
  assert.equal(q.polygons.filter((x) => !x.closed).length, 1);
  assert.equal(pickBoundary(q), null);
});

test('lines on different layers are not stitched together', () => {
  const e = [line('A', [0, 0], [10, 0]), line('B', [10, 0], [10, 10]), line('A', [10, 10], [0, 0])];
  assert.equal(parseDXF(dxf(e)).polygons.filter((x) => x.closed).length, 0);
});

// ------------------------------------------------------------------ units
test('units: $INSUNITS table', () => {
  for (const [code, k] of [[1, 0.0254], [2, 0.3048], [4, 0.001], [5, 0.01], [6, 1]]) {
    const p = parseDXF(dxf([lwpoly('X', rect(0, 0, 100, 100))], { insunits: code }));
    assert.equal(p.units.code, code);
    assert.equal(p.units.toMetres, k);
    assert.equal(p.units.guessed, false);
  }
});

test('units: guessing when unitless (span < 2000 -> metres, larger -> mm) and explicit override', () => {
  const small = parseDXF(dxf([lwpoly('X', rect(0, 0, 120, 90))], { insunits: 0 }));
  assert.equal(small.units.code, 6);
  assert.equal(small.units.guessed, true);
  assert.equal(small.hints.unitsGuessed, true);
  const big = parseDXF(dxf([lwpoly('X', rect(0, 0, 120000, 90000))]));
  assert.equal(big.units.code, 4);
  assert.equal(big.units.guessed, true);
  assert.ok(Math.abs(pickBoundary(big).areaM2 - 120 * 90) < 1e-6);
  const forced = parseDXF(dxf([lwpoly('X', rect(0, 0, 120, 90))], { insunits: 0 }), { units: 'ft' });
  assert.equal(forced.units.code, 2);
  assert.equal(forced.units.guessed, false);
  assert.ok(Math.abs(pickBoundary(forced).areaM2 - 120 * 90 * 0.3048 ** 2) < 1e-6);
  assert.ok(Math.abs(pickBoundary(small, { units: 'ft' }).areaM2 - 120 * 90 * 0.3048 ** 2) < 1e-6);
  assert.equal(guessUnits({ bbox: { w: 50, h: 50 } }).code, 6);
});

test('units: area text in the drawing disambiguates feet vs metres', () => {
  // 330 x 330 "units" with "2.5 ACRES" written: only feet fits (330 ft = 100 m -> 2.5 acres ~ 10117 m2 ... 330x330ft = 2.5 ac)
  const e = [lwpoly('PLOT', rect(0, 0, 330, 330)), text('N', 'AREA 2.5 ACRES', [10, 10])];
  const p = parseDXF(dxf(e, { insunits: 0 }));
  assert.equal(p.units.code, 2);
  assert.ok(p.units.guessed);
  assert.match(p.units.reason, /area/);
  // and the same geometry with a hint of 11 ACRES -> metres
  const e2 = [lwpoly('PLOT', rect(0, 0, 330, 330)), text('N', 'AREA 26.9 ACRES', [10, 10])];
  assert.equal(parseDXF(dxf(e2)).units.code, 6);
});

// ------------------------------------------------------------------ text hints
test('extractRoughData: road widths, plot sizes, areas, notes, north, gate, existing roads', () => {
  const e = [
    lwpoly('SITE', rect(0, 0, 200, 100)),
    line('EXISTING ROAD', [-10, 0], [-10, 100]),
    line('EXISTING ROAD', [-10, 100], [100, 110]),
    line('TREES', [0, 0], [1, 1]),
    text('T', '12 M WIDE ROAD', [0, 0]),
    text('T', 'ROAD 9.0M', [0, 0]),
    text('T', "40' WIDE ROAD", [0, 0]),
    text('T', "30'x50' plots", [0, 0]),
    text('T', '9.14 X 15.24', [0, 0]),
    text('T', '30X50', [0, 0]),
    text('T', 'AREA: 4.5 ACRES / 18,000 SQM', [0, 0]),
    text('T', 'N', [5, 5]),
    text('T', 'MAIN ENTRY GATE', [50, 0]),
    text('T', 'Some survey remark', [0, 0]),
  ];
  const r = extractRoughData(parseDXF(dxf(e, { insunits: 6 })));
  assert.ok(r.roadWidthsM.includes(12), 'roads ' + r.roadWidthsM);
  assert.ok(r.roadWidthsM.includes(9));
  assert.ok(r.roadWidthsM.some((w) => Math.abs(w - 12.19) < 0.01), '40 ft ~ 12.19 m');
  const has = (w, d, u) => r.plotSizes.some((s) => s.w === w && s.d === d && s.unit === u);
  assert.ok(has(30, 50, 'ft'), JSON.stringify(r.plotSizes));
  assert.ok(has(9.14, 15.24, 'm'));
  assert.equal(r.plotSizes.filter((s) => s.w === 30 && s.d === 50).length, 1); // de-duplicated
  assert.ok(r.areas.some((a) => a.value === 4.5 && a.unit === 'acre'));
  assert.ok(r.areas.some((a) => a.value === 18000 && a.unit === 'sqm'));
  assert.deepEqual(r.roadLayers, ['EXISTING ROAD']);
  assert.equal(r.existingRoads.length, 1);
  assert.equal(r.existingRoads[0].pts.length, 3);
  assert.ok(r.north.found);
  assert.equal(r.gates.length, 1);
  assert.ok(r.notes.some((n) => /survey remark/.test(n)));
});

test('extractRoughData converts existing roads to metres using drawing units', () => {
  const e = [line('ROAD', [0, 0], [100, 0]), lwpoly('S', rect(0, 0, 500, 500))];
  const r = extractRoughData(parseDXF(dxf(e, { insunits: 2 })));
  assert.ok(Math.abs(r.existingRoads[0].pts[1][0] - 30.48) < 1e-9);
  assert.ok(Math.abs(r.existingRoads[0].length - 30.48) < 1e-9);
});

test('extractRoughData reads layer names such as ROAD_12M and 30X50_PLOTS', () => {
  const e = [lwpoly('ROAD_12M', rect(0, 0, 50, 12)), lwpoly('30X50_PLOTS', rect(0, 0, 9, 15))];
  const r = extractRoughData(parseDXF(dxf(e, { insunits: 6 })));
  assert.ok(r.roadWidthsM.includes(12));
  assert.ok(r.plotSizes.some((s) => s.w === 30 && s.d === 50));
});

// ------------------------------------------------------------------ MTEXT / TEXT cleaning
test('cleanMText strips formatting codes', () => {
  assert.equal(cleanMText('{\\fArial|b1|i0;12 M WIDE ROAD}\\PNORTH'), '12 M WIDE ROAD\nNORTH');
  assert.equal(cleanMText('\\H2.5x;\\C1;Hello\\~World\\P{\\L under\\l}'), 'Hello World\nunder');
  assert.equal(cleanMText('\\S1/2;" PIPE  and  \\Sa^b; \\U+00B0 \\\\ \\{x\\}'), '1/2" PIPE and a/b \u00B0 \\ {x}');
  assert.equal(cleanMText('A\\pB'), 'A\nB');
});

test('MTEXT entity: continuation chunks (3) + final (1) are joined and stripped; TEXT %% codes decoded', () => {
  const mt = [P(0, 'MTEXT'), P(8, 'M'), P(10, 3), P(20, 4), P(40, 2), P(3, '{\\fSimplex|b0;12 M '), P(1, 'WIDE ROAD}\\PPLOT 30%%d')].join('\n');
  const tx = text('T', 'DIA %%c20 %%p1', [0, 0]);
  const p = parseDXF(dxf([mt, tx]));
  assert.equal(p.texts[0].text, '12 M WIDE ROAD\nPLOT 30\u00B0');
  assert.deepEqual(p.texts[0].xy, [3, 4]);
  assert.equal(p.texts[1].text, 'DIA \u00D820 \u00B11');
  assert.ok(extractRoughData(p).roadWidthsM.includes(12));
});

// ------------------------------------------------------------------ INSERT / HATCH
test('INSERT of a simple block: translate, scale, rotate; layer 0 inherits INSERT layer; arrays', () => {
  const blocks = [
    P(0, 'BLOCK'), P(8, '0'), P(2, 'PLT'), P(10, 0), P(20, 0),
    lwpoly('0', rect(0, 0, 10, 20)),
    text('0', 'B', [1, 1], 1),
    P(0, 'ENDBLK'),
  ].join('\n');
  const ins = [P(0, 'INSERT'), P(8, 'PLOTS'), P(2, 'PLT'), P(10, 100), P(20, 200), P(41, 2), P(42, 2), P(50, 90)].join('\n');
  const p = parseDXF(dxf([ins], { blocks, insunits: 6 }));
  assert.equal(p.polygons.length, 1);
  const q = p.polygons[0];
  assert.equal(q.layer, 'PLOTS');
  assert.ok(Math.abs(q.area - 10 * 20 * 4) < 1e-6);
  // rotated 90 deg: x' = -y*2, y' = x*2  -> bbox x in [60,100], y in [200,220]
  assert.ok(Math.abs(q.bbox.minX - 60) < 1e-6 && Math.abs(q.bbox.maxX - 100) < 1e-6);
  assert.ok(Math.abs(q.bbox.minY - 200) < 1e-6 && Math.abs(q.bbox.maxY - 220) < 1e-6);
  assert.equal(p.texts[0].text, 'B');
  assert.ok(Math.abs(p.texts[0].height - 2) < 1e-9);
  const arr = [P(0, 'INSERT'), P(8, 'A'), P(2, 'PLT'), P(10, 0), P(20, 0), P(70, 3), P(71, 2), P(44, 12), P(45, 25)].join('\n');
  assert.equal(parseDXF(dxf([arr], { blocks })).polygons.length, 6);
  const missing = [P(0, 'INSERT'), P(8, 'A'), P(2, 'NOPE'), P(10, 0), P(20, 0)].join('\n');
  assert.doesNotThrow(() => parseDXF(dxf([missing], { blocks })));
});

test('nested INSERT (block inside block)', () => {
  const blocks = [
    P(0, 'BLOCK'), P(2, 'INNER'), P(10, 0), P(20, 0), lwpoly('0', rect(0, 0, 1, 1)), P(0, 'ENDBLK'),
    P(0, 'BLOCK'), P(2, 'OUTER'), P(10, 0), P(20, 0), [P(0, 'INSERT'), P(8, '0'), P(2, 'INNER'), P(10, 10), P(20, 0), P(41, 5), P(42, 5)].join('\n'), P(0, 'ENDBLK'),
  ].join('\n');
  const p = parseDXF(dxf([[P(0, 'INSERT'), P(8, 'L'), P(2, 'OUTER'), P(10, 100), P(20, 100)].join('\n')], { blocks }));
  assert.equal(p.polygons.length, 1);
  assert.ok(Math.abs(p.polygons[0].area - 25) < 1e-9);
  assert.equal(p.polygons[0].bbox.minX, 110);
});

test('HATCH boundary paths: polyline path and edge path (line + arc)', () => {
  const polyPath = [P(0, 'HATCH'), P(8, 'H1'), P(91, 1), P(92, 3), P(72, 0), P(73, 1), P(93, 4), P(10, 0), P(20, 0), P(10, 10), P(20, 0), P(10, 10), P(20, 10), P(10, 0), P(20, 10), P(97, 0), P(75, 0), P(76, 1)].join('\n');
  const edgePath = [
    P(0, 'HATCH'), P(8, 'H2'), P(91, 1), P(92, 1), P(93, 2),
    P(72, 1), P(10, -5), P(20, 0), P(11, 5), P(21, 0),
    P(72, 2), P(10, 0), P(20, 0), P(40, 5), P(50, 0), P(51, 180), P(73, 1),
    P(97, 0), P(75, 0), P(76, 1),
  ].join('\n');
  const p = parseDXF(dxf([polyPath, edgePath]));
  const h1 = p.polygons.find((q) => q.layer === 'H1');
  const h2 = p.polygons.find((q) => q.layer === 'H2');
  assert.ok(h1 && Math.abs(h1.area - 100) < 1e-9);
  assert.ok(h2 && Math.abs(h2.area - (Math.PI * 25) / 2) / ((Math.PI * 25) / 2) < 5e-3, 'half disc ' + (h2 && h2.area));
});

// ------------------------------------------------------------------ boundary picking
test('pickBoundary: explicit layer > name match > largest; frames on BORDER are demoted; holes on same layer', () => {
  const e = [
    lwpoly('BORDER', rect(-100, -100, 1000, 800)),
    lwpoly('misc', rect(0, 0, 500, 400)),
    lwpoly('SITE BOUNDARY', rect(10, 10, 200, 100)),
    lwpoly('SITE BOUNDARY', rect(50, 40, 20, 10)), // hole
    lwpoly('SITE BOUNDARY', rect(500, 500, 5, 5)), // outside -> not a hole
    lwpoly('ROAD', rect(0, 0, 900, 600)),
  ];
  const p = parseDXF(dxf(e, { insunits: 6 }));
  const b = pickBoundary(p);
  assert.equal(b.layer, 'SITE BOUNDARY');
  assert.equal(b.holes.length, 1);
  assert.ok(Math.abs(b.areaM2 - (200 * 100 - 200)) < 1e-9);
  assert.ok(area(b.outer) > 0 && area(b.holes[0]) < 0, 'outer CCW, hole CW');
  const m = pickBoundary(p, { layer: 'misc' });
  assert.equal(m.layer, 'misc');
  assert.equal(m.areaM2, 200000);
  const fallback = pickBoundary(p, { layer: 'nonexistent' });
  assert.ok(fallback.warnings.length && fallback.layer === 'SITE BOUNDARY');
  // no name match -> largest closed polygon that is not on a frame/road layer
  const q = pickBoundary(parseDXF(dxf([lwpoly('A', rect(0, 0, 10, 10)), lwpoly('B', rect(0, 0, 30, 30)), lwpoly('BORDER', rect(0, 0, 90, 90))])));
  assert.equal(q.layer, 'B');
  // clockwise input comes out CCW
  const cw = pickBoundary(parseDXF(dxf([lwpoly('SITE', rect(0, 0, 10, 10).reverse())])));
  assert.ok(area(cw.outer) > 0);
});

test('listCandidates ranks for a UI picker and ids work with pickBoundary({id})', () => {
  const e = [lwpoly('A', rect(0, 0, 10, 10)), lwpoly('PLOT_LINE', rect(0, 0, 20, 20)), lwpoly('BORDER', rect(0, 0, 80, 80)), lwpoly('C', rect(0, 0, 30, 30))];
  const p = parseDXF(dxf(e, { insunits: 6 }));
  const c = listCandidates(p);
  assert.deepEqual(c.map((x) => x.layer), ['PLOT_LINE', 'C', 'A', 'BORDER']);
  assert.equal(c[0].recommended, true);
  assert.ok(c.every((x) => x.ring.length === 4 && x.areaM2 > 0 && typeof x.reason === 'string'));
  assert.equal(pickBoundary(p, { id: c[3].id }).layer, 'BORDER');
  const ft = listCandidates(parseDXF(dxf(e, { insunits: 2 })));
  assert.ok(Math.abs(ft[0].areaM2 - 400 * 0.3048 ** 2) < 1e-9);
});

test('duplicate polygons (polyline + hatch of the same ring) are de-duplicated', () => {
  const hatch = [P(0, 'HATCH'), P(8, 'S'), P(91, 1), P(92, 3), P(72, 0), P(73, 1), P(93, 4), P(10, 0), P(20, 0), P(10, 10), P(20, 0), P(10, 10), P(20, 10), P(10, 0), P(20, 10)].join('\n');
  const p = parseDXF(dxf([lwpoly('S', rect(0, 0, 10, 10)), hatch]));
  assert.equal(p.polygons.length, 1);
});

// ------------------------------------------------------------------ robustness
test('robustness: never throws on junk, empties, unknown entities, binary, odd whitespace', () => {
  const junk = ['', '   ', 'hello world', '0\nSECTION\n2\nENTITIES\n0\nFROBNICATE\n8\nX\n10\nabc\n0\nLWPOLYLINE\n90\n3\n10\nx\n0\nENDSEC\n0\nEOF', '\u0000\u0001\u0002', 'AutoCAD Binary DXF\r\n\u001a\u0000'];
  for (const j of junk) {
    let r;
    assert.doesNotThrow(() => { r = parseDXF(j); }, JSON.stringify(j));
    assert.ok(Array.isArray(r.polygons) && Array.isArray(r.texts) && Array.isArray(r.layers));
    assert.doesNotThrow(() => { pickBoundary(r); listCandidates(r); extractRoughData(r); });
  }
  assert.doesNotThrow(() => parseDXF(null));
  assert.doesNotThrow(() => parseDXF(undefined));
  const unk = parseDXF(dxf([[P(0, 'DIMENSION'), P(8, 'DIM'), P(10, 1), P(20, 1)].join('\n'), [P(0, 'WIPEOUT'), P(8, 'W')].join('\n'), lwpoly('S', rect(0, 0, 5, 5))]));
  assert.equal(unk.polygons.length, 1);
  assert.equal(unk.hints.unknownEntities.DIMENSION, 1);
});

test('CRLF vs LF, padded group codes and trailing spaces parse identically', () => {
  const ents = [lwpoly('S', rect(0, 0, 40, 25)), text('T', 'ROAD 12M', [1, 1])];
  const lf = parseDXF(dxf(ents, { insunits: 6 }));
  const crlf = parseDXF(dxf(ents, { insunits: 6, eol: '\r\n' }));
  const cr = parseDXF(dxf(ents, { insunits: 6, eol: '\r' }));
  const messy = parseDXF(dxf(ents, { insunits: 6 }).split('\n').map((l, i) => (i % 2 ? l + '  ' : '   ' + l.trim() + ' ')).join('\n'));
  for (const p of [lf, crlf, cr, messy]) {
    assert.equal(p.polygons.length, 1);
    assert.equal(p.polygons[0].area, 1000);
    assert.equal(p.texts.length, 1);
    assert.equal(p.units.code, 6);
  }
});

test('Windows-1252 bytes decode (degree sign) and UTF-8 for R2007+', () => {
  const body = dxf([text('T', 'N 12%%d E and caf\u00E9 \u00B0', [0, 0])], { extraHeader: [P(9, '$DWGCODEPAGE'), P(3, 'ANSI_1252')].join('\n') });
  const bytes = new Uint8Array(Buffer.from(body, 'latin1'));
  assert.equal(parseDXF(bytes).texts[0].text, 'N 12\u00B0 E and caf\u00E9 \u00B0');
  assert.match(decodeDXF(bytes), /caf\u00E9/);
  const u8 = Buffer.from(body.replace('AC1015', 'AC1032'), 'utf8');
  assert.equal(parseDXF(u8).texts[0].text, 'N 12\u00B0 E and caf\u00E9 \u00B0');
  // ArrayBuffer input
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  assert.equal(parseDXF(ab).texts.length, 1);
});

test('R12 style polyline (no LWPOLYLINE), extrusion (0,0,-1) mirrors x, bbox + layer counts', () => {
  const pl = [P(0, 'LWPOLYLINE'), P(8, 'M'), P(90, 4), P(70, 1), P(10, 0), P(20, 0), P(10, 10), P(20, 0), P(10, 10), P(20, 5), P(10, 0), P(20, 5), P(210, 0), P(220, 0), P(230, -1)].join('\n');
  const p = parseDXF(dxf([pl, line('L', [0, 0], [3, 4])]));
  const m = p.polygons[0];
  assert.ok(m.bbox.maxX <= 0 && m.bbox.minX === -10);
  assert.equal(p.layers.find((l) => l.name === 'M').count, 1);
  assert.deepEqual([p.bbox.minX, p.bbox.maxX, p.bbox.minY, p.bbox.maxY], [-10, 3, 0, 5]);
});

// ------------------------------------------------------------------ exporters
test('writeCSV: header, one row per plot, quoting', () => {
  const layout = makeLayout();
  layout.plots[0].label = '30x50 ft, "corner"';
  const csv = writeCSV(layout);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines[0], 'id,type,label,w_m,d_m,area_m2,area_sqft,area_sqyd,facing,corner,block,on_park');
  assert.equal(lines.length, 11);
  assert.ok(lines[1].startsWith('P-001,A,"30x50 ft, ""corner""",9.14,15.24,139.35,1500,166.7,N,yes,B1,no'), lines[1]);
});

test('writeGeoJSON: valid FeatureCollection with RFC 7946 winding and closed rings', () => {
  const layout = makeLayout();
  const gj = JSON.parse(writeGeoJSON(layout));
  assert.equal(gj.type, 'FeatureCollection');
  const kinds = gj.features.map((f) => f.properties.kind);
  assert.equal(kinds.filter((k) => k === 'plot').length, 10);
  assert.equal(kinds.filter((k) => k === 'road').length, 2);
  assert.ok(kinds.includes('site') && kinds.includes('amenity') && kinds.includes('green'));
  const loop = gj.features.find((f) => f.id === 'R2');
  const [outer, hole] = loop.geometry.coordinates;
  assert.deepEqual(outer[0], outer[outer.length - 1]);
  assert.ok(area(outer.slice(0, -1)) > 0 && area(hole.slice(0, -1)) < 0);
  const geo = JSON.parse(writeGeoJSON(layout, { origin: { lon: 77.2, lat: 28.6 } }));
  const c = geo.features[0].geometry.coordinates[0][0];
  assert.ok(c[0] > 77 && c[0] < 77.3 && c[1] > 28.5 && c[1] < 28.7);
});

test('writeSVG: standalone, well-formed, theme palettes, legend, scale bar, north arrow', () => {
  const layout = makeLayout();
  const day = writeSVG(layout);
  assert.ok(day.startsWith('<?xml'));
  assert.ok(day.includes('<svg ') && day.trimEnd().endsWith('</svg>'));
  assert.ok(day.includes('#f6f6f4') && day.includes('#a98d6a') && day.includes('#8a8a86') && day.includes('#7aac4e'));
  assert.equal((day.match(/<path id="P-\d+"/g) || []).length, 10);
  assert.ok(day.includes('id="north"') && /\d+ m<\/text>/.test(day));
  assert.ok(/Residential plot/.test(day) && /Club House/.test(day));
  const night = writeSVG(layout, { theme: 'night', labels: 'full' });
  assert.ok(night.includes('#090b0e') && night.includes('#8b6a48') && night.includes('#4a4e54'));
  assert.ok(/139 m2/.test(night));
  const bare = writeSVG(layout, { legend: false, labels: false });
  assert.ok(!bare.includes('id="labels"') && !bare.includes('id="north"'));
  // tags balance (cheap well-formedness check): every <g ...> has a </g>
  assert.equal((day.match(/<g[ >]/g) || []).length, (day.match(/<\/g>/g) || []).length);
  assert.doesNotThrow(() => writeSVG({}));
  assert.doesNotThrow(() => writeSVG(null));
});

test('summaryText mentions the key numbers', () => {
  const t = summaryText(makeLayout());
  assert.match(t, /Gridiron/);
  assert.match(t, /9,600 sq m/);
  assert.match(t, /2\.37 acres/);
  assert.match(t, /Plots\s*: 10/);
  assert.match(t, /Score\s*: 71\/100/);
  assert.match(t, /green below target/);
  assert.doesNotThrow(() => summaryText({}));
});
