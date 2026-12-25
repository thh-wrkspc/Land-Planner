// Rules of the layout checks that must never come back broken: street sections add up, open space is counted once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generate, defaultBrief, checkCompliance } from '../src/engine/index.js';
import { checkSection, sectionsOfLayout } from '../src/engine/streetSection.js';

const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

test('T06: a 12 m ROW with 7 m asphalt, parking and 2 m paths both sides does not close, and the footway is not shrunk', () => {
  const s = checkSection(12, { carriageway: 7, footway: 2, strip: 1, parkingLanes: 1 }); // 7 + 4 + 2 + 2 = 15 m
  assert.equal(s.ok, false);
  assert.equal(s.total, 15);
  assert.equal(s.balance, -3);
  assert.equal(s.footwayKept, 2, 'the pedestrian clear width stays at what was asked');
  assert.match(s.issues[0], /revise the whole section/);
  assert.ok(checkSection(20, { carriageway: 7, footway: 2, strip: 1, parkingLanes: 1 }).ok, 'a wide enough ROW closes');
});

test('T06: the MP minimum approach road (7.5 m) is legal but cannot hold the standard section; the layout check says so as a warning, never a failure', async () => {
  assert.equal(checkSection(7.5).ok, false);
  const b = defaultBrief(); b.site = { outer: rect(0, 0, 160, 110) }; b.profile = 'MP'; b.options.variants = 5;
  const res = await generate(b), v = res.variants[0];
  const c = v.compliance.checks.find((x) => x.id === 'street-section');
  assert.ok(c, 'street-section check exists');
  assert.notEqual(c.status, 'fail');
  assert.equal(c.class, 'ASSUMPTION', 'the section widths are assumptions, not law');
  assert.ok(sectionsOfLayout(v).length >= 1);
});

test('T10: two overlapping park polygons are counted once: the open-topology check fails when they overlap', async () => {
  const b = defaultBrief(); b.site = { outer: rect(0, 0, 160, 110) }; b.profile = 'MP'; b.options.variants = 5;
  const v = (await generate(b)).variants[0];
  assert.equal(v.compliance.checks.find((c) => c.id === 'open-topology').status, 'pass', 'the generated layout does not double-count open space');
  const L = structuredClone(v), park = L.amenities.find((a) => a.kind === 'park');
  assert.ok(park, 'the layout has a park to duplicate');
  const dup = structuredClone(park); dup.id = 'park-dup'; dup.polygon.outer = dup.polygon.outer.map(([x, y]) => [x + 2, y + 2]);
  L.amenities.push(dup);
  const c = checkCompliance(L, b, 'MP').checks.find((x) => x.id === 'open-topology');
  assert.equal(c.status, 'fail');
  assert.match(c.value, /counted twice/);
});

