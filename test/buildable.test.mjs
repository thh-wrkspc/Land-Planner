// Buildable envelope and plot register, on small synthetic layouts (no engine run except the last test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegister, plotEnvelope, frontMargin, rearMargin, buildingType, setbackRules, registerCsv } from '../src/engine/buildable.js';
import { generate, defaultBrief } from '../src/engine/index.js';
import { MP_VERIFIED_AT } from '../src/engine/ruleMeta.js';

const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const road = (id, width, x0, y0, x1, y1) => ({ id, kind: 'street', width, polygon: { outer: rect(x0, y0, x1, y1), holes: [] } });
// a plot with its front on the south edge (y = y0 is the road side when the road lies below it)
const plot = (id, x0, y0, x1, y1, extra = {}) => ({ id, typeId: 'A', label: 'A', w: x1 - x0, d: y1 - y0, area: (x1 - x0) * (y1 - y0), outer: rect(x0, y0, x1, y1), frontEdge: [[x0, y0], [x1, y0]], flags: [], facing: 'S', ...extra });
const brief = (types) => ({ plotTypes: types || [{ id: 'A', w: 6, d: 18, share: 100 }] });
const idx = (roads) => buildRegister({ roads, plots: [] }, brief(), 'MP') && roads; // roads only
const reg1 = (roads, plots, b = brief(), profile = 'MP') => buildRegister({ roads, plots, params: {} }, b, profile);

test('MP margin tables (Rule 56): front by street width, rear by plot area, building type by size', () => {
  assert.deepEqual([6, 9, 9.5, 12, 15, 18, 24].map(frontMargin), [3.0, 3.0, 3.6, 3.6, 4.5, 4.5, 6.0]);
  assert.deepEqual([30, 40, 100, 150, 200, 225, 300].map(rearMargin), [0, 0, 1.5, 1.5, 2.5, 2.5, 3.0]);
  assert.equal(buildingType(111, 6), 'row'); assert.equal(buildingType(150, 9), 'semi'); assert.equal(buildingType(260, 14), 'detached');
});

test('a row plot of 6 x 18 m on a 9 m street: front 3 m, rear 1.5 m, no side margin -> 6 x 13.5 m = 81 m2', () => {
  const roads = [road('R1', 9, -20, -9, 60, 0)];
  const r = reg1(roads, [plot('P-1', 10, 0.5, 16, 18.5)]); // note: road top edge at y = 0, plot starts 0.5 m above it
  const row = r.rows[0];
  assert.equal(row.bType, 'row'); assert.equal(row.setback.front, 3); assert.equal(row.setback.rear, 1.5); assert.equal(row.setback.side, 0);
  assert.ok(Math.abs(row.buildableArea - 6 * 13.5) < 0.2, String(row.buildableArea));
  assert.equal(row.coverage, 'UNKNOWN', 'ground coverage is not known: never a number');
  assert.equal(row.farLimit, 1.25); assert.ok(Math.abs(row.maxFloorArea - 1.25 * row.actual.area) < 0.1);
});

test('front margin follows the street width the plot faces (T06-style arithmetic)', () => {
  for (const [w, m] of [[9, 3.0], [12, 3.6], [18, 4.5], [24, 6.0]]) {
    const roads = [road('R', w, -20, -w, 60, 0)], r = reg1(roads, [plot('P', 10, 0.5, 16, 18.5)]);
    assert.equal(r.rows[0].setback.front, m, `street ${w} m`); assert.equal(r.rows[0].roadW, w);
  }
});

test('a corner plot takes the road-side margin on its second street as well (Rule 46 floor 3 m)', () => {
  const roads = [road('R1', 9, -20, -9, 60, 0), road('R2', 12, 16.5, 0, 28.5, 60)]; // second street on the east side of the plot
  const r = reg1(roads, [plot('P-1', 10, 0.5, 16, 18.5)]);
  const row = r.rows[0];
  assert.ok(row.corner); assert.equal(row.setback.roadSide, 3.6);
  assert.ok(Math.abs(row.buildableArea - (6 - 3.6) * 13.5) < 0.3, String(row.buildableArea));
});

test('detached plots keep 3 m on both sides, semi-detached on one side only (Rule 56(3))', () => {
  const roads = [road('R', 9, -20, -9, 80, 0)];
  const types = [{ id: 'A', w: 15, d: 20, share: 50 }, { id: 'B', w: 9, d: 15, share: 50 }];
  const r = reg1(roads, [plot('D', 5, 0.5, 20, 20.5, { typeId: 'A' }), plot('S', 30, 0.5, 39, 15.5, { typeId: 'B' })], brief(types));
  const d = r.rows.find((x) => x.id === 'D'), s = r.rows.find((x) => x.id === 'S');
  assert.equal(d.bType, 'detached'); assert.ok(Math.abs(d.buildableArea - (15 - 6) * (20 - 3 - 3)) < 0.3, String(d.buildableArea)); // rear 3 m above 225 m2? area is 300
  assert.equal(s.bType, 'semi'); assert.ok(Math.abs(s.buildableArea - (9 - 3) * (15 - 3 - 1.5)) < 0.3, String(s.buildableArea));
});

test('T05: a small corner plot whose setbacks swallow it has no buildable area and is counted', () => {
  const roads = [road('R1', 9, -20, -9, 60, 0), road('R2', 9, 12.5, 0, 21.5, 60)];
  const tiny = plot('P-T', 10, 0.5, 12.5, 6.5, { flags: ['infill', 'edge', 'irregular'] }); // 12 x 6 m, front 3 + rear 1.5 leaves 1.5 m, road side 3 m
  const r = reg1(roads, [tiny, plot('P-OK', 30, 0.5, 36, 18.5)]);
  assert.equal(r.summary.noEnvelope, 1);
  const bad = r.rows.find((x) => x.id === 'P-T'); assert.ok(!(bad.buildableArea > 0) || bad.buildableArea < 20, String(bad.buildableArea));
  const small = plot('P-S', 30, 0.5, 33, 5.5); // 3 x 5 m = 15 m2: rear margin is nil below 40 m2, front 3 m leaves 3 x 2 m
  assert.ok(Math.abs(reg1([road('R', 9, -20, -9, 60, 0)], [small]).rows[0].buildableArea - 6) < 0.2);
});

test('register: chosen vs actual size, percentage and a reason; flags are kept, not hidden', () => {
  const roads = [road('R', 9, -20, -9, 80, 0)], b = brief([{ id: 'A', w: 6, d: 18, share: 100 }]);
  const r = reg1(roads, [plot('P-1', 10, 0.5, 16, 18.5), plot('P-2', 20, 0.5, 28, 18.5, { flags: ['stretched'] }), plot('P-3', 40, 0.5, 45, 15.5, { flags: ['edge'] })], b);
  const [a, st, e] = r.rows;
  assert.equal(a.reason, 'as chosen'); assert.equal(a.belowChosen, false); assert.equal(a.diffPct, 0);
  assert.ok(st.diffPct > 30 && /stretched/.test(st.reason)); assert.equal(st.belowChosen, false);
  assert.equal(e.belowChosen, true); assert.equal(e.exempt, true); assert.match(e.reason, /edge plot/);
  assert.equal(r.summary.belowChosen, 1); assert.equal(r.summary.belowChosenUnexplained, 0);
  const unflagged = reg1(roads, [plot('P-4', 40, 0.5, 45, 15.5)], b); // smaller than chosen and not flagged: must surface
  assert.equal(unflagged.summary.belowChosenUnexplained, 1); assert.match(unflagged.rows[0].reason, /no reason recorded/);
});

test('rules shown with the register: MP values are LAW with the read date, other profiles ASSUMPTION; coverage is UNKNOWN', () => {
  const mp = setbackRules('MP'), other = setbackRules('MH');
  for (const id of ['front', 'rear', 'side', 'far']) { assert.equal(mp.find((x) => x.id === id).class, 'LAW'); assert.equal(mp.find((x) => x.id === id).verifiedAt, MP_VERIFIED_AT); assert.equal(other.find((x) => x.id === id).class, 'ASSUMPTION'); }
  assert.equal(mp.find((x) => x.id === 'coverage').class, 'UNKNOWN'); assert.equal(mp.find((x) => x.id === 'roadside').class, 'ASSUMPTION');
  assert.ok(mp.every((x) => x.source && x.source.length > 5));
});

test('a concave (L-shaped) plot gets a cautious envelope that stays inside the plot', () => {
  const roads = [road('R', 9, -20, -9, 60, 0)];
  const L = { id: 'P-L', typeId: 'A', label: 'A', w: 10, d: 15, area: 10 * 15 - 4 * 6, outer: [[10, 0.5], [20, 0.5], [20, 15.5], [14, 15.5], [14, 9.5], [10, 9.5]], frontEdge: [[10, 0.5], [20, 0.5]], flags: ['edge'] };
  const r = reg1(roads, [L]).rows[0];
  assert.ok(r.buildableArea > 20 && r.buildableArea < L.area, String(r.buildableArea));
});

test('csv export carries units-free numbers and the reason', () => {
  const roads = [road('R', 9, -20, -9, 80, 0)], r = reg1(roads, [plot('P-1', 10, 0.5, 16, 18.5)]), csv = registerCsv(r).split('\n');
  assert.match(csv[0], /buildable_area/); assert.match(csv[1], /^P-1,A,row,/); assert.match(csv[1], /as chosen/);
});

test('engine run: v.register and compliance checks exist on every variant; coverage stays UNKNOWN; the 3 plot checks carry classes', async () => {
  const b = defaultBrief(); b.site = { outer: [[0, 0], [160, 0], [160, 110], [0, 110]] }; b.profile = 'MP'; b.options.variants = 5;
  const res = await generate(b);
  for (const v of res.variants) {
    assert.equal(v.register.rows.length, v.plots.length, 'one register row per plot');
    assert.equal(v.register.summary.coverage, 'UNKNOWN');
    const by = Object.fromEntries(v.compliance.checks.map((c) => [c.id, c]));
    assert.equal(by['plot-chosen'].class, 'TARGET'); assert.equal(by['buildable-positive'].class, 'DERIVED'); assert.equal(by['reg-far'].class, 'LAW');
    assert.equal(by['buildable-positive'].status, v.register.summary.noEnvelope ? 'fail' : 'pass');
    for (const k of ['plots', 'stats', 'roads']) assert.ok(v[k], 'existing field ' + k + ' is still there');
  }
});
