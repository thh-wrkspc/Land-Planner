import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeBrief } from '../src/engine/brief.js';
import { buildRows } from '../src/engine/rows.js';
import { scoreLayout } from '../src/engine/score.js';
import { rect, ensureCCW } from '../src/engine/geometry.js';

test('secondary gates of a generated layout point into the site', () => {
  const sample = JSON.parse(readFileSync(new URL('../samples/sample_brief.json', import.meta.url)));
  const brief = normalizeBrief({ ...sample, roadSideEdges: [0, 1, 3, 4, 5] });   // public roads on two sides of the land
  const layout = buildRows(brief, 'edge', {});
  assert.ok(layout.site.gates.length >= 2);
  const ring = ensureCCW(layout.site.outer);
  for (const gate of layout.site.gates) {
    const a = ring[gate.edge], b = ring[(gate.edge + 1) % ring.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    // a gate faces along its own road, which may meet a slanting boundary at an angle
    const inward = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
    assert.ok(gate.normal[0] * inward[0] + gate.normal[1] * inward[1] > 0.5, `gate on edge ${gate.edge} faces outward`);
  }
  assert.deepEqual(layout.amenities.filter(a => a.kind === 'plaza').map(a => a.role).sort(), ['feature', 'visitor']);
});

test('row roads use the widths in the brief', () => {
  const sample = JSON.parse(readFileSync(new URL('../samples/sample_brief.json', import.meta.url)));
  const brief = normalizeBrief({ ...sample, roads: { main: 15, street: 10, lane: 8 } });
  const layout = buildRows(brief, 'edge', {});
  assert.equal(layout.site.entry.width, 15);
  assert.ok(layout.roads.some(r => r.kind === 'main' && r.width === 15));
  assert.ok(layout.roads.some(r => r.kind === 'street' && r.width === 10));
  assert.ok(layout.roads.every(r => r.width >= { main: 15, street: 10, lane: 8 }[r.kind]));
});

test('boundary buffer does not count as usable green or open space', () => {
  const polygon = rect(0, 0, 100, 100);
  const layout = {
    site: { outer: polygon.outer, holes: [], area: 10000 },
    roads: [], plots: [], amenities: [],
    greens: [{ id: 'G-B1', kind: 'buffer', area: 10000, polygon }],
    warnings: [],
  };
  scoreLayout(layout, { plotTypes: [], amenities: [], targetPlots: null, greenMinPct: 10, options: { preferEastFacing: false } });
  assert.equal(layout.stats.pct.open, 0);
  assert.equal(layout.stats.pct.green, 0);
});

test('unassigned land is recorded as leftover and does not become a garden', () => {
  const polygon = rect(0, 0, 100, 100);
  const layout = {
    site: { outer: polygon.outer, holes: [], area: 10000 },
    roads: [], plots: [], amenities: [], greens: [], warnings: [],
  };
  const brief = { plotTypes: [], amenities: [], targetPlots: null, greenMinPct: 10, options: { preferEastFacing: false } };
  scoreLayout(layout, brief);
  assert.equal(layout.greens.length, 1);
  assert.equal(layout.greens[0].kind, 'leftover');
  assert.equal(layout.stats.leftoverArea, 10000);
  assert.equal(layout.stats.pct.open, 0);
  scoreLayout(layout, brief);
  assert.equal(layout.greens.length, 1);
});
