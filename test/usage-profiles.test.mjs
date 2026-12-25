import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVITIES, ARCHETYPES, SEASONS, GATE_TRIPS, HOURS, shape, archetypeOfKind, listAssumptions, validateProfiles, normalizeUsage, CLASS } from '../src/engine/usageProfiles.js';

test('every hourly profile has 24 values that sum to 1; every season has 12 values with mean 1', () => {
  assert.deepEqual(validateProfiles(), []);
});

test('shape(): bands plus a rest share sum to exactly 1 and never put share outside the bands and rest hours', () => {
  const s = shape([[7, 9, 0.25], [17, 21, 0.6]], 0.15);
  assert.equal(s.length, HOURS);
  assert.ok(Math.abs(s.reduce((t, x) => t + x, 0) - 1) < 1e-12);
  assert.ok(s[7] > 0 && s[8] > 0 && s[17] > 0 && s[20] > 0);
  assert.equal(s[3], 0); // the night is outside the default rest hours (6..22)
  assert.ok(Math.abs(s[7] + s[8] - 0.25) < 1e-9); // the band keeps its own share; the rest share goes only to the 10 hours of 6..22 that are in no band
  assert.ok(Math.abs(s[9] - 0.015) < 1e-9);
});

test('a validator rejects a broken profile with a readable message', () => {
  const bad = { x: { ...ACTIVITIES.shop, hourly: { weekday: new Array(24).fill(0.1), weekend: ACTIVITIES.shop.hourly.weekend } } };
  assert.ok(validateProfiles(bad, SEASONS).some(m => /sum to/.test(m)));
  assert.ok(validateProfiles(ACTIVITIES, { ...SEASONS, pool: [1, 2, 3] }).some(m => /needs 12/.test(m)));
  assert.ok(validateProfiles(ACTIVITIES, { ...SEASONS, pool: new Array(12).fill(2) }).some(m => /mean/.test(m)));
});

test('archetypes: planner kinds map as the plan says; service kinds have no visitors; an unknown kind is "not modelled" (null), never silently zero', () => {
  assert.equal(archetypeOfKind('park'), 'A2'); assert.equal(archetypeOfKind('kids'), 'A3'); assert.equal(archetypeOfKind('sports'), 'A4');
  assert.equal(archetypeOfKind('clubhouse'), 'A5'); assert.equal(archetypeOfKind('community'), 'A6'); assert.equal(archetypeOfKind('temple'), 'A7');
  assert.equal(archetypeOfKind('commercial'), 'A1'); assert.equal(archetypeOfKind('utility'), 'A8'); assert.equal(archetypeOfKind('substation'), 'A8'); assert.equal(archetypeOfKind('plaza'), 'A2');
  assert.equal(archetypeOfKind('invented-name'), null);
  assert.equal(ARCHETYPES.A8.activity, null);
  for (const a of Object.values(ARCHETYPES)) if (a.activity) assert.ok(ACTIVITIES[a.activity], 'default activity exists: ' + a.activity);
});

test('honesty: every default carries a class and a source; the visitors line is UNKNOWN, never a number dressed as fact', () => {
  for (const x of listAssumptions()) { assert.ok(x.class in CLASS, x.id + ' has a class'); assert.ok(x.source && String(x.source).length > 3, x.id + ' has a source'); }
  assert.equal(ACTIVITIES.visitors.class, CLASS.UNKNOWN);
  assert.ok(Math.abs(GATE_TRIPS.leave.reduce((t, x) => t + x, 0) - 1) < 1e-9);
});

test('seasons: pool peaks in the hot months, hall in the wedding months, and every other activity is flat', () => {
  assert.ok(SEASONS.pool[4] > SEASONS.pool[0] * 5);
  assert.ok(SEASONS.hall[10] > SEASONS.hall[6]);
  for (const [id, a] of Object.entries(ACTIVITIES)) if (!['pool', 'hall', 'temple'].includes(id)) assert.equal(a.season, 'flat', id);
});

test('normalizeUsage: no input gives the defaults; a valid override changes only that field and keeps its range', () => {
  const d = normalizeUsage(undefined); assert.equal(d.ok, true); assert.deepEqual(d.errors, []); assert.equal(d.usage.activities.garden.users.v, 0.3);
  const r = normalizeUsage({ activities: { garden: { users: 0.5, stayH: 1 } }, thresholds: { busyPct: 60 } });
  assert.equal(r.ok, true); assert.equal(r.usage.activities.garden.users.v, 0.5); assert.equal(r.usage.activities.garden.users.hi, 0.5); assert.equal(r.usage.activities.garden.stayH, 1);
  assert.equal(r.usage.thresholds.busyPct, 60); assert.equal(ACTIVITIES.garden.users.v, 0.3, 'the shared defaults are never mutated');
});

test('normalizeUsage: every kind of bad input is rejected with a readable message, and the result falls back to the defaults (never a quietly different heatmap)', () => {
  const bad = [
    [{ activities: { tennis: { users: 0.1 } } }, /unknown activity "tennis"/],
    [{ activities: { garden: { users: 1.5 } } }, /activities\.garden\.users must be a number from 0 to 1/],
    [{ activities: { garden: { hourly: { weekday: [1, 0, 0] } } } }, /needs 24 numbers/],
    [{ activities: { garden: { hourly: { weekday: new Array(24).fill(0.1) } } } }, /sums to 2\.400, it must sum to 1/],
    [{ activities: { garden: { colour: 'red' } } }, /not a field the brief may change/],
    [{ activities: { garden: { season: 'winter' } } }, /unknown season "winter"/],
    [{ seasons: { pool: [1, 2, 3] } }, /needs 12 numbers/],
    [{ seasons: { pool: new Array(12).fill(2) } }, /mean of 2\.000, it must be 1/],
    [{ thresholds: { speed: 3 } }, /not a threshold/],
    ['text', /must be an object/],
  ];
  for (const [raw, re] of bad) { const r = normalizeUsage(raw); assert.equal(r.ok, false, JSON.stringify(raw)); assert.ok(r.errors.some(e => re.test(e)), `${JSON.stringify(raw)} -> ${r.errors}`); assert.equal(r.usage.activities.garden.users.v, 0.3); }
});
