import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseDXF, pickBoundary, listCandidates, extractRoughData } from '../src/io/index.js';

const load = (name) => readFileSync(fileURLToPath(new URL('../samples/' + name, import.meta.url)));
const ACRE = 4046.8564224;
const ccw = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a > 0; };

test('samples/site_lshape.dxf: LWPOLYLINE boundary ~4 acres, frame layer ignored, rough hints', () => {
  const p = parseDXF(load('site_lshape.dxf'));
  assert.equal(p.units.code, 6);
  assert.equal(p.hints.version, 'AC1015');
  const b = pickBoundary(p);
  assert.equal(b.layer, 'SITE_BOUNDARY');
  assert.equal(b.outer.length, 16);
  assert.ok(ccw(b.outer));
  assert.ok(Math.abs(b.areaM2 / ACRE - 4.0) < 0.01, 'acres ' + b.areaM2 / ACRE);
  const c = listCandidates(p);
  assert.equal(c[0].layer, 'SITE_BOUNDARY');
  assert.equal(c[c.length - 1].layer, 'BORDER');
  const r = extractRoughData(p);
  assert.deepEqual(r.roadWidthsM, [18, 12]);
  assert.ok(r.areas.some((a) => a.unit === 'acre' && a.value === 4));
  assert.ok(r.plotSizes.some((s) => s.w === 30 && s.d === 50 && s.unit === 'ft'));
  assert.ok(r.plotSizes.some((s) => s.w === 9.14 && s.d === 15.24 && s.unit === 'm'));
  assert.deepEqual(r.roadLayers, ['EXISTING ROAD']);
  assert.equal(r.existingRoads.length, 3);
  assert.ok(r.north.found);
  assert.ok(r.gates.length >= 1);
  // the survey MTEXT lost its formatting codes
  assert.ok(p.texts.some((t) => t.type === 'MTEXT' && t.text.startsWith('SURVEY NO. 45/2\nVILLAGE: SAMPLEPUR')));
});

test('samples/site_rect.dxf: R12 POLYLINE boundary with a hole', () => {
  const p = parseDXF(load('site_rect.dxf'));
  const b = pickBoundary(p);
  assert.equal(b.layer, 'BOUNDARY');
  assert.equal(b.holes.length, 1);
  assert.ok(Math.abs(b.areaM2 - (180 * 90 - 120)) < 1e-6);
  const r = extractRoughData(p);
  assert.deepEqual(r.roadWidthsM, [12]);
  assert.ok(r.areas.some((a) => a.unit === 'ha' && a.value === 1.62));
  assert.equal(r.existingRoads.length, 2);
});

test('samples/site_irregular.dxf: feet, loose LINE + ARC boundary stitched from jittered endpoints (cp1252 bytes)', () => {
  const p = parseDXF(load('site_irregular.dxf'));
  assert.equal(p.units.code, 2);
  assert.equal(p.units.guessed, false);
  assert.equal(p.layers.find((l) => l.name === 'PLOT LINE').count, 7);
  const closed = p.polygons.filter((q) => q.layer === 'PLOT LINE' && q.closed);
  assert.equal(closed.length, 1);
  assert.equal(closed[0].source, 'stitched');
  assert.ok(!closed[0].gapClosed, 'stitched within tolerance, not by gap closing');
  const b = pickBoundary(p);
  assert.equal(b.layer, 'PLOT LINE');
  assert.ok(Math.abs(b.areaM2 / ACRE - 2.5) < 0.01, 'acres ' + b.areaM2 / ACRE);
  assert.ok(ccw(b.outer));
  // the arc side is tessellated, so far more vertices than the 7 corners
  assert.ok(b.outer.length > 20);
  assert.ok(p.texts.some((t) => /N 12° E/.test(t.text)), 'degree sign decoded from %%d and from cp1252');
  const r = extractRoughData(p);
  assert.ok(r.roadWidthsM.some((w) => Math.abs(w - 12.19) < 0.01));
  assert.ok(r.areas.some((a) => a.unit === 'acre' && a.value === 2.5));
  assert.ok(r.areas.some((a) => a.unit === 'sqft' && a.value === 108900));
  assert.ok(r.plotSizes.some((s) => s.unit === 'ft' && s.w === 40 && s.d === 60));
  assert.equal(r.existingRoads.length, 2);
  assert.ok(Math.abs(r.existingRoads[0].pts[0][0] - (5230.5 - 60) * 0.3048) < 0.5, 'existing roads are in metres');
  assert.ok(r.north.found && r.gates.length === 1);
});
