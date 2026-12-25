import test from 'node:test';
import assert from 'node:assert/strict';
import { heatField, heatT, heatColor } from '../src/ui/heatField.js';

const box = (x0, y0, x1, y1) => ({ outer: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], holes: [] });
const site = box(0, 0, 100, 60).outer;
const at = (f, x, y) => {
  const i = Math.floor((x - f.box.minx) / ((f.box.maxx - f.box.minx) / f.w)), j = Math.floor((f.box.maxy - y) / ((f.box.maxy - f.box.miny) / f.h));
  return [...f.rgba.slice((j * f.w + i) * 4, (j * f.w + i) * 4 + 4)];
};

test('a busy road glows red, a quiet one blue, and land far from any road stays clear', () => {
  const f = heatField(site, [], [{ polygons: [box(0, 45, 100, 54)], t: heatT(4) }, { polygons: [box(0, 6, 100, 15)], t: heatT(0.25) }]);
  const busy = at(f, 50, 49.5), quiet = at(f, 50, 10.5);
  assert.ok(busy[0] > 180 && busy[2] < 90, `busy is red: ${busy}`);
  assert.ok(quiet[2] > 150 && quiet[0] < 90, `quiet is blue: ${quiet}`);
  assert.ok(at(f, 50, 30)[3] <= 3, 'nothing to speak of 15 m from both roads');
  assert.ok(busy[3] > quiet[3], 'the busy road is stronger');
});

test('a crossing of two equal roads is not hotter than the roads', () => {
  const f = heatField(site, [], [{ polygons: [box(0, 26, 100, 34)], t: 0.5 }, { polygons: [box(46, 0, 54, 60)], t: 0.5 }]);
  assert.deepEqual(at(f, 50, 30).slice(0, 3), at(f, 20, 30).slice(0, 3));
});

test('nothing is painted outside the site or inside a hole', () => {
  const f = heatField([[0, 0], [100, 0], [100, 30], [50, 60], [0, 60]], [box(10, 10, 30, 30).outer], [{ polygons: [box(0, 0, 100, 60)], t: 1 }]);
  assert.equal(at(f, 95, 55)[3], 0);
  assert.equal(at(f, 20, 20)[3], 0);
  assert.ok(at(f, 70, 10)[3] > 0);
});

test('the ramp runs from blue to red and no flow is the cold end', () => {
  assert.equal(heatT(0), 0);
  assert.equal(heatT(1), 0.5);
  assert.deepEqual(heatColor(1), [215, 25, 28]);
  assert.deepEqual(heatColor(0), [44, 123, 182]);
});
