// People, services, Table 6 and siting checks, on small synthetic layouts (no engine run except the last test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeServices, ringGap, routeFrom, SERVICE_DEFAULTS } from '../src/engine/services.js';
import { normalizeBrief, defaultBrief, generate } from '../src/engine/index.js';

const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const poly = (x0, y0, x1, y1) => ({ outer: rect(x0, y0, x1, y1), holes: [] });
const amen = (id, kind, x0, y0, x1, y1) => ({ id, kind, name: id, area: (x1 - x0) * (y1 - y0), polygon: poly(x0, y0, x1, y1) });
const plotAt = (id, x0, y0, x1, y1) => ({ id, typeId: 'A', w: x1 - x0, d: y1 - y0, area: (x1 - x0) * (y1 - y0), outer: rect(x0, y0, x1, y1), frontEdge: [[x0, y0], [x1, y0]], flags: [] });
// 300 x 100 m site; main road 12 m wide along y 40..52 from the gate at x = 0; a cross street at x 30..39 (so 29 m of clear run inside the gate)
const base = (over = {}) => ({
  site: { area: 30000, outer: rect(0, 0, 300, 100), gates: [{ xy: [0, 46], normal: [1, 0], width: 12, primary: true, linked: true }], entry: { xy: [0, 46], normal: [1, 0], width: 12 } },
  roads: [{ id: 'R-main', kind: 'main', width: 12, polygon: poly(0, 40, 300, 52) }, { id: 'R-x', kind: 'street', width: 9, polygon: poly(30, 0, 39, 100) }],
  plots: [plotAt('P-1', 60, 53, 66, 71), plotAt('P-2', 70, 53, 76, 71)], amenities: [], greens: [], ...over,
});
const brief = (over = {}) => ({ ...normalizeBrief({ ...defaultBrief(), site: { outer: rect(0, 0, 300, 100) }, ...over }) });

test('the planning assumption: 350 plots x 1 dwelling x 4.5 persons = 1575 people, water 212.625 KLD, sewage 170.1 KLD (T08: more dwellings raise the load)', () => {
  const L = base({ plots: Array.from({ length: 350 }, (_, i) => plotAt('P-' + i, 60 + (i % 20) * 7, 53 + Math.floor(i / 20) * 20, 66 + (i % 20) * 7, 71 + Math.floor(i / 20) * 20)) });
  const s = computeServices(L, brief(), 'MP');
  assert.equal(s.dwellings.value, 350); assert.equal(s.population.value, 1575); assert.ok(Math.abs(s.water.value - 212.6) < 0.1); assert.ok(Math.abs(s.sewage.value - 170.1) < 0.1);
  assert.equal(s.dwellings.class, 'DERIVED'); assert.equal(s.population.class, 'ASSUMPTION'); assert.equal(s.water.class, 'ASSUMPTION'); assert.equal(s.sewage.class, 'DERIVED');
  assert.match(s.dwellings.source, /one dwelling per plot/);
  const two = computeServices(L, brief({ dwellingsPerPlot: 2 }), 'MP');
  assert.equal(two.population.value, 3150); assert.ok(two.water.value > 2 * s.water.value - 0.5, 'load doubles with two dwellings per plot');
});

test('personsPerDwelling comes from the brief, default 4.5, and bad values fall back to the default', () => {
  assert.equal(normalizeBrief({ ...defaultBrief(), site: { outer: rect(0, 0, 100, 100) } }).personsPerDwelling, 4.5);
  assert.equal(normalizeBrief({ ...defaultBrief(), site: { outer: rect(0, 0, 100, 100) }, personsPerDwelling: '5' }).personsPerDwelling, 5);
  for (const bad of [0, -3, 'abc', null, 99]) assert.equal(normalizeBrief({ ...defaultBrief(), site: { outer: rect(0, 0, 100, 100) }, personsPerDwelling: bad }).personsPerDwelling, 4.5, String(bad));
  const L = base(), s = computeServices(L, brief({ personsPerDwelling: 6 }), 'MP');
  assert.equal(s.population.value, 12); assert.equal(s.inputs.personsPerDwelling.value, 6);
  assert.equal(computeServices(L, brief(), 'MP').inputs.personsPerDwelling.class, 'ASSUMPTION');
});

test('every number carries a class and a source; what is not known is null with class UNKNOWN (never zero)', () => {
  const s = computeServices(base({ amenities: [amen('utility', 'utility', 100, 10, 120, 25), amen('substation', 'substation', 150, 10, 162, 22)] }), brief(), 'MP');
  const walk = (o, path) => { if (o && typeof o === 'object' && 'class' in o && 'source' in o && 'value' in o) { assert.ok(['LAW', 'STANDARD', 'TARGET', 'ASSUMPTION', 'DERIVED', 'UNKNOWN'].includes(o.class), path); assert.ok(String(o.source).length > 8, path); return; } if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) if (k !== 'siting' && k !== 'summary') walk(v, path + '.' + k); };
  walk(s, 'services');
  for (const u of [s.waste.quantity, s.power.demand, s.power.gridCapacity, s.waterSupply, s.substation.neededCount]) { assert.equal(u.value, null); assert.equal(u.class, 'UNKNOWN'); }
  assert.ok(s.summary.unknown.includes('power grid capacity') && s.summary.unknown.includes('water supply source'));
  assert.equal(s.summary.wasteKgPerDay, null); assert.equal(s.summary.powerKva, null);
});

test('waste and power get an estimate only when the brief supplies the per-person / per-dwelling figure, and then it is an ASSUMPTION', () => {
  const s = computeServices(base(), brief({ wasteKgPerCapitaDay: 0.5, powerKvaPerDwelling: 2 }), 'MP');
  assert.equal(s.waste.quantity.value, 5); assert.equal(s.waste.quantity.class, 'ASSUMPTION');
  assert.equal(s.power.demand.value, 4); assert.equal(s.power.demand.class, 'ASSUMPTION'); assert.equal(s.power.gridCapacity.value, null, 'the supply side stays unknown');
});

test('STP: land needed from the sewage flow against land provided; sub-station against the 12 x 12 m of Table 6', () => {
  const plots = Array.from({ length: 300 }, (_, i) => plotAt('P-' + i, 60 + (i % 20) * 7, 53 + Math.floor(i / 20) * 20, 66 + (i % 20) * 7, 71 + Math.floor(i / 20) * 20));
  const small = computeServices(base({ plots, amenities: [amen('utility', 'utility', 100, 10, 110, 20), amen('substation', 'substation', 150, 10, 160, 20)] }), brief(), 'MP');
  assert.ok(Math.abs(small.stp.neededM2.value - 300 * 4.5 * 135 * 0.8 / 1000 * 1.5) < 1); assert.equal(small.stp.enough, false); assert.ok(small.stp.shortfallM2 > 100);
  assert.equal(small.substation.items[0].meets12x12, false);
  const big = computeServices(base({ plots, amenities: [amen('utility', 'utility', 100, 10, 130, 30), amen('substation', 'substation', 150, 10, 162, 22)] }), brief(), 'MP');
  assert.equal(big.stp.enough, true); assert.equal(big.substation.items[0].meets12x12, true);
  assert.equal(big.substation.neededCount.value, null, 'how many sites are needed is not known');
  const none = computeServices(base({ plots }), brief(), 'MP'); assert.equal(none.stp.enough, false); assert.equal(none.stp.providedM2.value, 0);
});

test('Table 6: facilities by population, fractions are shown as fractions and not rounded up; the doubtful convenience-shop row is not evaluated', () => {
  const s = computeServices(base({ amenities: [amen('commercial', 'commercial', 10, 53, 25, 63), amen('temple', 'temple', 200, 60, 210, 70)] }), brief(), 'MP');
  const by = Object.fromEntries(s.table6.map((t) => [t.id, t]));
  assert.ok(by['primary-school'].needed < 1 && /not triggered/.test(by['primary-school'].state));
  assert.equal(by['religious'].provided, 1); assert.equal(by['convenience-shop'].state.startsWith('not evaluated'), true);
  assert.equal(by['primary-school'].class, 'LAW'); assert.equal(computeServices(base(), brief(), 'MH').table6[0].class, 'STANDARD');
  const big = computeServices(base({ plots: Array.from({ length: 1000 }, (_, i) => plotAt('P-' + i, 60 + (i % 30) * 7, 53 + Math.floor(i / 30) * 20, 66 + (i % 30) * 7, 71 + Math.floor(i / 30) * 20)) }), brief(), 'MP');
  assert.equal(big.table6.find((t) => t.id === 'primary-school').short, true, '4,500 people need a primary school and the layout has none');
});

test('geometry helpers: polygon gap and road route', () => {
  assert.equal(ringGap(rect(0, 0, 10, 10), rect(25, 0, 35, 10)), 15); assert.equal(ringGap(rect(0, 0, 10, 10), rect(5, 5, 15, 15)), 0); assert.equal(ringGap(rect(0, 0, 10, 10), rect(2, 2, 4, 4)), 0);
  const L = base(), r = routeFrom(L, [0, 46], [{ id: 'near', ring: rect(100, 53, 110, 60) }, { id: 'far', ring: rect(250, 53, 260, 60) }]);
  assert.ok(r[0].route >= 95 && r[0].route <= 112, JSON.stringify(r[0])); assert.ok(r[1].route >= 245 && r[1].route <= 262, JSON.stringify(r[1]));
  const cut = base({ roads: [{ id: 'a', width: 12, kind: 'main', polygon: poly(0, 40, 80, 52) }, { id: 'b', width: 12, kind: 'main', polygon: poly(150, 40, 300, 52) }] });
  assert.equal(routeFrom(cut, [0, 46], [{ id: 'far', ring: rect(250, 53, 260, 60) }])[0].route, null, 'no road connection: no route, not a long number');
});

test('siting: shops within 150 m of the gate by ROAD (not straight line)', () => {
  const near = computeServices(base({ amenities: [amen('commercial', 'commercial', 100, 53, 112, 63)] }), brief(), 'MP').siting.shop;
  assert.equal(near.status, 'pass'); assert.ok(near.nearestM <= 150);
  const far = computeServices(base({ amenities: [amen('commercial', 'commercial', 200, 53, 212, 63)] }), brief(), 'MP').siting.shop;
  assert.equal(far.status, 'warn'); assert.ok(far.over > 40, 'says by how much: ' + far.over);
  assert.equal(computeServices(base(), brief(), 'MP').siting.shop.status, 'na', 'no shop site is not a pass');
  const cutOff = computeServices(base({ roads: [{ id: 'a', width: 12, kind: 'main', polygon: poly(0, 40, 80, 52) }, { id: 'b', width: 12, kind: 'main', polygon: poly(150, 40, 300, 52) }], amenities: [amen('commercial', 'commercial', 200, 53, 212, 63)] }), brief(), 'MP').siting.shop;
  assert.equal(cutOff.status, 'unknown');
});

test('siting: noisy uses 30 m from plots, STP 30 m from plots and other amenities', () => {
  const plots = [plotAt('P-1', 60, 53, 66, 71)];
  const close = computeServices(base({ plots, amenities: [amen('sports', 'sports', 80, 53, 100, 73)] }), brief(), 'MP').siting.noisy; // 14 m gap
  assert.equal(close.status, 'warn'); assert.equal(close.items[0].plotsWithin, 1); assert.equal(close.items[0].nearestGapM, 14);
  const ok = computeServices(base({ plots, amenities: [amen('sports', 'sports', 100, 53, 120, 73)] }), brief(), 'MP').siting.noisy; // 34 m gap
  assert.equal(ok.status, 'pass');
  assert.equal(computeServices(base({ plots }), brief(), 'MP').siting.noisy.status, 'na');
  const stpNear = computeServices(base({ plots, amenities: [amen('utility', 'utility', 80, 53, 90, 63), amen('park-1', 'park', 95, 53, 120, 63)] }), brief(), 'MP').siting.stp;
  assert.equal(stpNear.status, 'warn'); assert.equal(stpNear.items[0].plotsWithin, 1); assert.equal(stpNear.items[0].amenitiesWithin, 1); assert.equal(stpNear.items[0].nearestPlotM, 14);
  const stpFar = computeServices(base({ plots, amenities: [amen('utility', 'utility', 120, 53, 130, 63), amen('substation', 'substation', 135, 53, 147, 65)] }), brief(), 'MP').siting.stp;
  assert.equal(stpFar.status, 'pass', 'the sub-station next to the STP is not counted as "other amenity"');
});

test('siting: queue length inside the gate is the clear run before the first side road (assumption: 3 vehicles x 6 m)', () => {
  const q = computeServices(base(), brief(), 'MP').siting.queue;
  assert.equal(q.neededM, 18); assert.ok(q.gates[0].runM >= 27 && q.gates[0].runM <= 30, JSON.stringify(q.gates[0])); assert.equal(q.status, 'pass');
  const long = computeServices(base(), brief({ gateQueueVehicles: 6 }), 'MP').siting.queue;
  assert.equal(long.neededM, 36); assert.equal(long.status, 'warn');
  const noRoad = base(); noRoad.roads = [{ id: 'R', kind: 'street', width: 9, polygon: poly(60, 0, 69, 100) }];
  assert.equal(computeServices(noRoad, brief(), 'MP').siting.queue.gates[0].runM, 0, 'a gate with no road inside it has no queue space');
  assert.equal(SERVICE_DEFAULTS.queueVehicles, 3);
});

test('engine run: v.services on every variant; unknowns are never a pass; the siting checks and service checks are in compliance with classes', async () => {
  const b = defaultBrief(); b.site = { outer: rect(0, 0, 160, 110) }; b.profile = 'MP'; b.options.variants = 5; b.personsPerDwelling = 5;
  const res = await generate(b);
  for (const v of res.variants) {
    assert.equal(v.services.summary.personsPerDwelling, 5); assert.equal(v.services.summary.population, v.plots.length * 5);
    const by = Object.fromEntries(v.compliance.checks.map((c) => [c.id, c]));
    for (const id of ['svc-people', 'svc-water', 'svc-sewage', 'svc-stp', 'svc-substation', 'svc-waste', 'svc-power', 'svc-table6', 'site-shop-gate', 'site-noisy', 'site-stp', 'site-queue']) assert.ok(by[id], id + ' missing');
    assert.equal(by['svc-waste'].status, 'info'); assert.equal(by['svc-power'].status, 'info'); assert.match(by['svc-power'].value, /UNKNOWN/); assert.match(by['svc-waste'].value, /UNKNOWN/);
    assert.equal(by['svc-water'].class, 'ASSUMPTION'); assert.equal(by['svc-sewage'].class, 'DERIVED'); assert.equal(by['site-noisy'].class, 'ASSUMPTION'); assert.equal(by['site-shop-gate'].class, 'TARGET');
    assert.ok(v.compliance.checks.some((c) => c.id === 'nr-grid' && c.status === 'unknown' && c.value === 'not run'), 'power grid capacity is listed as not assessed');
    assert.ok(v.compliance.checks.every((c) => !/^(svc|site)-/.test(c.id) || c.status !== 'fail'), 'estimates and siting preferences never fail a layout');
  }
});
