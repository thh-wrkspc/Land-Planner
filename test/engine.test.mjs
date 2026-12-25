import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, defaultBrief } from '../src/engine/index.js';
import { polyArea, interArea } from '../src/engine/geometry.js';

const L = [[0, 0], [140, 0], [140, 60], [80, 60], [80, 150], [0, 150]];
const brief = () => { const b = defaultBrief(); b.site = { outer: L }; return b; };

test('generates >=5 variants with consistent schema', async () => {
  const r = await generate(brief());
  assert.ok(r.variants.length >= 5);
  for (const v of r.variants) {
    assert.ok(v.plots.length > 0 && v.roads.length > 0);
    assert.ok(v.score.total > 0 && v.score.total <= 100);
    const p = v.stats.pct, unplanned = 100 * (v.stats.leftoverArea + v.stats.bufferArea) / v.stats.siteArea; assert.ok(Math.abs(p.plots + p.roads + p.amenities + p.green + unplanned - 100) < 3, `pct sum ${v.style}`);
    for (const pl of v.plots) if (!pl.flags.includes('edge')) assert.equal(pl.outer.length, 4);
  }
});

test('plots do not overlap and stay inside the site', async () => {
  const r = await generate(brief());
  const site = [{ outer: L }];
  for (const v of r.variants) {
    const ps = v.plots.map(p => ({ outer: p.outer }));
    for (let i = 0; i < ps.length; i++) {
      assert.ok(interArea([ps[i]], site) > 0.99 * polyArea(ps[i]), `${v.style} ${v.plots[i].id} outside`);
      for (let j = i + 1; j < ps.length; j++) assert.ok(interArea([ps[i]], [ps[j]]) < 0.5, `${v.style} overlap ${i}/${j}`);
    }
  }
});

test('target plot count drives the layout (plot size adapts)', async () => {
  const b = brief(); b.targetPlots = 30;
  const r = await generate(b);
  // Decision 2 (16 Dec 2026): the target is met while the land allows it; where it does not, the variant has fewer plots AND says so (never silently).
  assert.ok(r.variants.some(v => v.plots.length === 30), 'at least one variant reaches the target');
  for (const v of r.variants) {
    assert.ok(v.params.plotScale <= 1.25);
    assert.ok(v.plots.length <= 30, `${v.style}: never more than the target`);
    if (v.plots.length < 30) assert.ok(v.warnings.some(w => /Only \d+ plots fit/.test(w)) || v.compliance.checks.find(c => c.id === 'target').status !== 'pass', `${v.style}: a shortfall must be stated`);
  }
});

import { checkCompliance } from '../src/engine/index.js';

test('compliance runs on every variant and has a verdict', async () => {
  const r = await generate(brief());
  for (const v of r.variants) {
    assert.ok(v.compliance && v.compliance.checks.length >= 18);
    assert.ok(['Likely approvable', 'Approvable with remarks', 'Needs changes'].includes(v.compliance.verdict));
    assert.equal(v.compliance.checks.find(c => c.id === 'overlap').status, 'pass', v.style);
    assert.equal(v.compliance.checks.find(c => c.id === 'access').status, 'pass', v.style);
  }
});

test('compliance catches a broken layout', async () => {
  const r = await generate(brief());
  const v = JSON.parse(JSON.stringify(r.variants[0]));
  v.plots[1].outer = v.plots[0].outer.map(([x, y]) => [x + 1, y + 1]); // overlap
  v.plots[2].outer = v.plots[2].outer.map(([x, y]) => [x - 500, y]);   // outside the site
  v.stats.minPlot = 20;
  const c = checkCompliance(v, r.brief);
  assert.equal(c.verdict, 'Needs changes');
  assert.equal(c.checks.find(k => k.id === 'overlap').status, 'fail');
  assert.equal(c.checks.find(k => k.id === 'inside').status, 'fail');
});

test('plots are never shrunk below the legal minimum', async () => {
  const b = brief(); b.targetPlots = 400;
  const r = await generate(b);
  for (const v of r.variants) for (const p of v.plots) { assert.ok(p.area >= 49.5 && Math.min(p.w, p.d) >= 5.9, `${v.style} ${p.id} ${p.w}x${p.d}`); }
});

// A count smaller than the land takes must not leave land lying: the spare plots become bigger plots or gardens, never leftover.
test('a target plot count leaves no more unused land than the automatic layouts', async () => {
  const waste = (v) => v.greens.filter((g) => g.kind === 'leftover').reduce((t, g) => t + g.area, 0) + v.amenities.filter((a) => /Plantation strip/.test(a.name)).reduce((t, a) => t + a.area, 0);
  const b = brief(); b.targetPlots = 30;
  const free = Math.max(...(await generate(brief())).variants.map(waste)), r = await generate(b);
  for (const v of r.variants) {
    assert.equal(v.plots.length, 30, `${v.style}: exactly the count asked for`);
    assert.ok(waste(v) <= free + 100, `${v.style}: ${Math.round(waste(v))} m2 unused against ${Math.round(free)} without a target`);
  }
});
