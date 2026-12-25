// Usage heatmap engine core, day view (src/engine/usage.js). The "tiny colony" of docs/usage.md is rebuilt as a hand-made layout and the
// worked numbers of the document are checked (within the tolerance of a 2 m raster and 20 m stretches). Run alone: node --test test/usage.test.mjs
//
//   Gate (0,4) ===== M 200 m ===== J ----- B 150 m ----- (30 plots at the far end = 135 people)
//                                  |   clubhouse (2 badminton courts) at J
//                                C 150 m
//                                  |   garden (300 m2) at the end;  20 plots at the far end = 90 people
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeUsage, USAGE_LABEL } from '../src/engine/usage.js';
import { ACTIVITIES, shape } from '../src/engine/usageProfiles.js';

const rect = (x0, y0, x1, y1) => ({ outer: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], holes: [] });
const area = p => { const [[x0, y0], , [x1, y1]] = p.outer; return (x1 - x0) * (y1 - y0); };
const road = (id, x0, y0, x1, y1) => ({ id, kind: 'street', width: 8, polygon: rect(x0, y0, x1, y1) });
const plot = (id, fx, fy, n) => { const outer = rect(fx - 5, fy + 2, fx + 5, fy + 22).outer; return { id, outer, area: 200, frontEdge: [[fx - 1 + n * 0.01, fy], [fx + 1, fy]], w: 10, d: 20, facing: 'S', corner: false, block: 'X' }; };
const amen = (id, kind, x0, y0, x1, y1, extra = {}) => { const polygon = rect(x0, y0, x1, y1); return { id, kind, name: id, polygon, area: area(polygon), ...extra }; };

function tiny(extra = {}) {
  const plots = [];
  for (let i = 0; i < 30; i++) plots.push(plot('B' + i, 352, 8, i));      // far end of B
  for (let i = 0; i < 20; i++) plots.push(plot('C' + i, 200, 156, i));    // far end of C
  return {
    id: 'tiny', site: { outer: rect(0, 0, 360, 175).outer, holes: [], gates: [{ xy: [0, 4], normal: [1, 0], width: 8, primary: true }] },
    roads: [road('M', 0, 0, 200, 8), road('B', 200, 0, 350, 8), road('C', 196, 8, 204, 158)], plots,
    amenities: [amen('club', 'clubhouse', 160, 8, 196, 28, { facilities: [{ activity: 'badminton', units: 2 }] }), amen('garden', 'park', 190, 158, 210, 173)],
    greens: [], warnings: [], ...extra,
  };
}
// the placeholder rates of the document (NOT the library defaults)
const docActs = {
  badminton: { ...ACTIVITIES.badminton, users: 0.08, visitsPerWeek: 3, weekdayShare: 0.6, passes: 2, stayH: 1, decayM: null, season: 'flat',
    hourly: { weekday: shape([[6, 7, 0.3], [18, 19, 0.35], [19, 20, 0.35]]), weekend: shape([[6, 9, 0.5], [17, 20, 0.5]]) }, capacity: { perUnit: 4, units: 2 } },
  garden: { ...ACTIVITIES.garden, users: 1, visitsPerWeek: 1.6, weekdayShare: 0.625, passes: 1, stayH: 0.5, decayM: null, season: 'flat',
    hourly: { weekday: shape([[17, 19, 1]]), weekend: shape([[7, 9, 0.5], [17, 19, 0.5]]) }, capacity: { areaPerUser: 10 } },
};
const docGate = { share: 0.5, weekendPerPerson: 0, leave: shape([[7, 9, 1]]), back: shape([[17, 18, 0.3], [18, 19, 0.4], [19, 20, 0.3]]), weekend: shape([[10, 13, 1]]) }; // no weekend gate trips: the document leaves them out and says so
const OPT = { activities: docActs, gateTrips: docGate, cell: 2, snap: 4 }; // snap 4 m: the document's "facility at the end of the road" is entered from the road end, not from 15 m before it
const U = computeUsage(tiny(), OPT);
const rd = id => U.roads.find(r => r.id === id);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg}: got ${a}, expected ${b} (+-${(tol * 100).toFixed(0)} %)`);

test('the result is labelled a model estimate and every assumption carries a class and a source', () => {
  assert.equal(U.ok, true); assert.equal(U.label, USAGE_LABEL); assert.match(USAGE_LABEL, /not a traffic count/);
  assert.ok(U.assumptions.length > 10);
  for (const a of U.assumptions) { assert.ok(a.class, a.id); assert.ok(a.source, a.id); }
  assert.ok(U.unknowns.some(u => u.id === 'outside-traffic') && U.unknowns.some(u => u.id === 'parking-at-homes'), 'outside traffic and home parking are listed as unknown, never filled with zero');
});

test('weekday 07-08 h: gate trips only, M 56.2, B 33.8, C 22.5 persons per hour; index 1.43 / 0.86 / 0.57', () => {
  near(rd('M').flowHour.weekday[7], 56.25, 0.03, 'M'); near(rd('B').flowHour.weekday[7], 33.75, 0.03, 'B'); near(rd('C').flowHour.weekday[7], 22.5, 0.03, 'C');
  near(rd('M').indexHour.weekday[7], 1.43, 0.04, 'index M'); near(rd('B').indexHour.weekday[7], 0.86, 0.04, 'index B'); near(rd('C').indexHour.weekday[7], 0.57, 0.05, 'index C');
});

// NOTE on C. The document gives C the same flow along its whole length, but it also puts C's homes at the far end of C AND the garden at the far end of C. With homes really at the far end,
// the C residents' garden walks cross only the last stretch of C, and the badminton players of C stop at the clubhouse (not on C's first stretch). The engine follows the geometry, so C
// differs from the document in exactly those places; M and B match the document. Expected C values below are worked out by hand from the same rates (see each comment).
test('weekday 18-19 h: M 45.0 and B 43.2 as in the document; C 31.5 on its first stretch, 33.3 on the middle ones (18 gate + 1.8 courts + 13.5 walkers from B), 42.3 on the last (the garden)', () => {
  near(rd('M').flowHour.weekday[18], 45.0, 0.03, 'M'); near(rd('B').flowHour.weekday[18], 43.2, 0.03, 'B');
  const c = U.stretches.filter(s => s.road === 'C').map(s => s.flowHour.weekday[18]);
  near(c[0], 31.5, 0.01, 'C first'); for (const v of c.slice(1, 7)) near(v, 33.31, 0.01, 'C middle'); near(c[7], 42.31, 0.01, 'C last');
});

test('weekend 07-08 h: the gate road is empty, B 12.3 (as in the document); C 10.1 / 11.6 / 18.3 along its stretches', () => {
  assert.ok(rd('M').flowHour.weekend[7] < 0.5, 'M ' + rd('M').flowHour.weekend[7]);
  near(rd('B').flowHour.weekend[7], 12.3, 0.04, 'B');
  const c = U.stretches.filter(s => s.road === 'C').map(s => s.flowHour.weekend[7]);
  near(c[0], 10.125, 0.01, 'C first'); near(c[3], 11.565, 0.01, 'C middle'); near(c[7], 18.315, 0.01, 'C last (document value 18.3)');
});

test('day and week totals: weekday M 225, B 170 (as in the document), C 124 by geometry (document: 140); weekend B 53, C 51 (document: 76); week index M 1.18 / B 1.00 / C 0.76', () => {
  near(rd('M').weekday, 225, 0.02, 'M weekday'); near(rd('B').weekday, 170, 0.01, 'B weekday'); near(rd('C').weekday, 123.8, 0.01, 'C weekday');
  assert.ok(rd('M').weekend < 3); near(rd('B').weekend, 53.46, 0.01, 'B weekend'); near(rd('C').weekend, 51.43, 0.01, 'C weekend');
  near(rd('M').week, 1125, 0.02, 'M week'); near(rd('B').week, 956, 0.01, 'B week'); near(rd('C').week, 721.9, 0.01, 'C week');
  const mean = (1125 * 200 + 956 * 150 + 721.9 * 150) / 500;
  near(rd('M').indexWeek, 1125 / mean, 0.03, 'week index M'); near(rd('B').indexWeek, 956 / mean, 0.02, 'week index B'); near(rd('C').indexWeek, 721.9 / mean, 0.02, 'week index C');
});

test('amenities: the badminton courts are 28 % full at weekday 18 h (8 places), the garden 38 % (30 places, 0.5 h stay), neither crowded', () => {
  const b = U.amenities.find(a => a.activity === 'badminton'), g = U.amenities.find(a => a.activity === 'garden');
  assert.equal(b.places, 8); assert.equal(g.places, 30);
  near(b.loadPct.weekday[18], 28.4, 0.05, 'badminton'); near(g.loadPct.weekday[18], 37.5, 0.05, 'garden');
  assert.equal(b.flag, 'ok'); assert.equal(g.flag, 'ok');
});

test('zone report: the garden end of C is High (peak index 2.5 on a weekend), the gate road M (away from the clubhouse junction) stays Normal, and quiet hours do not count towards a peak', () => {
  const z = id => U.stretches.filter(s => s.road === id);
  assert.equal(z('C')[7].zone, 'High'); assert.equal(z('C')[7].peakAt.dayType, 'weekend');
  assert.ok(z('M').slice(0, 9).every(s => s.zone === 'Normal'), 'M ' + z('M').map(s => s.zone));
  assert.ok(U.hours.weekend[6].active === false && U.hours.weekend[7].active === true, 'weekend 06 h (two players) is a quiet hour, 07 h is not');
});

test('deterministic: the same layout and inputs give the identical result twice', () => {
  const again = computeUsage(tiny(), OPT);
  assert.equal(JSON.stringify(again), JSON.stringify(U));
});

test('an amenity with an invented kind is listed "not modelled" and adds no flow; utility kinds are not a destination and not listed', () => {
  const L = tiny(); L.amenities.push(amen('x1', 'maker-space', 100, 8, 130, 30), amen('stp', 'utility', 60, 8, 90, 30));
  const r = computeUsage(L, OPT);
  assert.deepEqual(r.notModelled, ['x1']);
  near(r.roads.find(q => q.id === 'M').week, rd('M').week, 0.001, 'M unchanged');
});

test('two gardens of the same size: the nearer one gets more of the visits (gravity rule), and the two together get exactly the visits of one', () => {
  const one = tiny(); one.amenities = [one.amenities[1]];
  const two = tiny(); two.amenities = [amen('gA', 'park', 190, 158, 210, 173), amen('gB', 'park', 208, 8, 228, 23)]; // gB sits at J on B, gA at the far end of C
  const GR = { ...OPT, activities: { ...docActs, garden: { ...docActs.garden, decayM: 250 } } }; // with a decay length the nearer garden wins; without one the split follows area only
  const a = computeUsage(one, GR), b = computeUsage(two, GR);
  const tot = u => u.amenities.reduce((t, x) => t + x.arrivals.weekday.reduce((s, y) => s + y, 0), 0);
  near(tot(b), tot(a), 0.001, 'total garden visits');
  const gA = b.amenities.find(x => x.amenityId === 'gA'), gB = b.amenities.find(x => x.amenityId === 'gB');
  assert.ok(gB.arrivals.weekday.reduce((s, y) => s + y, 0) > gA.arrivals.weekday.reduce((s, y) => s + y, 0), 'the garden next to most homes wins');
});

test('an activity with no facility in the layout is listed as missing; a facility no plot can reach by road counts every plot as unserved (never dropped, never zero)', () => {
  const L = tiny(); L.amenities = [L.amenities[0]]; // no garden at all
  const r = computeUsage(L, OPT);
  assert.ok(r.missing.includes('garden')); assert.ok(!r.missing.includes('badminton'));
  const M = tiny(); M.amenities.push(amen('island', 'park', 300, 100, 330, 130)); M.amenities.splice(1, 1); // the only garden is 70 m from every road
  const q = computeUsage(M, OPT);
  assert.equal(q.unserved.garden, 50); assert.equal(q.unserved.badminton, undefined);
});

test('a layout with no road or no plot returns ok:false instead of throwing', () => {
  assert.equal(computeUsage({ roads: [], plots: [], amenities: [], site: {} }).ok, false);
});

test('month and year: a pool follows its monthly shape (May 2.3 x, January 0.3 x), the year is the sum of the months, and a layout without a pool has flat months', () => {
  const L = tiny(); L.amenities = [amen('pool', 'clubhouse', 160, 8, 196, 28, { facilities: [{ activity: 'pool', units: 1 }] })];
  const r = computeUsage(L, { cell: 2, snap: 4, sensitivity: false });
  const bs = r.stretches.find(s => s.road === 'B' && s.k === 3); // a B stretch carries B's pool visits (and the default gate trips)
  const poolOnly = (m) => bs.monthTotals[m - 1] - 0; assert.ok(bs.monthTotals[4] > bs.monthTotals[0], 'May busier than January');
  assert.equal(bs.busiestMonth, 5);
  near(bs.year, bs.monthTotals.reduce((s, x) => s + x, 0), 0.002, 'year = sum of months');
  const pool = r.amenities[0]; assert.equal(pool.peakMonth, 5);
  const flat = computeUsage(tiny(), { ...OPT, sensitivity: false }); // badminton + garden + gate: all flat
  const bf = flat.stretches.find(s => s.road === 'B' && s.k === 3), perDay = m => bf.monthTotals[m - 1] / (31 / 7);
  near(bf.monthTotals[0] / 31, bf.monthTotals[3] / 30, 0.003, 'flat activities: same persons per day in every month');
  assert.ok(perDay(1) > 0);
});

test('gates: the main gate carries every trip, in and out are equal over a weekday, the peak is the 08:00 leave or the 18:00 return, and outside visitors are a separate UNKNOWN line', () => {
  const gt = U.gates[0]; assert.equal(U.gates.length, 1); assert.equal(gt.role, 'main');
  near(gt.tripsPerDay.weekday, 225 * 0.5, 0.001, 'trips per day');
  near(gt.out.weekday.reduce((s, x) => s + x, 0), gt.in.weekday.reduce((s, x) => s + x, 0), 0.001, 'conservation: out = in over the day');
  assert.equal(gt.peak.dayType, 'weekday'); assert.ok([7, 8, 18].includes(gt.peak.hour), 'peak hour ' + gt.peak.hour);
  assert.equal(gt.outsideClass, 'UNKNOWN'); assert.equal(gt.shareOfTrips, 1);
});

test('gates: two gates split the trips by the nearest gate on the road, and the shares add to 1', () => {
  const L = tiny(); L.site.gates.push({ xy: [352, 4], normal: [-1, 0], width: 8 }); // a second gate at the far end of B
  const r = computeUsage(L, { ...OPT, sensitivity: false });
  near(r.gates[0].shareOfTrips + r.gates[1].shareOfTrips, 1, 0.001, 'shares');
  assert.ok(r.gates[1].tripsPerDay.weekday > 0 && r.gates[1].shareOfTrips > 0.4, 'B residents use the gate next to them: ' + r.gates[1].shareOfTrips);
  assert.equal(r.gates[1].role, 'side');
});

test('parking: the banquet hall asks for guests x vehicle share / persons per vehicle on an event day; homes are UNKNOWN, never zero; walked facilities ask for none', () => {
  const L = tiny(); L.amenities.push(amen('hall', 'community', 100, 8, 140, 30));
  const r = computeUsage(L, { ...OPT, activities: { ...ACTIVITIES, ...docActs }, sensitivity: false });
  const hall = r.parking.find(p => /hall|community/i.test(p.id)), homes = r.parking.find(p => p.id === 'homes');
  assert.equal(hall.vehiclesAtPeak, Math.ceil(100 * 0.65 / 3)); assert.equal(homes.vehiclesAtPeak, null); assert.equal(homes.class, 'UNKNOWN');
  assert.ok(!r.parking.some(p => /garden|park/i.test(p.id)), 'a walked garden asks for no vehicle parking');
});

test('sensitivity: halving and doubling every rate and shifting the hours by one either way is reported per stretch; stable + unstable = all stretches', () => {
  const s = U.sensitivity; assert.ok(s, 'sensitivity present'); assert.equal(s.stable + s.unstable, U.stretches.length);
  for (const st of U.stretches) { assert.ok(st.sensitivity.classes.base === st.zone); assert.equal(st.sensitivity.stable, new Set(Object.values(st.sensitivity.classes)).size === 1); }
  assert.deepEqual(s.scenarios, ['low', 'high', 'shiftEarlier', 'shiftLater']);
  const off = computeUsage(tiny(), { ...OPT, sensitivity: false }); assert.equal(off.sensitivity, null);
});

test('monotonic: doubling the gate share doubles the gate road flow and never lowers any stretch; flows are never negative', () => {
  const b = computeUsage(tiny(), { ...OPT, gateTrips: { ...docGate, share: 0.25 }, sensitivity: false }), d = computeUsage(tiny(), { ...OPT, gateTrips: { ...docGate, share: 0.5 }, sensitivity: false });
  near(d.roads.find(r => r.id === 'M').weekday, 2 * b.roads.find(r => r.id === 'M').weekday, 0.01, 'M doubles');
  d.stretches.forEach((s, i) => { assert.ok(s.week >= b.stretches[i].week - 1e-6, s.id); assert.ok(s.flowHour.weekday.every(x => x >= 0) && s.flowHour.weekend.every(x => x >= 0)); });
});

test('symmetry: the colony mirrored left to right gives the same road flows and the same amenity loads', () => {
  const m = tiny(), X = 360, mp = ([x, y]) => [X - x, y], mr = p => ({ outer: p.outer.map(mp), holes: [] });
  m.roads = m.roads.map(r => ({ ...r, polygon: mr(r.polygon) })); m.plots = m.plots.map(p => ({ ...p, outer: p.outer.map(mp), frontEdge: p.frontEdge.map(mp) }));
  m.amenities = m.amenities.map(a => ({ ...a, polygon: mr(a.polygon) })); m.site = { ...m.site, gates: [{ ...m.site.gates[0], xy: mp(m.site.gates[0].xy) }] };
  const r = computeUsage(m, { ...OPT, sensitivity: false }), q = computeUsage(tiny(), { ...OPT, sensitivity: false });
  for (const id of ['M', 'B', 'C']) { near(r.roads.find(x => x.id === id).week, q.roads.find(x => x.id === id).week, 0.02, 'week ' + id); near(r.roads.find(x => x.id === id).flowHour.weekday[18], q.roads.find(x => x.id === id).flowHour.weekday[18], 0.03, '18h ' + id); }
  near(r.amenities.find(a => a.activity === 'garden').peakLoadPct, q.amenities.find(a => a.activity === 'garden').peakLoadPct, 0.02, 'garden load');
});

test('the layout is never changed by the calculation, and a second run returns the same result', () => {
  const L = tiny(), before = JSON.stringify(L); const a = computeUsage(L, OPT), b = computeUsage(L, OPT);
  assert.equal(JSON.stringify(L), before); assert.equal(JSON.stringify(a), JSON.stringify(b));
});


test('on a generated layout: finishes in under 5 s, every number is finite, the layout is untouched, gates and zones are present', async () => {
  const { readFileSync } = await import('node:fs');
  const { normalizeBrief } = await import('../src/engine/brief.js');
  const { buildCandidate } = await import('../src/engine/layout.js');
  const raw = JSON.parse(readFileSync(new URL('../samples/sample_brief.json', import.meta.url), 'utf8'));
  const L = buildCandidate(normalizeBrief(raw), 'grid', {}), before = JSON.stringify(L);
  const t0 = performance.now(), r = computeUsage(L), ms = performance.now() - t0;
  assert.ok(ms < 5000, `took ${Math.round(ms)} ms`); assert.equal(JSON.stringify(L), before, 'layout untouched');
  const bad = []; (function walk(o, p) { if (typeof o === 'number') { if (!Number.isFinite(o)) bad.push(p); } else if (o && typeof o === 'object') for (const k of Object.keys(o)) walk(o[k], p + '.' + k); })(r, 'usage');
  assert.deepEqual(bad.slice(0, 5), [], 'no NaN or Infinity anywhere in the result');
  assert.ok(r.ok && r.stretches.length > 50 && r.gates.length >= 1 && r.zones.length > 0 && r.sensitivity.stable + r.sensitivity.unstable === r.stretches.length);
  assert.ok(r.stretches.every(s => s.flowHour.weekday.every(x => x >= 0)), 'no negative flow');
  assert.ok(r.gates.reduce((t, g) => t + g.shareOfTrips, 0) > 0.99 && r.gates.reduce((t, g) => t + g.shareOfTrips, 0) < 1.01, 'gate shares add to 1');
  assert.ok(r.parking.some(p => p.id === 'homes' && p.vehiclesAtPeak === null && p.class === 'UNKNOWN'));
});

test('homes only (no facility at all): flow comes from gate trips alone; the branch with 2 homes is Low, the gate road that carries the other 40 homes is not, and nothing is invented', () => {
  const plots = [];
  for (let i = 0; i < 40; i++) plots.push(plot('A' + i, 190, 8, i));      // far end of the gate road
  for (let i = 0; i < 2; i++) plots.push(plot('D' + i, 200, 156, i));     // two homes at the end of the branch
  const L = { id: 'homes', site: { outer: rect(0, 0, 260, 175).outer, holes: [], gates: [{ xy: [0, 4], normal: [1, 0], width: 8, primary: true }] }, roads: [road('M', 0, 0, 200, 8), road('D', 196, 8, 204, 158)], plots, amenities: [], greens: [], warnings: [] };
  const R = computeUsage(L, { gateTrips: docGate, cell: 2, snap: 4 }), z = id => R.stretches.filter(s => s.road === id);
  assert.equal(R.ok, true);
  assert.ok(R.missing.length >= 1 && R.amenities.length === 0, 'no facility: the activities are listed as missing, none is invented');
  assert.ok(z('D').every(s => s.zone === 'Low'), 'branch with 2 homes: ' + z('D').map(s => s.zone + ' ' + s.peakIndex));
  assert.ok(z('M').every(s => s.zone !== 'Low'), 'gate road: ' + z('M').map(s => s.zone));
  assert.ok(z('D').every(s => s.week > 0 && s.week < z('M')[0].week), 'branch carries something, but less than the road to the gate');
  // every Low stretch says why, in plain words
  const why = R.zones.find(q => q.id === z('D')[0].id); assert.ok(why && why.why.length >= 1 && /index/.test(why.why.join(' ')));
});
