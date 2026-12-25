// The engine must not depend on the one boundary it was tuned on. The same MP brief is run on very different outlines and styles; each layout must
// keep the hard geometry honest: no crash, no plot on a road or on another plot, no plot on a park, every amenity on a road, clean plot shapes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeBrief } from '../src/engine/brief.js';
import { buildCandidate } from '../src/engine/layout.js';
import { checkCompliance } from '../src/engine/compliance.js';
import { polyArea, interArea } from '../src/engine/geometry.js';

const base = JSON.parse(readFileSync(new URL('../samples/sample_brief.json', import.meta.url)));
const rot = (pts, deg, c) => { const a = deg * Math.PI / 180, co = Math.cos(a), si = Math.sin(a); return pts.map(([x, y]) => [c[0] + (x - c[0]) * co - (y - c[1]) * si, c[1] + (x - c[0]) * si + (y - c[1]) * co]); };
const SITES = {
  small: [[0, 0], [150, 0], [150, 120], [0, 120]],
  strip: [[0, 0], [620, 0], [620, 110], [0, 110]],
  cshape: [[0, 0], [320, 0], [320, 80], [110, 80], [110, 190], [320, 190], [320, 270], [0, 270]],
  rotated: rot([[0, 0], [300, 0], [300, 200], [0, 200]], 35, [150, 100]),
  pentagon: [[40, 0], [380, 20], [420, 200], [210, 300], [0, 190]],
};
const HARD = ['overlap', 'inside', 'onroad', 'access', 'amen-access', 'amen-road', 'plot-open', 'plot-shape', 'measure'];

for (const [name, outer] of Object.entries(SITES)) {
  for (const style of ['grid', 'ring', 'hub', 'greenspine']) {
    if (name === 'pentagon' && style !== 'greenspine' && style !== 'hub') continue; // the slowest outline: two styles are enough here
    test(`${name} / ${style}: hard geometry holds on a boundary the engine was not tuned on`, () => {
      const brief = normalizeBrief({ ...base, site: { outer }, entry: {}, entries: [], roadSideEdges: [], entryCount: 0, context: null, targetPlots: null });
      const L = buildCandidate(brief, style, {});
      assert.ok(L.plots.length > 20, 'plots were made');
      const by = Object.fromEntries(checkCompliance(L, brief, brief.profile || 'MP').checks.map(c => [c.id, c]));
      for (const id of HARD) if (by[id]) assert.equal(by[id].status, 'pass', `${name}/${style}: ${id} -> ${by[id].value}`);
      const P = p => ({ outer: p.outer, holes: [] });
      let pp = 0; for (let i = 0; i < L.plots.length; i++) for (let j = i + 1; j < L.plots.length; j++) pp += interArea([P(L.plots[i])], [P(L.plots[j])]);
      assert.ok(pp < 3, `${name}/${style}: plots overlap by ${pp.toFixed(1)} m2`);
      assert.ok(L.plots.every(p => polyArea(P(p)) > 20), 'no plot is a crumb');
    });
  }
}
