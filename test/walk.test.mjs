// Route-based walk access (src/engine/walk.js) on a tiny synthetic layout. Run alone: node --test test/walk.test.mjs
//
//        B1 (x 0..8)            B2 (x 148..156)
//   y150 |park|                    |Q (plot, front on B2 at y 140)
//        |    |                    |
//   y 45 |P1  |                    |
//   y  0 +----------- H (y 0..8, x 0..400) -----------
// Park at the top of B1, plot Q at the top of B2. Straight line park -> Q is about 120 m; by road it is down B1, along H, up B2: about 420 m.
import test from 'node:test';
import assert from 'node:assert/strict';
import { walkAccess } from '../src/engine/walk.js';
import { scoreLayout } from '../src/engine/score.js';

const rect = (x0, y0, x1, y1) => ({ outer: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], holes: [] });
const area = (p) => { const [[x0, y0], , [x1, y1]] = p.outer; return (x1 - x0) * (y1 - y0); };
const road = (id, x0, y0, x1, y1) => ({ id, kind: 'street', width: 8, polygon: rect(x0, y0, x1, y1), length: Math.max(x1 - x0, y1 - y0) });
const amen = (id, kind, x0, y0, x1, y1) => { const polygon = rect(x0, y0, x1, y1); return { id, kind, name: id, polygon, area: area(polygon), anchor: [(x0 + x1) / 2, (y0 + y1) / 2] }; };
const plot = (id, x0, y0, x1, y1, front) => { const outer = rect(x0, y0, x1, y1).outer; return { id, typeId: 'A', outer, area: area({ outer }), frontEdge: front, w: 10, d: 20, facing: 'E', corner: false, block: 'B1' }; };

function layout({ park = true, near = false, shop = false } = {}) {
  const amenities = [];
  if (park) amenities.push(amen('park-1', 'park', 8, 120, 28, 150));
  if (near) amenities.push(amen('park-2', 'park', 128, 120, 148, 150)); // a second garden next to Q
  if (shop) amenities.push(amen('shop', 'commercial', 8, 12, 28, 32));
  return {
    id: 'T', site: { outer: rect(0, 0, 400, 160).outer, holes: [], area: 400 * 160, gates: [{ xy: [400, 4], normal: [-1, 0], width: 8, linked: true, primary: true }] },
    roads: [road('H', 0, 0, 400, 8), road('B1', 0, 0, 8, 150), road('B2', 148, 0, 156, 150)],
    plots: [plot('P1', 8, 40, 28, 50, [[8, 40], [8, 50]]), plot('Q', 128, 135, 148, 145, [[148, 135], [148, 145]])],
    amenities, greens: [], warnings: [],
  };
}

test('T03: route distance, not straight line (a wall blocks a circle): Q is 120 m from the park in a straight line but over 300 m by road, so it is not covered', () => {
  const L = layout(), w = walkAccess(L);
  const q = w.perPlot.find(r => r.id === 'Q'), p1 = w.perPlot.find(r => r.id === 'P1');
  const straight = Math.hypot(q.front[0] - 28, q.front[1] - 135); // Q front point to the nearest edge of the park (x 28, y 120..150)
  assert.ok(straight < 130, `straight line ${straight}`);
  assert.ok(q.park > 380 && q.park < 480, `route to the park ${q.park} m (expected about 420)`);
  assert.ok(p1.park < 120, `P1 is on the same branch as the park: ${p1.park} m`);
  assert.equal(w.parkPct, 50, 'only P1 is within 300 m by road');
  // the straight-line rule would have said 100 %
  assert.ok(L.plots.every(p => Math.hypot(...[frontMid(p)[0] - 28, Math.max(0, Math.abs(frontMid(p)[1] - 135) - 15)]) <= 300));
  assert.ok(w.detour > 1.5, `detour ${w.detour}: Q alone makes the average route much longer than the straight line`);
});
const frontMid = (p) => [(p.frontEdge[0][0] + p.frontEdge[1][0]) / 2, (p.frontEdge[0][1] + p.frontEdge[1][1]) / 2];

test('coverage drops when the park is removed and rises with a second garden beside Q', () => {
  const base = walkAccess(layout()), none = walkAccess(layout({ park: false })), two = walkAccess(layout({ near: true }));
  assert.equal(none.parkPct, 0);
  assert.ok(none.access < base.access, `${none.access} < ${base.access}`);
  assert.equal(two.parkPct, 100);
  assert.ok(two.access > base.access);
});

test('access is between 0 and 1 and a class the layout does not have is left out, not zero', () => {
  for (const o of [{}, { park: false }, { near: true }, { near: true, shop: true }]) {
    const w = walkAccess(layout(o));
    assert.ok(w.access >= 0 && w.access <= 1, `access ${w.access}`);
    assert.ok(w.parkPct >= 0 && w.parkPct <= 100);
  }
  const noShop = walkAccess(layout({ near: true })), shop = walkAccess(layout({ near: true, shop: true }));
  assert.equal(noShop.shopPct, null);
  assert.equal(noShop.access, 1, 'garden covered everywhere and no shop class: nothing to penalise');
  assert.equal(shop.shopPct, 100, 'shop at the foot of B1: P1 about 15 m, Q about 260 m down B2 and along H');
  assert.equal(walkAccess(layout({ near: true, shop: true }), { shopM: 200 }).shopPct, 50, 'with a 200 m limit only P1 reaches the shop');
});

test('gates connect every plot; a plot on a road that is cut off from the gate is not connected', () => {
  const L = layout({ near: true }), w = walkAccess(L);
  assert.equal(w.connectedPct, 100);
  const cut = layout({ near: true });
  cut.roads = [road('H2', 160, 0, 400, 8), road('B1', 0, 0, 8, 150), road('B2', 148, 0, 156, 150)]; // the gate road no longer reaches B1 or B2: both are islands
  const wc = walkAccess(cut);
  assert.equal(wc.connectedPct, 0);
});

test('scoreLayout takes score.access from the walk and keeps the score object shape and 0..100 total', () => {
  const brief = { plotTypes: [{ id: 'A', label: 'A', share: 100, w: 10, d: 20 }], options: { preferEastFacing: false }, greenMinPct: 5, amenities: [], targetPlots: 0 };
  const L = layout();
  scoreLayout(L, brief);
  const w = walkAccess(layout(), { cell: 2.5, fast: true });
  assert.equal(L.score.parts.access, +w.access.toFixed(3));
  assert.ok(L.score.parts.access < 1);
  assert.deepEqual(Object.keys(L.score.walk), ['parkPct', 'shopPct', 'clubPct', 'detour']);
  assert.ok(L.score.total >= 0 && L.score.total <= 100);
  assert.ok(['yield', 'targetMatch', 'green', 'roadEconomy', 'corners', 'access', 'compactness', 'orientation'].every(k => k in L.score.parts));
});
