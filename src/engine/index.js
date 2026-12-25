// Copyright (C) 2026 The Hustle House. SPDX-License-Identifier: GPL-3.0-only
// Public engine API: generate(brief) -> Promise<{ brief, variants }>
import { normalizeBrief } from './brief.js';
import { buildCandidate, STYLES } from './layout.js';
import { buildRows, ROW_OPTION_SETS } from './rows.js';
import { buildRounds } from './rounds.js';
import { buildZoned, ZONE_OPTION_SETS, ZONE_CONCEPTS } from './rowzones.js';
import { finishVastu } from './vastu.js';
import { applyPlc } from './plc.js';
import { checkCompliance } from './compliance.js';
import { PROFILES } from './norms.js';
import { designGate, missingKinds } from './designgate.js';
import { ringCentroid, longSideAngles } from './geometry.js';
import { buildRegister } from './buildable.js';
import { computeServices } from './services.js';

export { normalizeBrief, defaultBrief } from './brief.js';
export { STYLES } from './layout.js';
export { checkCompliance } from './compliance.js';
export { PROFILES } from './norms.js';
export { buildRegister, plotEnvelope, registerCsv } from './buildable.js';
export { computeServices, SERVICE_DEFAULTS } from './services.js';
export { applyPlc, plcFor, plcRates, PLC_DEFAULTS, PLC_LABELS } from './plc.js';

const ORDER = ['grid', 'spine', 'ring', 'hub', 'tight', 'greenspine'];
const depthScaled = (brief, k) => k === 1 ? brief : { ...brief, plotTypes: brief.plotTypes.map(t => ({ ...t, d: t.d * k })) };
const scaled = (brief, k) => k === 1 ? brief : { ...brief, plotTypes: brief.plotTypes.map(t => ({ ...t, w: t.w * k, d: t.d * k })) };

/** With a target plot count the layout adapts: plots are scaled (0.6x..1.25x) until the count fits, then trimmed to exactly N. */
export function buildForTarget(brief, style, params) {
  const N = brief.targetPlots;
  if (!N) return buildCandidate(brief, style, params);
  const P = PROFILES[brief.profile || 'SAFE'] || PROFILES.SAFE;
  // never shrink a plot below the statutory minimum frontage / area of the chosen profile
  const kMin = Math.max(1, ...brief.plotTypes.map(t => Math.max(P.minFrontage / Math.min(t.w, t.d), Math.sqrt(P.minPlotArea / (t.w * t.d))))); // the chosen plot size is a floor: spare land makes plots bigger, a target that does not fit gives fewer plots
  let k = 1, best = null;
  for (let i = 0; i < 8; i++) {
    const L = buildCandidate(scaled(brief, k), style, { ...params, plotScale: k });
    // plots that were lost after the trim (cut back below the legal minimum, no road in front) count against the target
    // (a loss of up to 6 plots after the trim is the gate zones being cleared again at the end: the margin re-run below buys it back, so it does not reject this scale)
    const nearlyN = L.plots.length < N && N - L.plots.length <= 6 && (L.params.rawCount ?? 0) >= N;
    const c = L.plots.length < N && !nearlyN ? L.plots.length : (L.params.rawCount ?? L.plots.length);
    if (c >= N && (!best || k > best.k)) best = { L, k };
    if (!best || c < N) { const nk = Math.max(kMin, k * Math.sqrt(Math.max(c, 1) / N) * 0.98); if (nk >= k - 0.005) { if (!best) best = { L, k }; break; } k = nk; }
    else { if (c <= N * 1.03) break; const nk = Math.min(1.25, k * Math.sqrt(c / N)); if (nk <= k + 0.005) break; k = nk; }
  }
  let L = best.L;
  // The entrance zones (carveEntrances) take plots AFTER the trim to N: re-run with a margin equal to that loss so the target is met while the land allows it.
  for (let it = 0; it < 2 && L.plots.length < N; it++) {
    const margin = (L.params.trimMargin || 0) + (N - L.plots.length);
    const L2 = buildCandidate(scaled(brief, best.k), style, { ...params, plotScale: best.k, trimMargin: margin });
    if (Math.abs(L2.plots.length - N) >= Math.abs(L.plots.length - N)) break;
    L = L2;
  }
  if (best.k <= kMin + 0.005 && L.plots.length < N) L.warnings.unshift(`Only ${L.plots.length} plots fit at the chosen plot sizes; the requested ${N} cannot be reached on this site without making plots smaller.`);
  if (Math.abs(best.k - 1) > 0.01) L.warnings.unshift(`Plots scaled to ${Math.round(best.k * 100)}% of the requested size so that ${L.plots.length} fit the target of ${N}.`);
  L.params.plotScale = +best.k.toFixed(3);
  return L;
}
// the row grid can start at the bottom or at the top edge of the site and be shifted: the unavoidable remainder band moves with it. Every option is tried on this scan and the cleanest result is kept.
const GRID_SCAN = [0, 4, 8, 12, 16].flatMap(dp => [[dp, false], [dp, true]]);
const tick = () => new Promise(r => setTimeout(r, 0));
/** Land cut off from the gate (its roads had to be dropped) is wasted land: such a layout never ranks above one that uses all of the site. */
const wasted = (L) => ((L.params?.droppedRoad || 0) > 150 ? 1 : 0);
// Among layouts that pass the same checks, the cleaner one wins: every dead-end stub costs 0.25 score points and every small interior leftover piece 0.05 (ASSUMPTION: only a tie-breaker, never over a failed rule)
const tidyScore = (L) => (L.score.total - 0.25 * (L.deadEnds?.length || 0) - 0.05 * (L.greens || []).filter(g => (g.kind === 'buffer' || g.kind === 'leftover') && (g.area || 0) < 80).length);
const better = (L, best) => !best || L.compliance.failedGate < best.compliance.failedGate || (L.compliance.failedGate === best.compliance.failedGate && L.compliance.failed < best.compliance.failed) || (L.compliance.failedGate === best.compliance.failedGate && L.compliance.failed === best.compliance.failed && (L._gi ?? 0) < (best._gi ?? 0)) || (L.compliance.failedGate === best.compliance.failedGate && L.compliance.failed === best.compliance.failed && (L._gi ?? 0) === (best._gi ?? 0) && (wasted(L) < wasted(best) || (wasted(L) === wasted(best) && tidyScore(L) > tidyScore(best))));

const wasteArea = X => X.amenities.filter(a => /Plantation strip/.test(a.name)).reduce((t, a) => t + a.area, 0) + (X.greens || []).filter(g => g.kind === 'leftover').reduce((t, g) => t + g.area, 0);
const check = (L, brief) => { applyPlc(L, brief); L.compliance = checkCompliance(L, brief, brief.profile || 'SAFE'); L._gi = designGate(L, brief).issues.length; L._miss = missingKinds(L, brief).length; return L; };
/** legal gate first, then what was asked for, then the other checks: a negative number means a is the better of the two */
// ways a row plan is redrawn so that a colony is not only a straight grid
/** green that belongs to no garden */
const loose = X => (X.greens || []).filter(g => g.kind !== 'buffer').reduce((t, g) => t + g.area, 0);
/** The kinds of colony on offer. They differ in the roads themselves; each is tried a few ways and only its best clean plan is shown, so no two versions are the same layout with its garden moved. One that does not fit the land is left out. `rank` = the order they are shown in: straight and curved ones alternate. */
const PATTERNS = [
  { key: 'rounds', rank: 0, label: 'Full circular colony', note: 'Whole plots line the boundary with a loop road in front of them; inside it, circular roads run round one large garden.', least: 0.72, tries: [['rounds', { rounds: true, narrow: 26 }], ['rounds', { rounds: true, spokes: 8 }], ['rounds', { rounds: true, narrow: 26, garden: 0.5, typePerm: 1 }], ['rounds', { rounds: true, typePerm: 2, spokes: 8 }]] },
  { key: 'crescent', rank: 2, label: 'Crescent streets', note: 'Every street follows one long curve across the land, with the garden on the curve.', tries: [['centre', { curve: 'crescent' }], ['centre', { curve: 'crescent', typePerm: 1, parks: 2 }], ['split', { curve: 'crescent', typePerm: 2 }], ['centre', { curve: 'crescent', turn: true }]] },
  { key: 'round', rank: 4, label: 'Central circle', note: 'A round garden in the middle with a ring of plots and a ring road round it; the streets outside it are nearly straight.', tries: [['centre', { round: 1 }], ['centre', { round: 1, typePerm: 1 }], ['centre', { round: 1, typePerm: 2 }], ['centre', { round: 1, typePerm: 3 }]] },
  { key: 'boulevard', rank: 5, label: 'Garden boulevard', note: 'The entry road is a wide boulevard with a long garden down its middle, and plots on both sides look onto it.', tries: [['centre', { boulevard: true }], ['centre', { boulevard: true, typePerm: 2, lbScale: 0.7 }], ['split', { boulevard: true, typePerm: 1 }], ['centre', { boulevard: true, turn: true }]] },
  { key: 'loop', rank: 6, label: 'Loop road colony', note: 'One loop road runs right round the colony with whole plots along the boundary; straight streets fill the land inside it.', tries: [['rounds', { rounds: true, core: 'loop' }], ['rounds', { rounds: true, core: 'loop', typePerm: 1 }], ['rounds', { rounds: true, core: 'loop', typePerm: 2 }]] },
  { key: 'fan', rank: 7, label: 'Fan from the entrance', note: 'A round garden stands at the entrance; avenues spread out from it like a fan, and curved streets join them.', least: 0.7, tries: [['rounds', { rounds: true, core: 'fan' }], ['rounds', { rounds: true, core: 'fan', typePerm: 2 }], ['rounds', { rounds: true, core: 'fan', typePerm: 1, spokes: 7 }]] },
  { key: 'roundcurve', rank: 9, label: 'Circle with curved streets', note: 'A round garden and its ring of plots in the middle, with gently curving streets on every side of it.', tries: [['centre', { round: 1, curve: true, turn: true }], ['centre', { round: 1, curve: true, turn: true, typePerm: 1 }], ['centre', { round: 1, turn: true, typePerm: 1 }], ['centre', { round: 1, turn: true }]] },
];
/** the straight kinds, picked from the row and neighbourhood plans */
const STRAIGHT = [
  { rank: 1, label: 'Straight grid', is: (L) => !L.params.zoned },
  { rank: 3, label: 'Two neighbourhoods', is: (L) => /weave/.test(L.style) },
  { rank: 8, label: 'Bent avenue', is: (L) => /bend/.test(L.style) },
  { rank: 10, label: 'Long avenue', is: (L) => /along/.test(L.style) },
];
/** on small land few of the kinds above fit: straight plans whose garden and services stand in another part of the land fill up to `ENOUGH` */
const ENOUGH = 5, SMALL = [['rows-split', 'Two gardens'], ['rows-hub', 'Garden square'], ['rows-edge', 'Garden at the entrance'], ['rows-spine', 'Long garden'], ['rows-centre', 'Garden in the middle']].map(([style, label], i) => ({ rank: 11 + i, label, style }));
const byNeed = (a, b) => (a.compliance.failedGate > 0) - (b.compliance.failedGate > 0) || (a._miss || 0) - (b._miss || 0) || a.compliance.failed - b.compliance.failed;

/** One design recipe: a zoned concept, or one row strategy scanned over every grid offset with the cleanest result kept. null = does not fit this site. */
function buildRecipe({ brief, rowBrief, rowK, sk, p }) {
  try {
    const zone = !!ZONE_CONCEPTS[sk];
    const mark = X => X.plots.length * (1 + (X.plc?.avgPct || 0) / 200) - wasteArea(X) / 60; // more plots, and among equals more plots in prime spots
    const sized = (from, k) => { // one recipe at one plot size: a zoned concept scans its own grid offsets per neighbourhood, a row strategy is scanned here
      let L = null, first = null, tried = 0;
      for (const [dp, ft] of zone || p.round || p.rounds ? [[0, false]] : p.curve || p.boulevard ? GRID_SCAN.slice(0, 2) : GRID_SCAN) {
        const rp = zone ? p : { ...p, phase: (p.phase || 0) + dp, fromTop: ft }, X = p.rounds ? buildRounds(from, sk, rp) : zone ? buildZoned(from, sk, rp) : buildRows(from, sk, rp);
        if (!X || !X.plots.length) continue;
        // with the gate on a side edge the grid hangs on the entry road and the offsets change nothing: once the second one gives the very same plan the scan is over
        const print = JSON.stringify(X.plots.map(p => p.outer)); if (++tried === 2 && print === first) break; first = first ?? print;
        X.params.recipe = { sk, p: rp, ...(zone ? { zone: true } : {}), ...(k === 1 && rowK !== 1 ? { asChosen: true } : {}) };
        if (brief.targetPlots) X.params.plotScale = +k.toFixed(3);
        if (k !== 1) X.warnings = [k < 1 ? `Plots are ${Math.round((1 - k) * 100)}% shallower than chosen (frontage unchanged) to reach the target of ${brief.targetPlots}.` : `Plots are ${Math.round((k - 1) * 100)}% larger than chosen, so that the ${brief.targetPlots} plots asked for use the land.`, ...(X.warnings || [])];
        check(X, brief);
        if (!L || (byNeed(X, L) || X._gi - L._gi || mark(L) - mark(X)) < 0) L = X;
      }
      return L;
    };
    const L = sized(rowBrief, rowK);
    // bigger plots are only worth it while nothing is lost by them: if a size asked for no longer fits, a design check breaks, land is wasted or the count is missed, the chosen size is tried too
    if (rowK <= 1 || (L && !L._miss && !L._gi && L.plots.length >= brief.targetPlots && wasteArea(L) < 200)) return L;
    const U = sized(brief, 1);
    if (!U || !L) return U || L;
    return (byNeed(U, L) || U._gi - L._gi || (L.plots.length < brief.targetPlots) - (U.plots.length < brief.targetPlots) || wasteArea(U) - wasteArea(L) - 200) < 0 ? U : L;
  } catch (e) { console.warn("[planner] recipe left out:", sk, e); return null; /* a strategy that does not fit this site is simply not offered */ }
}

// Plot-type shares: the rows are built in whole bands, so the share of each type by COUNT drifts from the requested one. A closed loop fixes it: the shares that came out are compared with the requested ones, the
// difference is fed back as a bias into the choice of the next band's type, and the same layout recipe is built again. A rebuild is kept only if it is still clean, loses no more than 3 % of the plots and has the smaller error.
function balanceShares({ brief, rowBrief, layout, templeAt }) {
  const shareErr = X => { const n = X.plots.length || 1; return brief.plotTypes.reduce((e, t) => e + Math.abs(X.plots.filter(p => p.typeId === t.id).length / n - t.share / 100), 0) / 2; };
  let cur = layout; const bias = {}; let rc = cur.params.recipe; if (!rc) return cur;
  if (rc.p?.rounds) return cur; // its sizes were taken by the share still missing already
  if (rc.asChosen) rowBrief = brief; // this one kept the chosen plot size
  const keepScale = (X) => { if (layout.params.plotScale !== undefined) X.params.plotScale = layout.params.plotScale; }; // a rebuild is the same size
  // the shown layouts put the temple in different places: the ranking alone kept choosing the same spot. Taken only if nothing else gets worse
  if (templeAt && !rc.zone && !cur.params.vastu) {
    try {
      const p = { ...rc.p, templeAlone: true, templeAt }, X = buildRows(rowBrief, rc.sk, p);
      X.params.recipe = { ...rc, p }; keepScale(X); X.compliance = checkCompliance(X, brief, brief.profile || 'SAFE');
      if (X.compliance.failed <= cur.compliance.failed && designGate(X, brief).issues.length <= designGate(cur, brief).issues.length && X.plots.length >= 0.98 * cur.plots.length && wasteArea(X) <= wasteArea(cur) + 800) { cur = X; rc = X.params.recipe; }
    } catch { /* that spot does not fit this site: the layout stays as it is */ }
  }
  for (let it = 0; it < (rc.zone ? 2 : 3) && shareErr(cur) > 0.05; it++) {
    const n = cur.plots.length; for (const t of brief.plotTypes) bias[t.id] = (bias[t.id] || 0) + (t.share / 100 - cur.plots.filter(p => p.typeId === t.id).length / n) * 0.4;
    let X; try { X = rc.zone ? buildZoned(rowBrief, rc.sk, { ...rc.p, rows: { ...(rc.p.rows || {}), typeBias: bias } }) : buildRows(rowBrief, rc.sk, { ...rc.p, typeBias: bias }); } catch (e) { break; }
    if (X) keepScale(X);
    if (!X || !X.plots.length) break;
    X.params.recipe = rc; X.compliance = checkCompliance(X, brief, brief.profile || 'SAFE');
    if (X.compliance.failed > cur.compliance.failed || designGate(X, brief).issues.length > designGate(cur, brief).issues.length || X.plots.length < 0.97 * layout.plots.length || shareErr(X) >= shareErr(cur)) continue;
    cur = X;
  }
  return cur;
}

// Which way the rows run decides how much land is left unused: a boundary has sides in several directions, and only trying them tells which one fits best.
/** how well rows running at `angle` (null = along the single longest side) use the land: the best of a few offsets */
function tryFrame({ brief, rowBrief, angle }) {
  let best = null;
  for (const sk of ['centre', 'split']) for (const [phase, fromTop] of [[0, false], [8, false], [8, true], [16, true]]) {
    try {
      const X = buildRows(rowBrief, sk, { phase, fromTop, ...(angle === null ? {} : { frameAngle: angle }) });
      if (!X.plots.length) continue;
      check(X, brief);
      const r = { angle, gate: X.compliance.failedGate > 0 ? 1 : 0, miss: X._miss, fail: X.compliance.failed, gi: X._gi, mark: X.plots.length - wasteArea(X) / 60 };
      if (!best || byFrame(r, best) < 0) best = r;
    } catch { /* rows do not fit this way */ }
  }
  return best;
}
const byFrame = (a, b) => a.gate - b.gate || a.miss - b.miss || a.fail - b.fail || a.gi - b.gi || b.mark - a.mark;

/** The unit of work a pool can run on another thread: everything in and out is plain data. */
export const runJob = (job) => job.type === 'recipe' ? buildRecipe(job) : job.type === 'frame' ? tryFrame(job) : balanceShares(job);
const runHere = async (jobs, onDone) => { const out = []; for (const j of jobs) { await tick(); out.push(runJob(j)); onDone?.(j); } return out; };

/**
 * @param {object} input brief (see SPEC.md)
 * @param {{onProgress?:(p:{done:number,total:number,style:string})=>void, runJobs?:(jobs:object[],onDone:(job:object)=>void)=>Promise<object[]>}} [opts]
 *   runJobs runs the independent jobs in parallel (see pool.js); without it they run one after another. The result is the same.
 */
export async function generate(input, opts = {}) {
  const brief = normalizeBrief(input);
  const n = brief.options.variants;
  // The old generator (layout.js) is only a fallback now: the rows engine and the zoned concepts are tried first, and the old one runs when they do not give enough clean layouts (or when options.allLegacy asks for it)
  const variants = [];
  const runLegacy = async () => {
    // Only about two of the old-style (gridiron / hub) layouts survive next to the row layouts, and each costs several seconds: build 3 styles x 2 starts, not 6 x 4 (the generate time was ~7 minutes)
    const fast = n > 3 && !brief.options.allLegacy;
    const styles = fast ? ['grid', 'hub', 'ring'] : ORDER.slice(0, Math.min(n, ORDER.length));
    while (!fast && styles.length < n) styles.push(ORDER[styles.length % ORDER.length]); // >6 variants reuse styles with other params
    const cands = fast ? [{ phase: 1, fromTop: false }, { phase: 1, fromTop: true }] : [{ phase: 1, fromTop: false }, { phase: 0.6, fromTop: false }, { phase: 1, fromTop: true }, { phase: 0.6, fromTop: true }];
    const total = styles.length * cands.length;
    let done = 0;
    for (let si = 0; si < styles.length; si++) {
      const style = styles[si];
      let best = null;
      for (const [ci, params] of cands.entries()) {
        await tick();
        try {
          const L = buildForTarget(brief, style, { ...params, lbScale: si >= ORDER.length ? 0.85 : 1 });
          if (L.plots.length) { L.compliance = checkCompliance(L, brief, brief.profile || 'SAFE'); L._gi = designGate(L, brief).issues.length; if (better(L, best)) best = L; }
        } catch (e) { if (ci === 0 && si === 0) throw e; }
        opts.onProgress?.({ done: ++done, total, style });
      }
      if (best && wasted(best)) { // part of the site was cut off from the gate: try other block lengths / offsets before accepting that
        for (const ex of [{ lbScale: 0.85 }, { lbScale: 1.2 }, { lbScale: 0.7, phase: 0.6 }, { lbScale: 1.35, fromTop: true }, { lbScale: 0.85, fromTop: true }, { lbScale: 1.1, phase: 0.6, fromTop: true }]) {
          await tick();
          try { const L = buildForTarget(brief, style, { phase: 1, fromTop: false, ...ex }); if (L.plots.length) { L.compliance = checkCompliance(L, brief, brief.profile || 'SAFE'); L._gi = designGate(L, brief).issues.length; if (better(L, best)) best = L; } } catch {}
          if (!wasted(best)) break;
        }
      }
      if (!best) continue;
      best.id = 'V' + (variants.length + 1);
      variants.push(best);
    }
    // On simple sites different styles can collapse into the same plan. Never show the same layout twice:
    // re-run a duplicate with other block lengths / start sides until it really differs.
    const sig = v => [v.plots.length, Math.round(v.stats.pct.roads * 10), Math.round(v.stats.pct.green * 10), v.amenities.length].join('|');
    const seen = new Set(), extra = [{ lbScale: 0.7 }, { lbScale: 1.35 }, { lbScale: 0.55, phase: 0.6 }, { lbScale: 1.7, fromTop: true }, { lbScale: 0.85, fromTop: true }];
    for (const v of variants) {
      if (!seen.has(sig(v))) { seen.add(sig(v)); continue; }
      let alt = null;
      for (const ex of extra) {
        await tick();
        try {
          const L = buildForTarget(brief, v.style, { phase: 1, fromTop: false, ...ex });
          if (!L.plots.length || seen.has(sig(L))) continue;
          L.compliance = checkCompliance(L, brief, brief.profile || 'SAFE');
          if (!alt || L.compliance.failed < alt.compliance.failed || (L.compliance.failed === alt.compliance.failed && L.score.total > alt.score.total)) alt = L;
          if (L.compliance.failed === 0) break;
        } catch {}
      }
      if (alt) { Object.assign(v, alt); }
      seen.add(sig(v));
    }
  };
  if (brief.options.allLegacy) await runLegacy();
  { // Row-based options (continuous double rows, whole-block amenities): different strategies for the park, the temple and the play areas. The developer chooses between them.
    const rows = [], sigs = new Set();
    // A target plot count is a MINIMUM for the rows too: plots get shallower (never narrower: frontage stays) until the count is met, if the land and the rules allow it
    let rowBrief = brief, rowK = 1;
    if (brief.targetPlots && brief.options.allowShallower) { // off by default: plots keep their chosen size, the target is a goal not a reason to shrink them
      const N = brief.targetPlots, P = PROFILES[brief.profile || 'SAFE'] || PROFILES.SAFE, minD = P.minPlotArea / Math.max(...brief.plotTypes.map(t => t.w)), tried = [];
      for (const k of [1, 0.94, 0.88, 0.82, 0.76, 0.7]) {
        if (brief.plotTypes.some(t => t.d * k < Math.max(minD * 0.0, P.minPlotArea / t.w) - 0.01)) break; // a plot would fall under the statutory minimum area
        try { const X = buildRows(depthScaled(brief, k), 'split', { phase: 8 }); const ok = !X.compliance && true; X.compliance = checkCompliance(X, brief, brief.profile || 'SAFE'); const bad = X.compliance.checks.some(q => q.status === 'fail' && ['overlap', 'plot-min'].includes(q.id)); tried.push({ k, n: X.plots.length, bad }); if (X.plots.length >= N && !bad) break; } catch { break; }
      }
      const good = tried.filter(t => !t.bad), hit = good.find(t => t.n >= N) || good.sort((a, b) => b.n - a.n)[0] || { k: 1 };
      rowK = hit.k; rowBrief = depthScaled(brief, rowK);
    } else if (brief.targetPlots) {
      // more land than the count needs: bigger plots first (up to 1.25 x, and never past the state's largest plot); what still does not fit the count becomes garden (target.js)
      const N = brief.targetPlots, P = PROFILES[brief.profile || 'SAFE'] || PROFILES.SAFE;
      const cap = Math.min(1.25, P.maxPlotArea ? Math.sqrt(P.maxPlotArea / Math.max(...brief.plotTypes.map(t => t.w * t.d))) : 1.25);
      const count = (k) => { try { return buildRows({ ...scaled(brief, k), targetPlots: null }, 'split', { phase: 8 }).plots.length; } catch (e) { return 0; } };
      const free = count(1);
      if (free > N) for (let k = Math.min(cap, Math.sqrt(free / N) * 0.97); k > 1.02; k -= 0.06) if (count(k) >= N) { rowK = k; rowBrief = scaled(brief, k); break; }
    }
    const runJobs = opts.runJobs || runHere;
    const recipes = [...ROW_OPTION_SETS, ...ZONE_OPTION_SETS, ...(brief.northConfirmed ? [['split', { north: true }], ['centre', { north: true, lbScale: 1.3, phase: 5 }]] : [])];
    // A second row direction to try: the quick look below only proposes it. The row recipes are then built both ways, and the direction is used (for all of them) only if its fullest layouts really hold more plots.
    let frameAngle = null;
    { // the usual direction, streets running true east-west / north-south (plots then face squarely, as Vastu wants), and the long sides of the boundary
      const axis = (brief.northConfirmed ? brief.northDeg || 0 : 0) * Math.PI / 180, angles = [null, axis, axis + Math.PI / 2];
      for (const d of longSideAngles(brief.site.outer, 4)) if (!angles.some(q => q !== null && Math.abs(Math.sin(q - d)) < 0.02)) angles.push(d);
      let seen = 0;
      const tried = (await runJobs(angles.map(angle => ({ type: 'frame', brief, rowBrief, angle, style: 'frame' })), () => opts.onProgress?.({ stage: 'land', part: ++seen / angles.length }))).filter(Boolean);
      const usual = tried.find(t => t.angle === null), top = tried.slice().sort(byFrame)[0];
      if (top && top.angle !== null && (!usual || top.gate < usual.gate || top.miss < usual.miss || top.fail < usual.fail || top.mark > usual.mark * 1.02)) frameAngle = top.angle;
    }
    const turns = (sk, p) => frameAngle === null || ZONE_CONCEPTS[sk] || p.north ? [p] : [p, { ...p, frameAngle }];
    const jobs = recipes.flatMap(([sk, p], at) => turns(sk, p).map((q, k) => ({ type: 'recipe', at, turned: k > 0, brief, rowBrief, rowK, sk, p: q, style: sk, heavy: ZONE_CONCEPTS[sk] ? 1 : 0 })));
    // the street patterns are built beside the straight plans
    const tries = n < 3 ? [] : PATTERNS.flatMap((d, at) => d.tries.map(([sk, p]) => ({ type: 'recipe', at, brief, rowBrief, rowK, sk, p, style: d.key, heavy: 1 }))); let patterned = [];
    { let done = 0;
      const all = await runJobs([...jobs, ...tries], (j) => opts.onProgress?.({ done: ++done, total: jobs.length + tries.length + n, style: j.style, stage: 'streets', part: done / (jobs.length + tries.length) })), built = all.slice(0, jobs.length); patterned = all.slice(jobs.length);
      const usual = [], turned = [];
      built.forEach((L, k) => { if (L) (jobs[k].turned ? turned : usual)[jobs[k].at] = L; });
      recipes.forEach((_, at) => { turned[at] = turned[at] || usual[at]; });
      // plots in the n fullest layouts that pass the law, the design check and hold everything asked for
      const room = (set) => set.filter(L => L && !L.compliance.failedGate && !L._gi && !missingKinds(L, brief).length).map(L => L.plots.length).sort((a, b) => b - a).slice(0, n).reduce((t, x) => t + x, 0);
      const kept = frameAngle !== null && room(turned) > room(usual) ? turned : usual;
      // rows in the other direction make a visibly different plan: they stay in the pool behind the better direction, so there is enough real choice
      const other = frameAngle === null ? [] : (kept === turned ? usual : turned);
      [...kept, ...other].forEach((L, k) => {
        if (!L) return;   // a recipe that does not fit this site
        const i = k % recipes.length, [sk, p] = recipes[i], sg = [sk, Math.round((L.params.recipe?.p?.frameAngle || 0) * 100), !!p.templeAlone, p.templeAt || '', p.kids || '', p.parks || 0, !!p.turn, p.lbScale || 1, p.typePerm || 0, L.plots.length].join('|'); if (sigs.has(sg)) return; sigs.add(sg); rows.push(L);
      });
    }
    const rank = L => L.score.total + L.plots.length * 0.15 + (L.plc?.avgPct || 0) - (L.amenities.filter(a => /Plantation strip/.test(a.name)).reduce((t, a) => t + a.area, 0) + (L.greens || []).filter(g => g.kind === 'leftover').reduce((t, g) => t + g.area, 0)) / 400; // plots count, big strips cost
    for (const L of rows) L._miss = missingKinds(L, brief).length;
    rows.sort((a, b) => byNeed(a, b) || rank(b) - rank(a));
    // layouts that leave out something asked for are not offered beside ones that have everything
    if (rows.length) { const least = Math.min(...rows.map(L => L._miss)); const full = rows.filter(L => L._miss === least); rows.length = 0; rows.push(...full); }
    // old-style layouts that miss the requested plot count by more than 10 % give their place to more row strategies (at least one old-style layout is always kept)
    // Two places stay for a different CONCEPT (hub with a central park, ring road): the old generator makes fewer plots, but a developer wants to see that option too. Only usable ones: no failed legal check and at least half the target.
    // an older-style concept layout is kept only when it passes the same design gate and gives nearly as many plots as the best row layout
    // fewer than n clean row / zoned layouts: the old generator runs as well (it also covers sites the rows engine cannot fit)
    if (!variants.length && rows.filter(X => X.compliance.failedGate === 0 && designGate(X, brief).pass).length < Math.min(n, 3)) await runLegacy();
    const conceptPool = []; { const seenSt = new Set(); for (const v of variants.slice().sort((a, b) => ['hub', 'ring', 'grid'].indexOf(a.style) - ['hub', 'ring', 'grid'].indexOf(b.style) || b.plots.length - a.plots.length)) { if (seenSt.has(v.style) || v.compliance.failedGate > 0 || (v._gi > 0) || v.plots.length < 0.8 * Math.max(0, ...rows.map(q => q.plots.length))) continue; seenSt.add(v.style); conceptPool.push(v); } }
    const conceptKeep = n >= 5 ? Math.min(1, conceptPool.length) : (n >= 3 ? Math.min(1, conceptPool.length) : 0);
    { const sound = rows.filter(X => !X.compliance.failed); if (sound.length >= 3) { rows.length = 0; rows.push(...sound); } } // a layout with a failed check is never offered while there are clean ones
    // what the other kinds are measured against: the straight grid that is really offered. A grid that is only fuller because it holds too many of the small plots says nothing about them
    const reach = (list) => { const hit = brief.targetPlots ? list.filter(X => X && X.plots.length >= brief.targetPlots) : []; return hit.length ? hit : list; };     // plans with the number of plots asked for come before all others
    // a check that no plan on this land can pass (on small land the sewage plant always touches a plot) is no reason to leave a street pattern out
    const common = Math.min(...rows.filter(X => !X._gi && !X._miss).map(X => X.compliance.failed)), sharedFail = Number.isFinite(common) && common > 0 ? new Set(rows.filter(X => !X._gi && !X._miss)[0].compliance.checks.filter(c => c.status === 'fail' && rows.filter(X => !X._gi && !X._miss).every(X => X.compliance.checks.some(q => q.id === c.id && q.status === 'fail'))).map(c => c.id)) : new Set();
    const asGood = X => X.compliance.checks.every(c => c.status !== 'fail' || sharedFail.has(c.id));
    const worth = X => X.score.total + X.plots.length * 0.15 + (X.plc?.avgPct || 0) - loose(X) / 60;
    const measure = () => { const g = rows.filter(L => !L.params.zoned), ok = g.filter(L => !L._gi); return (ok.length ? ok : g.length ? g : rows).slice().sort((p, q) => worth(q) - worth(p))[0]?.plots.length || 0; };
    // the street patterns: one plan each, the best clean one
    const designs = []; let toEven = [];
    if (n >= 3 && rows.length) {
      const fullest = measure();
      const built = patterned, value = X => X.plots.length + X.score.total + 4 * (X.plc?.avgPct || 0) - loose(X) / 15;
      const best = PATTERNS.map((d, at) => built.filter((X, k) => X && tries[k].at === at && asGood(X) && !X._gi && !X._miss && X.plots.length >= (PATTERNS[at].least || 0.8) * fullest).sort((a, b) => value(b) - value(a))[0]);
      toEven = best.map((X, at) => X && { layout: X, d: PATTERNS[at] }).filter(Boolean);
    }
    // the straight plans fill what is left: with enough real patterns, three are plenty (the same grid with its garden moved is not another design)
    let maxTake = Math.min(rows.length, n - conceptKeep);
    { // a layout with a big piece of unused land (over 1,500 m2) is only shown when there are not enough clean ones
      for (const X of rows) (X.facts = X.facts || {}).designGate = designGate(X, brief);
      const clean = rows.filter(X => X.facts.designGate.pass), fewer = X => X.facts.designGate.issues.length;
      if (clean.length >= 3) { rows.length = 0; rows.push(...clean); } else rows.sort((a, b) => fewer(a) - fewer(b)); // clean layouts first; if there are not enough, the ones with the fewest defects
    }
    // one plan of each straight kind: the fullest clean one, prime plots and tidy land counting too
    const take = [], kinds = [], full = measure();   // the kind stays here: its test is a function, which cannot be sent to a worker
    for (const kind of STRAIGHT) { const X = reach(rows.filter(L => kind.is(L) && (kind.rank === 1 || L.plots.length >= 0.85 * full))).sort((p, q) => worth(q) - worth(p))[0]; if (X && take.length < maxTake) { kinds.push(kind); take.push(X); } }
    if (n > ENOUGH) for (const kind of SMALL) { if (take.length + toEven.length >= Math.min(ENOUGH, n)) break; const X = reach(rows.filter(L => L.style === kind.style && L.plots.length >= 0.85 * full && !L._gi && asGood(L))).sort((p, q) => worth(q) - worth(p))[0]; if (X && take.length < maxTake && !take.some(L => L === X || L.style === X.style)) { kinds.push(kind); take.push(X); } }
    if (!take.length && rows.length) take.push(rows[0]);
    { let done = 0; const shareJobs = take.map((layout, i) => ({ type: 'shares', brief, rowBrief, layout, templeAt: [null, 'centre', 'left', 'right', 'centre', 'left'][i % 6], style: layout.style, heavy: layout.params.zoned ? 1 : 0 }));
      const evenJobs = toEven.map(({ layout }) => ({ type: 'shares', brief, rowBrief, layout, templeAt: null, style: layout.style, heavy: 1 }));
      const finished = await runJobs([...shareJobs, ...evenJobs], (j) => opts.onProgress?.({ done: jobs.length + tries.length + ++done, total: jobs.length + tries.length + shareJobs.length + evenJobs.length, style: j.style, stage: 'plots', part: done / (shareJobs.length + evenJobs.length) })), balanced = finished.slice(0, shareJobs.length);
      toEven.forEach(({ layout, d }, k) => { const L = finished[shareJobs.length + k] || layout; applyPlc(L, brief); L.params.design = d.label; L.params.pattern = d.rank; L.name = d.label; L.short = d.note; L.logic = d.note; designs.push(L); });
      balanced.forEach((L, i) => { const kind = kinds[i]; take[i] = L; if (kind) { L.params.design = kind.label; L.params.pattern = kind.rank; L.name = kind.label; } });
    }
    if (take.length) { const keep = conceptPool.slice(0, conceptKeep); variants.length = 0; variants.push(...keep, ...designs, ...take); variants.length = Math.min(variants.length, n); for (const v of variants) if (conceptKeep && keep.includes(v)) v.concept = true; }
  }
  { // unique, self-explaining names (two variants must never both be called just "Gridiron")
    const cnt = {}; for (const v of variants) cnt[v.name] = (cnt[v.name] || 0) + 1;
    const used = {};
    for (const v of variants) if (cnt[v.name] > 1) { const k = v.params?.lbScale || 1; used[v.name] = (used[v.name] || 0) + 1; v.name += k < 1 ? ' · short blocks' : k > 1 ? ' · long blocks' : used[v.name] > 1 ? ' · alt ' + used[v.name] : ''; }
  }
  // A variant that fails a LAW / DERIVED check (a gate) ranks below every variant that does not, whatever its score; then fewer other failures; then land used; then score.
  for (const v of variants) { (v.facts = v.facts || {}).designGate = designGate(v, brief); if (!v.facts.designGate.pass) v.warnings = [...v.facts.designGate.issues.map(i => 'Design check: ' + i.text), ...(v.warnings || [])]; }
  for (const v of variants) applyPlc(v, brief); // final plots (rebuilt, balanced) carry their own premiums
  const shown = v => v.score.total + v.plots.length * 0.15 + (v.plc?.avgPct || 0) - (v.amenities.filter(a => /Plantation strip/.test(a.name)).reduce((t, a) => t + a.area, 0) + (v.greens || []).filter(g => g.kind === 'leftover').reduce((t, g) => t + g.area, 0)) / 400; // more plots count, wasted land costs
  variants.sort((a, b) => (a.compliance.failedGate > 0) - (b.compliance.failedGate > 0) || (a.compliance.failed > 0) - (b.compliance.failed > 0) || a.facts.designGate.issues.length - b.facts.designGate.issues.length || wasted(a) - wasted(b) || shown(b) - shown(a));
  { // the different street patterns come first, in their own order; the straight plans follow
    const own = variants.filter(v => v.params?.design && !v.compliance.failedGate).sort((a, b) => a.params.pattern - b.params.pattern), rest = variants.filter(v => !own.includes(v)); variants.length = 0; variants.push(...own, ...rest);
  }
  { const sound = variants.filter((v) => !v.compliance.failed); if (sound.length >= 3) { variants.length = 0; variants.push(...sound); } } // the last gate: what is shown has passed every check
  variants.forEach((v, i) => { v.id = 'V' + (i + 1); v.rank = i + 1; v.rankNote = v.compliance.failedGate ? `Fails ${v.compliance.failedGate} legal / integrity check${v.compliance.failedGate > 1 ? 's' : ''}: ranked last whatever its score` : null; v.score.evidence = v.compliance.evidence; });
  // plot register and people / services summary on every variant: checkCompliance sets them, this makes sure the final objects carry them
  for (const v of variants) { const prof = brief.profile || 'SAFE'; if (!v.register) v.register = buildRegister(v, brief, prof); if (!v.services) v.services = computeServices(v, brief, prof); }
  for (const v of variants) { try { finishVastu(v, brief); } catch (e) { /* direction counts are extra, never block a layout */ } }
  return { brief, variants };
}
