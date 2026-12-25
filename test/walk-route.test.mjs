// Route helpers of src/engine/walk.js used by the usage heatmap (WP1): predecessor Dijkstra, routeCells, roadId, gateSources.
// Same tiny layout idea as walk.test.mjs: an east-west road H and two north-south branches B1, B2. Run alone: node --test test/walk-route.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { roadGrid, dijkstra, routeCells, gateSources, polySources, attach, cellXY } from '../src/engine/walk.js';

const rect = (x0, y0, x1, y1) => ({ outer: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], holes: [] });
const road = (id, x0, y0, x1, y1) => ({ id, kind: 'street', width: 8, polygon: rect(x0, y0, x1, y1) });
const roads = [road('H', 0, 0, 400, 8), road('B1', 0, 0, 8, 150), road('B2', 148, 0, 156, 150)];
const g = roadGrid(roads, 2);
const gates = [{ xy: [400, 4] }];

test('roadId: every road cell names the road that covers it, every off-road cell is -1, and all three roads appear', () => {
  const seen = new Set();
  for (let c = 0; c < g.W * g.H; c++) { if (g.road[c]) { assert.ok(g.roadId[c] >= 0 && g.roadId[c] < roads.length, 'road cell ' + c); seen.add(g.roadId[c]); } else assert.equal(g.roadId[c], -1); }
  assert.deepEqual([...seen].sort(), [0, 1, 2]);
});

test('dijkstra without options is unchanged (no pred); with { pred: true } the distances are identical and pred is added', () => {
  const src = gateSources(g, gates, 15);
  const a = dijkstra(g, src), b = dijkstra(g, src, { pred: true });
  assert.equal(a.pred, undefined); assert.ok(b.pred instanceof Int32Array);
  assert.deepEqual(Array.from(b.d), Array.from(a.d));
  assert.deepEqual(Array.from(b.lab), Array.from(a.lab));
});

test('routeCells: the route from the top of B2 back to the gate is as long as the Dijkstra distance (within 3 %), starts at the start cell and ends at a source', () => {
  const src = gateSources(g, gates, 15), f = dijkstra(g, src, { pred: true });
  const a = attach(g, f, [152, 145]); assert.ok(a.cell >= 0 && a.route < Infinity);
  const cells = routeCells(g, f, a.cell);
  assert.equal(cells[0], a.cell);
  assert.ok(src.some(s => s.cell === cells[cells.length - 1]), 'the route ends at a gate source cell');
  let len = 0; for (let i = 1; i < cells.length; i++) { const p = cellXY(g, cells[i - 1]), q = cellXY(g, cells[i]); len += Math.hypot(p[0] - q[0], p[1] - q[1]); }
  const dc = f.d[a.cell];
  assert.ok(Math.abs(len - (dc - src.find(s => s.cell === cells[cells.length - 1]).cost)) / dc < 0.03, `route ${len.toFixed(1)} m vs distance ${dc.toFixed(1)} m`);
  assert.ok(len > 340 && len < 460, `about 235 m along H (the source cells start up to 15 m inside the gate) plus 140 m up B2, got ${len.toFixed(1)}`);
});

test('routeCells: an unreached cell, or a field without pred, gives an empty route (never a wrong one)', () => {
  const f = dijkstra(g, gateSources(g, gates, 15), { pred: true });
  assert.deepEqual(routeCells(g, f, 0), []); // cell 0 is off the road
  assert.deepEqual(routeCells(g, dijkstra(g, gateSources(g, gates, 15)), 5), []);
});

test('gateSources: only road cells within snap of the gate; cost is the metres from the gate point; no gates gives no sources', () => {
  const s = gateSources(g, gates, 15);
  assert.ok(s.length > 0);
  for (const x of s) { assert.ok(g.road[x.cell]); assert.ok(x.cost <= 15 + 1e-9); assert.equal(x.id, 0); }
  assert.deepEqual(gateSources(g, [], 15), []);
  assert.deepEqual(gateSources(g, undefined, 15), []);
});

test('polySources is exported and finds road cells next to a polygon', () => {
  const s = polySources(g, rect(8, 120, 28, 150), 0, 15);
  assert.ok(s.length > 0 && s.every(x => g.road[x.cell] && x.cost <= 15));
});
