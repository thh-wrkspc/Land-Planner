// Every check carries class / source / verifiedAt; things the tool cannot know are UNKNOWN (never pass); a failed LAW / integrity check ranks last.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, defaultBrief, checkCompliance } from '../src/engine/index.js';
import { NOT_RUN, MP_VERIFIED_AT } from '../src/engine/ruleMeta.js';

const L = [[0, 0], [140, 0], [140, 60], [80, 60], [80, 150], [0, 150]];
const brief = (profile) => { const b = defaultBrief(); b.site = { outer: L }; b.profile = profile; return b; };
const CLASSES = ['LAW', 'STANDARD', 'TARGET', 'ASSUMPTION', 'DERIVED'], STATUSES = ['pass', 'warn', 'fail', 'info', 'unknown', 'na'];
let mp; const run = async () => (mp ||= await generate(brief('MP')));

test('every check has a class, a status from the closed set, and a source (nothing is a norm without one)', async () => {
  const r = await run();
  for (const v of r.variants) for (const c of v.compliance.checks) {
    assert.ok(STATUSES.includes(c.status), `${c.id}: status ${c.status}`);
    assert.ok(c.source && String(c.source).length > 3, `${c.id}: no source`);
    assert.ok(c.status === 'unknown' ? c.class === null : CLASSES.includes(c.class), `${c.id}: class ${c.class}`);
    assert.equal(c.draft, false, `${c.id}: a draft rule is never applied`);
  }
});

test('MP: LAW checks carry the date the rule text was read; reference checks do not claim it (T17)', async () => {
  const r = await run(), checks = r.variants[0].compliance.checks;
  for (const c of checks) if (c.class === 'LAW') assert.equal(c.verifiedAt, MP_VERIFIED_AT, c.id); else assert.equal(c.verifiedAt, null, c.id);
  const by = Object.fromEntries(checks.map((c) => [c.id, c]));
  assert.equal(by['mp-turnspace'].class, 'LAW'); assert.equal(by['road-width'].class, 'LAW');
  assert.notEqual(by['park-dim'].class, 'LAW', 'a Maharashtra / Tamil Nadu rule is reference only under MP');
  assert.equal(by['ref-nbc-open'].class, 'STANDARD');
  assert.equal(by['garden-walk'].class, 'TARGET');
  assert.ok(!by.turning, 'the 9 x 9 m (Maharashtra) turning check is not shown for MP, whose Rule 43 is 121 m2 / 11 m');
  assert.match(r.variants[0].compliance.legalNote, /2026[^.]*NOT applied/i);
});

test('what the tool cannot know is UNKNOWN: listed, never counted as pass, fail or zero (T20)', async () => {
  const r = await run();
  for (const v of r.variants) {
    const c = v.compliance, unk = c.checks.filter((k) => k.status === 'unknown');
    assert.equal(unk.length, NOT_RUN.length); assert.equal(c.unknown, NOT_RUN.length);
    assert.ok(unk.every((k) => k.value === 'not run'));
    assert.equal(c.passed + c.warned + c.failed + c.checks.filter((k) => k.status === 'info' || k.status === 'na').length + c.unknown, c.total, 'every check is in exactly one bucket');
    assert.ok(c.evidence.pct < 100 && c.evidence.assessed === c.total - c.unknown);
    assert.equal(v.score.evidence.pct, c.evidence.pct, 'the score shows its evidence coverage');
  }
});

test('a variant that fails a LAW / integrity check ranks below every variant that does not, whatever its score (T11)', async () => {
  const r = await run();
  for (let i = 1; i < r.variants.length; i++) assert.ok((r.variants[i - 1].compliance.failedGate > 0) <= (r.variants[i].compliance.failedGate > 0), 'gate failures are listed last');
  // break one variant on purpose: put its first amenity on top of a plot; it must fail plot-open and be labelled
  const v = structuredClone(r.variants[0]), a = v.amenities[0], p = v.plots[0];
  a.polygon = { outer: p.outer.map((q) => [q[0], q[1]]), holes: [] };
  const c = checkCompliance(v, r.brief, 'MP');
  const k = c.checks.find((x) => x.id === 'plot-open');
  assert.equal(k.status, 'fail'); assert.equal(k.gate, true); assert.ok(c.failedGate >= 1);
});
