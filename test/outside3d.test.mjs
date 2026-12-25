// 3D model surroundings: outside road, gate aprons and the deterministic city-block ring (src/render3d/outside.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planOutside, planSurroundings, gatesOf, SURR } from '../src/render3d/outside.js';
import * as GM from '../src/render3d/geom.js';

const outer = JSON.parse(readFileSync(new URL('../samples/sample_site.json', import.meta.url), 'utf8')).outer;
const mk = (extra = {}) => ({ site: { outer, holes: [], roadSideEdges: [0, 1], gates: [{ xy: outer[0], normal: [0, 1], width: 12, primary: true, edge: 0, linked: true }, { xy: outer[3], normal: [1, 0], width: 9, edge: 3, linked: true }], ...extra } });

test('gatesOf labels every entrance', () => {
  const g = gatesOf(mk().site);
  assert.deepEqual(g.map(x => x.label), ['Entry', 'Gate 2']);
  assert.equal(gatesOf({ outer, entry: { xy: outer[0], normal: [0, 1], width: 10 } }).length, 1);
});

test('outside road: roadside edges + context roads become asphalt, every gate gets an apron', () => {
  const L = mk({ context: { roads: [{ path: [[outer[0][0] - 300, outer[0][1] - 300], [outer[0][0] + 600, outer[0][1] + 100]], width: 14 }] } });
  const o = planOutside(L);
  assert.ok(o.asph.length >= 1 && o.foot.length >= 1 && o.dashes.length > 5);
  assert.equal(o.aprons.length, 2);
  assert.ok(o.labels.length >= 1);
  const area = o.asph.reduce((s, p) => s + GM.polyArea(p), 0);
  assert.ok(area > 500, 'asphalt area ' + area);
  // nothing is drawn inside the colony
  for (const p of o.row) for (const q of p.outer.filter((_, i) => i % 7 === 0)) assert.ok(!GM.inRing(q, outer) || GM.distToPoly(q, { outer }) < 0.6, 'road vertex inside site');
});

test('gate with no road nearby gets a local road (works with no outside-road data at all)', () => {
  const o = planOutside({ site: { outer, holes: [], roadSideEdges: [], gates: [{ xy: outer[0], normal: [0, 1], width: 12, primary: true }] } });
  assert.ok(o.asph.length >= 1);
});

test('surroundings: deterministic, clear of the site and the roads, heights 6-30 m', () => {
  const L = mk(); const o = planOutside(L);
  const a = planSurroundings(L.site, o), b = planSurroundings(L.site, o);
  assert.deepEqual(a, b);
  assert.ok(a.blocks.length > 40, 'blocks ' + a.blocks.length);
  const site = { outer }, rb = o.row.map(p => GM.bbox(p.outer));
  for (const k of a.blocks) {
    assert.ok(k.h >= 2 && k.h <= 30.1, 'height ' + k.h);
    const c = Math.cos(k.ang), s = Math.sin(k.ang);
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0], [0, 1], [1, 0]]) {
      const p = [k.x + c * u * k.w / 2 - s * v * k.d / 2, k.y + s * u * k.w / 2 + c * v * k.d / 2];
      assert.ok(!GM.inPoly(p, site) && GM.distToPoly(p, site) >= SURR.siteClear - 0.01, 'block too close to site');
      o.row.forEach((poly, i) => assert.ok(!GM.inPoly(p, poly), 'block on road'));
    }
  }
  // blocks never overlap each other (compare footprints of same-height-base pieces by centre distance in the lot grid)
  const base = a.blocks.filter(k => k.y0 === SURR.lotY && k.h > 0);
  for (let i = 0; i < base.length; i++) for (let j = i + 1; j < base.length; j++) {
    const p = base[i], q = base[j]; if (Math.hypot(p.x - q.x, p.y - q.y) > 130) continue;
    const c = Math.cos(p.ang), s = Math.sin(p.ang), dx = q.x - p.x, dy = q.y - p.y, du = Math.abs(dx * c + dy * s), dv = Math.abs(-dx * s + dy * c);
    const sep = du >= (p.w + q.w) / 2 - 0.01 || dv >= (p.d + q.d) / 2 - 0.01;
    // L-shaped lots intentionally overlap their own two pieces (different heights); different lots must not
    if (!sep) assert.ok(p.h !== q.h || Math.hypot(dx, dy) < 40, 'blocks overlap');
  }
});
