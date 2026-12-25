// Independent approval check on a finished Layout (works on the OUTPUT geometry, not on builder internals).
// status: 'pass' | 'warn' | 'fail' | 'info'. Verdict: any fail -> 'Needs changes'; else any warn -> 'Approvable with remarks'; else 'Likely approvable'.
import { polyArea, polysArea, inter, diff, interArea, offset, inPolys, bbox, dist, union, ringArea, polysBBox } from './geometry.js';
import { PROFILES, CITES, OPEN_SPACE, PLOT_RATIO, amenityFormulaMH, reqRoadWidth } from './norms.js';
import { ruleChecks, lenToWiderRoad } from './rulechecks.js';
import { annotate, notRunChecks, LEGAL_NOTE } from './ruleMeta.js';
import { buildRegister, BUILDABLE_ASSUMPTION_MIN_WIDTH } from './buildable.js';
import { computeServices, NOISY_KINDS } from './services.js';
import { sectionsOfLayout, SECTION_PARTS } from './streetSection.js';
import { plotSides, plotShape } from './plotShape.js';

const R = (v, n = 1) => +(+v).toFixed(n);
const unionAll = (l) => l.reduce((a, p) => (a.length ? union(a, p) : p), []);
const rectOf = (ring) => { const b = bbox(ring); return { x0: b[0], y0: b[1], x1: b[2], y1: b[3] }; };

export function checkCompliance(L, brief, profileName = 'SAFE') {
  const P = PROFILES[profileName] || PROFILES.SAFE, cite = CITES[PROFILES[profileName] ? profileName : 'SAFE'];
  const checks = [];
  const add = (id, group, label, status, value, rule, source, detail = '') => checks.push({ id, group, label, status, value, rule, source, detail });
  const site = [{ outer: L.site.outer, holes: L.site.holes || [] }];
  const siteArea = L.site.area, st = L.stats;
  const roadPolys = L.roads.map(r => r.polygon);
  const roadsU = unionAll(roadPolys.map(p => [p]));
  const entry = L.site.entry.xy;

  /* ---------- A. Build integrity (is the drawing itself valid?) ---------- */
  // A1 plots inside site
  let outside = 0, overlap = 0, onRoad = 0, noAccess = 0;
  const pr = L.plots.map(p => ({ p, poly: { outer: p.outer }, b: rectOf(p.outer) }));
  for (const x of pr) {
    if (interArea([x.poly], site) < 0.99 * polyArea(x.poly)) outside++;
    if (roadsU.length && interArea([x.poly], roadsU) > 0.5) onRoad++;
  }
  for (let i = 0; i < pr.length; i++) for (let j = i + 1; j < pr.length; j++) {
    const a = pr[i].b, b = pr[j].b;
    if (a.x0 < b.x1 - 0.2 && b.x0 < a.x1 - 0.2 && a.y0 < b.y1 - 0.2 && b.y0 < a.y1 - 0.2 && interArea([pr[i].poly], [pr[j].poly]) > 0.5) overlap++;
  }
  // access: probe 1.2 m outside the front edge
  for (const x of pr) {
    const fe = x.p.frontEdge; if (!fe) { noAccess++; continue; }
    const mx = (fe[0][0] + fe[1][0]) / 2, my = (fe[0][1] + fe[1][1]) / 2;
    const cx = x.p.outer.reduce((s, q) => s + q[0], 0) / x.p.outer.length, cy = x.p.outer.reduce((s, q) => s + q[1], 0) / x.p.outer.length;
    // outward normal of the front edge (pointing away from the plot's centre) - valid for edge plots with 5+ corners too
    const ex = fe[1][0] - fe[0][0], ey = fe[1][1] - fe[0][1]; let nx = -ey, ny = ex; if (nx * (mx - cx) + ny * (my - cy) < 0) { nx = -nx; ny = -ny; }
    const l = Math.hypot(nx, ny) || 1;
    if (!inPolys([mx + nx / l * 1.2, my + ny / l * 1.2], roadsU)) noAccess++;
  }
  add('inside', 'Build', 'All plots lie inside the site boundary', outside ? 'fail' : 'pass', `${outside} outside`, 'Geometry', 'Engine check');
  add('overlap', 'Build', 'No two plots overlap', overlap ? 'fail' : 'pass', `${overlap} overlaps`, 'Geometry', 'Engine check');
  add('onroad', 'Build', 'No plot sits on a road', onRoad ? 'fail' : 'pass', `${onRoad} plots`, 'Geometry', 'Engine check');
  add('access', 'Build', 'Every plot fronts a road', noAccess ? 'fail' : 'pass', `${noAccess} without frontage`, 'Each plot needs direct road access', 'UDCPR 3.3 / RJ75 r.18');
  const sum = st.plotArea + st.roadArea + st.amenityArea + st.greenArea + st.otherArea;
  add('area-sum', 'Build', 'Land-use areas add up to the site area', Math.abs(sum - siteArea) / siteArea > 0.01 ? 'fail' : 'pass', `${R(sum / siteArea * 100)}% accounted`, '±1 %', 'Land-use schedule (RJ75 r.7)');
  // measurement integrity: stated plot area / sides must equal what the polygon really measures
  let badArea = 0, badSide = 0;
  for (const p of L.plots) {
    const o = p.outer; let a = 0; for (let i = 0; i < o.length; i++) { const q = o[i], r = o[(i + 1) % o.length]; a += q[0] * r[1] - r[0] * q[1]; }
    a = Math.abs(a / 2);
    if (Math.abs(a - p.area) > Math.max(0.3, 0.005 * a)) badArea++;
    { // real sides and shape are re-derived from the drawn polygon here (an edited layout may carry stale ones); a plot that IS a rectangle must have w and d equal to its front and side lengths, whatever its flags
      const sd = plotSides(o, p.frontEdge); p.sides = sd; p.shape = plotShape(o);
      if (p.shape === 'rectangle' && sd.length === 4 && (Math.abs(p.w - sd[0]) > 0.15 || Math.abs(p.d - sd[1]) > 0.15)) badSide++;
    }
    if (o.length === 4 && !p.flags?.includes('edge') && !p.flags?.includes('curve')) { const e = [0, 1].map(i => dist(o[i], o[(i + 1) % 4])); const s = [p.w, p.d]; if (!((Math.abs(e[0] - s[0]) < 0.15 && Math.abs(e[1] - s[1]) < 0.15) || (Math.abs(e[0] - s[1]) < 0.15 && Math.abs(e[1] - s[0]) < 0.15))) badSide++; }
  }
  const sumP = L.plots.reduce((x, p) => x + p.area, 0);
  const meas = badArea || badSide || Math.abs(sumP - st.plotArea) > 1;
  add('measure', 'Build', 'Stated plot sizes equal the drawn geometry', meas ? 'fail' : 'pass', meas ? `${badArea} area / ${badSide} side mismatches` : `${L.plots.length} plots re-measured, total ${R(sumP, 1)} m\u00b2`, 'Area within 0.5 %, sides within 0.15 m, schedule total = sum of plots', 'Engine check');
  // circulation: one connected road system that starts at the gate, and every amenity can be reached from it
  // the output polygons are rounded to 1 cm, so allow a 5 cm tolerance when testing connectivity
  const roadsBuf = unionAll(roadPolys.map(p => offset([p], 0.05)));
  const comps = roadsBuf.length;
  const gates = L.site.gates?.length ? L.site.gates : [{ xy: entry, linked: true, primary: true }];
  const gateOnRoad = inPolys(entry, offset(roadsU, 6)) || interArea([{ outer: [[entry[0] - 3, entry[1] - 3], [entry[0] + 3, entry[1] - 3], [entry[0] + 3, entry[1] + 3], [entry[0] - 3, entry[1] + 3]], holes: [] }], roadsU) > 1;
  { // every plot must be a clean rectangle with square corners (no oblique wedges squeezed in beside the boundary)
    let bad = 0; const ids = [];
    for (const p of L.plots) { const r = p.outer; if (p.flags?.includes('edge') || p.flags?.includes('curve')) { if (r.length > 16) { bad++; if (ids.length < 5) ids.push(p.id); } continue; } let ok = r.length === 4; if (ok) for (let k = 0; k < 4; k++) { const a = r[k], b = r[(k + 1) % 4], c = r[(k + 2) % 4]; const d1 = [b[0] - a[0], b[1] - a[1]], d2 = [c[0] - b[0], c[1] - b[1]]; const cs = Math.abs(d1[0] * d2[0] + d1[1] * d2[1]) / ((Math.hypot(...d1) * Math.hypot(...d2)) || 1); if (cs > 0.03) { ok = false; break; } } if (!ok) { bad++; if (ids.length < 5) ids.push(p.id); } }
    add('plot-shape', 'Plots', 'Plot shapes are clean (rectangles, or trimmed to the boundary / a neighbouring leftover)', bad ? 'fail' : 'pass', bad ? `${bad} odd-shaped (${ids.join(', ')})` : `${L.plots.filter(p => !p.flags?.includes('edge')).length} rectangular + ${L.plots.filter(p => p.flags?.includes('edge')).length} edge plots shaped to the boundary`, 'Plots with square corners only; no oblique leftover plots', 'Layout practice [H]');
  }
  add('network', 'Roads', 'One connected road system from the gate', comps === 1 && gateOnRoad ? 'pass' : 'fail', `${comps} road piece${comps === 1 ? '' : 's'}${gateOnRoad ? ', gate on road' : ', gate not on road'}`, 'Every plot and amenity must be reachable from the entry', 'Planning practice');
  { const linked = gates.filter(g => g.linked).length, asked = L.params?.gatesAsked || 0, mx = L.params?.gatesMax || gates.length;
    const sides = (L.site.roadSideEdges || L.brief?.roadSideEdges || []).length;
    const msg = linked < gates.length ? `${gates.length - linked} gate(s) not joined to the road network` : asked > gates.length ? `${gates.length} gates (${asked} asked, site carries ${mx})` : `${gates.length} gate${gates.length === 1 ? '' : 's'}, all joined to the road network`;
    add('gates', 'Roads', 'Entrances joined to the internal roads', linked < gates.length ? 'fail' : asked > gates.length ? 'warn' : 'pass', msg, 'Every gate must open onto the road system; the number of gates is capped by site size', 'Planning practice [H]');
    add('outside-road', 'Roads', 'Connection to the outside public road', sides ? 'pass' : 'warn', sides ? `${sides} boundary edge(s) marked as public road` : 'No outside road marked: gates are placed by the planner, confirm them against the real approach road', 'Mark the boundary edges that face the public road (Edit site) so gates are placed there', 'Site access [H]');
  }
  // every road keeps its width: measure the road area that is narrower than its carriageway
  let narrowArea = 0, narrowWorst = '';
  for (const r of L.roads) {
    const w = (L.style === 'greenspine' && r.kind === 'main') ? Math.min(r.width, 9) : r.width, rad = Math.max(0.8, w / 2 - 0.6), P1 = [r.polygon], opened = offset(offset(P1, -rad), rad);
    let nar = unionAll([P1.length ? P1 : []]).length ? polysArea(P1) - polysArea(inter(P1, opened)) : 0;
    // a short piece of road (the few metres between a circle and the street beside it, a gap between two gardens of a boulevard) is as wide as the open road it belongs to: it counts as thin only where the joined roads are thin there too
    if (nar > 60 && nar / polysArea(P1) > 0.04) nar = polysArea(diff(P1, [...opened, ...offset(offset(roadsU, -rad), rad)]));
    const thin = nar - 0.06 * polysArea(P1) * 0; // rounded end corners are tolerated by the area threshold below
    if (nar > 60 && nar / polysArea(P1) > 0.04) { narrowArea += nar; narrowWorst = narrowWorst || r.kind; }
  }
  add('road-taper', 'Roads', 'Roads keep their full width (no tapering wedges)', narrowArea > 0 ? 'fail' : 'pass', narrowArea > 0 ? `${R(narrowArea, 0)} m\u00b2 of ${narrowWorst} road is narrower than its width` : 'all roads full width', 'A carriageway must not pinch out; vehicles must be able to pass its whole length', 'CGDCR 6.47 / UDCPR 3.3 (width is a minimum along the whole road)');
  const noAm = L.amenities.filter(a => { const g = a.partOf ? L.amenities.find(b => b.id === a.partOf) : a; return interArea(offset([g?.whole?.polygon || a.polygon], 0.8), roadsU) < 0.5; }).map(a => a.name);
  add('amen-access', 'Roads', 'Every amenity touches a road', noAm.length ? 'fail' : 'pass', noAm.length ? noAm.join(', ') + ' cut off' : `all ${L.amenities.length} reachable`, 'People must be able to enter and leave each amenity', 'Planning practice');
  if (L.facts && L.facts.templeJunctionDist != null) { const d = L.facts.templeJunctionDist; add('temple-junction', 'Amenities', 'Temple stays away from main-road junctions', d >= 60 ? 'pass' : 'warn', `${d} m from the nearest main-road junction (60 m asked)`, 'MP Bhumi Vikas Rules 2012, Rule 49(1) Table 6 note: a religious building is not on a road intersection and 60 m from junctions', 'MP BVR R.49(1) Table 6 [V]'); }
  const amOverRoad = L.amenities.filter(a => interArea([a.polygon], roadsU) > 1).length;
  add('amen-road', 'Build', 'No amenity overlaps a road', amOverRoad ? 'fail' : 'pass', `${amOverRoad} overlaps`, 'Geometry', 'Engine check');
  { // one piece of land, one owner: no plot may overlap an amenity or a garden / green piece (a plot that stands inside a green must not be covered by it)
    const others = [...L.amenities.map(a => ({ id: a.id, poly: a.polygon })), ...L.greens.filter(g => g.kind !== 'leftover').map(g => ({ id: g.id, poly: g.polygon }))].map(o => ({ ...o, b: bbox(o.poly.outer) }));
    const hit = [];
    for (const x of pr) for (const o of others) { const a = x.b, b = o.b; if (!(a.x0 < b[2] && b[0] < a.x1 && a.y0 < b[3] && b[1] < a.y1)) continue; const v = interArea([x.poly], [o.poly]); if (v > 0.5) hit.push(`${x.p.id} x ${o.id} ${R(v, 1)} m\u00b2`); }
    add('plot-open', 'Build', 'No plot overlaps an amenity or a garden', hit.length ? 'fail' : 'pass', hit.length ? `${hit.length} overlaps (${hit.slice(0, 3).join('; ')})` : '0 overlaps', 'Geometry: one piece of land has one owner', 'Engine check');
  }

  { // open space is counted ONCE. Gardens, play areas and green pieces must not overlap each other: the sum of their areas must equal the area of their union.
    const pcs = [...L.amenities.filter(a => ['park', 'kids', 'sports'].includes(a.kind)).map(a => a.polygon), ...L.greens.filter(g => g.kind !== 'leftover' && g.kind !== 'buffer').map(g => g.polygon)];
    const sum = pcs.reduce((s, p) => s + polyArea(p), 0), uni = polysArea(unionAll(pcs.map(p => [p]))), dbl = Math.max(0, sum - uni);
    add('open-topology', 'Build', 'Open space is counted once (no overlapping gardens)', dbl > 2 ? 'fail' : 'pass', dbl > 2 ? `${R(dbl, 1)} m\u00b2 counted twice` : `${R(dbl, 1)} m\u00b2 counted twice (rounding)`, 'Geometry: sum of garden areas = area of their union', 'Engine check');
  }
  { // the section of every road width must add up (carriageway + footways + strips); a shortfall is reported, the footway is never shrunk to hide it
    const secs = sectionsOfLayout(L), bad = secs.filter(s => !s.ok);
    add('street-section', 'Roads', 'Street sections add up inside the road width', secs.length === 0 ? 'info' : bad.length ? 'warn' : 'pass', secs.map(s => `${s.width} m: ${s.ok ? 'closes' : 'short by ' + (-s.balance).toFixed(1) + ' m'}`).join('; '), `carriageway ${SECTION_PARTS.CARRIAGEWAY.value} + 2 x footway ${SECTION_PARTS.FOOTWAY_CLEAR.value} + 2 x strip ${SECTION_PARTS.STRIP.value} m (ASSUMPTION values, not MP law)`, '/ T06 (reference)', 'Widths that do not close need a revised section (narrower carriageway, a one-sided footway, or a wider ROW). The 7.5 m MP minimum approach road is legal but cannot hold a full section.');
  }

  /* ---------- B. Land budget ---------- */
  const open = st.pct.open;
  add('open', 'Land budget', `Open space ≥ ${Math.max(P.openPct, L.brief?.greenMinPct || 0)}% of the layout`, open >= P.openPct ? 'pass' : 'fail', `${open}%`, `≥ ${P.openPct} % (usable, road-accessible green + park/play)`, cite.open);
  if (P.maxPlotArea) { const big = L.plots.filter((p) => p.area > P.maxPlotArea + 0.5).length; add('plot-max', 'Plots', `Plot area ≤ ${P.maxPlotArea} m²`, big ? 'warn' : 'pass', big ? `${big} plot${big > 1 ? 's' : ''} larger` : 'all within', `≤ ${P.maxPlotArea} m² (split the larger ones)`, CITES[profileName].plot); }
  add('saleable', 'Land budget', 'Saleable plot share', st.efficiency > P.saleableMax ? 'fail' : st.efficiency < 45 ? 'warn' : 'pass', `${st.efficiency}%`, P.saleableMax < 100 ? `≤ ${P.saleableMax} % (typical 55–65 %)` : 'Typical yield 55–65 %', 'RJ75 r.11 / market norm');
  add('roads', 'Land budget', 'Road share of the site', st.pct.roads > 35 ? 'warn' : 'pass', `${st.pct.roads}%`, 'Typical 20–30 %', 'Practice [S]');
  if (P.amenityFormula) {
    const need = amenityFormulaMH(siteArea);
    const am = L.amenities.filter(a => a.kind !== 'park').reduce((s, a) => s + a.area, 0);
    add('amenity-space', 'Land budget', 'Amenity space (civic / clubhouse etc.)', am >= need ? 'pass' : profileName === 'MH' ? 'fail' : 'warn', `${R(am, 0)} m²`, `≥ ${R(need, 0)} m² (5 % of area above 4000 m², +10 % above 10 000 m²)`, 'UDCPR 3.5 (reading of the clause — confirm)');
  }

  /* ---------- C. Open space geometry ---------- */
  const parks = L.amenities.filter(a => a.kind === 'park');
  const parkArea = parks.reduce((s, a) => s + a.area, 0);
  if (parks.length) {
    const big = parks.slice().sort((a, b) => b.area - a.area)[0], bb = bbox(big.polygon.outer), w = Math.min(bb[2] - bb[0], bb[3] - bb[1]), lng = Math.max(bb[2] - bb[0], bb[3] - bb[1]);
    // true min dimension: width of the polygon = inscribed approx via negative offset
    let inner = 0; for (let t = 2; t <= 40; t += 1) { if (!offset([big.polygon], -t / 2).length) break; inner = t; }
    add('park-dim', 'Open space', 'Main park minimum dimension', inner >= OPEN_SPACE.minDim ? 'pass' : 'fail', `${inner} m`, `≥ ${OPEN_SPACE.minDim} m`, 'UDCPR 3.4 / TNCDBR 47');
    add('park-area', 'Open space', 'Main park area', big.area >= OPEN_SPACE.minArea ? 'pass' : 'fail', `${R(big.area, 0)} m²`, `≥ ${OPEN_SPACE.minArea} m²`, 'TNCDBR 47');
    const asp = lng / Math.max(w, 0.1), narrow = w < OPEN_SPACE.narrowWidth;
    add('park-aspect', 'Open space', 'Park shape (length ≤ 2.5 × width when narrow)', narrow && asp > OPEN_SPACE.maxAspectIfNarrow ? 'warn' : 'pass', `${R(asp, 1)} : 1`, '≤ 2.5 : 1 if width < 20 m', 'UDCPR 3.4');
    add('park-one', 'Open space', 'Park is one contiguous piece (site < 0.8 ha)', siteArea < 8000 && parks.length > 1 ? 'warn' : 'pass', `${parks.length} piece${parks.length > 1 ? 's' : ''}`, 'One piece unless > 0.8 ha', 'UDCPR 3.4');
    const reach = parks.some(a => interArea(offset([a.polygon], 0.8), roadsU) > 0.5);
    add('park-access', 'Open space', 'Park has independent road access', reach ? 'pass' : 'fail', reach ? 'borders a road' : 'no road access', 'Independent access', 'UDCPR 3.4');
  } else add('park-missing', 'Open space', 'Park / recreational open space provided', 'fail', 'none', 'Required', 'UDCPR 3.4');
  const dead = L.greens.filter(g => g.kind === 'leftover' && g.accessible === false && g.area >= 40);
  add('green-dead', 'Open space', 'No unreachable leftover land', dead.length ? 'warn' : 'pass', dead.length ? `${dead.length} patch (${R(dead.reduce((s, g) => s + g.area, 0), 0)} m²)` : 'none', 'Leftover land should be usable or merged', 'Design practice');

  // every home should have open space within a short walk (kids' play / garden: ~240 m walk in practice)
  if (parks.length) {
    const WALK = 250, pc = parks.map(p => { const bb = bbox(p.polygon.outer); return [(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2]; });
    const dd = L.plots.map(p => { const c = [p.outer.reduce((t, q) => t + q[0], 0) / p.outer.length, p.outer.reduce((t, q) => t + q[1], 0) / p.outer.length]; return Math.min(...pc.map(g => dist(c, g))) * 1.2; });
    const within = dd.filter(d => d <= WALK).length, pct = Math.round(within / Math.max(1, dd.length) * 100), worst = Math.round(Math.max(...dd));
    add('garden-walk', 'Open space', `Homes within ${WALK} m walk of a garden`, pct >= 95 ? 'pass' : pct >= 75 ? 'warn' : 'fail', `${pct}% (farthest ${worst} m)`, 'Walking distance ≈ straight line × 1.2; target ≥ 95 % of plots', 'URDPFI tot-lot / park catchment [H]');
  }

  { // amenity placement: everyone should be able to reach the shared facilities; the STP must keep away from homes' shared spaces
    const cen = (a) => { const bb = bbox(a.polygon.outer); return [(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2]; };
    const pc = L.plots.map(p => [p.outer.reduce((t, q) => t + q[0], 0) / p.outer.length, p.outer.reduce((t, q) => t + q[1], 0) / p.outer.length]);
    const club = L.amenities.filter(a => a.kind === 'clubhouse');
    if (club.length && pc.length) { const dd = pc.map(c => Math.min(...club.map(a => dist(c, cen(a)))) * 1.2), within = dd.filter(d => d <= 450).length, pct = Math.round(within / dd.length * 100);
      add('club-reach', 'Amenities', 'Homes within a 450 m walk of the clubhouse', pct >= 90 ? 'pass' : pct >= 70 ? 'warn' : 'fail', `${pct}% (farthest ${Math.round(Math.max(...dd))} m)`, 'The clubhouse should be central/near the gate so no side of the colony is left out', 'Planning practice [H]'); }
    const stp = L.amenities.filter(a => a.kind === 'utility' || a.kind === 'substation'), shared = L.amenities.filter(a => ['clubhouse', 'temple', 'park', 'kids', 'sports', 'community'].includes(a.kind));
    if (stp.length && shared.length) { const d = Math.min(...stp.flatMap(a => shared.map(b => dist(cen(a), cen(b))))); add('stp-away', 'Amenities', 'STP / utility kept away from shared spaces', d >= 60 ? 'pass' : 'warn', `nearest shared amenity ${Math.round(d)} m`, 'STP, transformer or tank: 60 m or more from gardens, club and temple', 'Planning practice [H]'); }
  }

  /* ---------- D. Roads ---------- */
  const farthest = (poly) => Math.max(...poly.outer.map(q => dist(q, entry)));
  let roadFail = [], worst = null;
  for (const r of L.roads) {
    const bb = bbox(r.polygon.outer); let len = Math.min(r.length > 0 ? r.length : 1e9, Math.max(bb[2] - bb[0], bb[3] - bb[1])); if (P.lenFromWider && r.kind !== 'main') len = Math.min(len, lenToWiderRoad(L, r)); const need = reqRoadWidth(P.roadByLen, len);
    if (r.width + 0.05 < need) roadFail.push(`${r.kind} ${r.width} m < ${need} m for ~${R(len, 0)} m`);
    if (!worst || len > worst.len) worst = { len, need, r };
  }
  add('road-width', 'Roads', 'Road width suits the length it serves', roadFail.length ? 'fail' : 'pass', roadFail.length ? roadFail[0] : `longest ${worst?.r.kind} ~${R(worst?.len || 0, 0)} m, ROW ${worst?.r.width} m ≥ ${worst?.need} m`, 'Width by length of the longest straight run of that road class', cite.road);
  const mainW = L.roads.filter(r => r.kind === 'main').reduce((m, r) => Math.max(m, r.width), 0);
  add('entry-width', 'Roads', 'Entry / collector road ≥ 12 m', mainW >= 12 ? 'pass' : 'fail', `${mainW} m`, '≥ 12 m (18 m approach where the public road allows)', 'TG approach road, RJ75 collector');
  const de = (L.deadEnds || []).slice().sort((a, b) => b.len - a.len);
  const worstDE = de[0]?.len || 0;
  add('deadend', 'Roads', `Dead-end roads ≤ ${P.deadEndMax} m`, worstDE > P.deadEndHard ? 'fail' : worstDE > P.deadEndMax ? 'fail' : worstDE > 60 ? 'warn' : 'pass', de.length ? `${de.length} dead end${de.length > 1 ? 's' : ''}, longest ${worstDE} m` : 'none', `≤ ${P.deadEndMax} m, turning space ≥ 9×9 m (81 m²) at the end`, 'UDCPR 3.3.10 / TNCDBR 47(4) / RJ75 r.24');
  if (de.length && profileName !== 'MP') add('turning', 'Roads', 'Turning space at dead ends', 'warn', `${de.length} end${de.length > 1 ? 's' : ''} to detail`, '≥ 81 m², no side < 9 m (or 13.5 m circle)', 'UDCPR 3.3.10 / CGDCR — to be detailed at drawing stage');

  /* ---------- E. Plots ---------- */
  const ratios = L.plots.filter(p => !p.flags?.includes('edge')).map(p => Math.max(p.w, p.d) / Math.min(p.w, p.d)); // grown / wedge plots are exempt
  const badHard = ratios.filter(r => r < PLOT_RATIO.hardMin || r > PLOT_RATIO.tolerated[1]).length;
  const badSoft = ratios.filter(r => r < PLOT_RATIO.preferred[0] - 1e-6 || r > PLOT_RATIO.preferred[1] + 1e-6).length;
  add('ratio', 'Plots', 'Plot width : depth within 1 : 1.5 – 1 : 2.5', badHard ? 'fail' : badSoft > L.plots.length * 0.15 ? (profileName === 'MP' ? 'info' : 'warn') : 'pass', `${L.plots.length - badSoft}/${L.plots.length} in range`, '1 : 1.5 to 1 : 2.5 "as far as possible"', 'UDCPR 3.7 note');
  const small = L.plots.filter(p => p.area + 0.01 < P.minPlotArea || Math.min(p.w, p.d) + 0.01 < P.minFrontage).length;
  add('plot-min', 'Plots', `Minimum plot ${P.minPlotArea} m², frontage ${P.minFrontage} m`, small ? 'fail' : 'pass', small ? `${small} plots below` : `smallest ${st.minPlot} m²`, `≥ ${P.minPlotArea} m² and ≥ ${P.minFrontage} m wide`, cite.plot);
  const t = brief.targetPlots;
  if (t) add('target', 'Plots', `Plot count matches request (${t})`, st.plotCount === t ? 'pass' : 'warn', `${st.plotCount} plots`, `${t} requested`, 'Client brief');
  const scale = L.params?.plotScale;
  if (scale && Math.abs(scale - 1) > 0.01) add('scale', 'Plots', 'Plots at requested size', 'warn', `${Math.round(scale * 100)}% of requested`, 'Sizes were scaled to reach the plot count', 'Client brief');
  const dev = (st.byType || []).filter(x => st.plotCount && Math.abs(x.achieved / st.plotCount * 100 - x.sharePct) > 15);
  add('mix', 'Plots', 'Plot-type mix close to the brief', dev.length ? 'warn' : 'pass', dev.length ? dev.map(x => `${x.typeId} ${R(x.achieved / st.plotCount * 100, 0)}% vs ${R(x.sharePct, 0)}%`).join(', ') : 'within ±15 pts', 'Client brief', 'Brief');

  /* ---------- F. Utilities ---------- */
  const util = L.amenities.filter(a => a.kind === 'utility' || a.kind === 'substation');
  if (util.length) {
    const touchP = util.some(u => pr.some(x => interArea(offset([u.polygon], 0.8), [x.poly]) > 0.1));
    const touchR = util.some(u => interArea(offset([u.polygon], 0.8), roadsU) > 0.5);
    add('utility', 'Utilities', 'Utilities touch a road and do not abut plots', P.utilityRule ? (touchP || !touchR ? 'fail' : 'pass') : (touchP || !touchR ? 'warn' : 'pass'), `${touchR ? 'on road' : 'no road'}, ${touchP ? 'abuts plots' : 'clear of plots'}`, 'Utility must abut an internal road, not plots', 'TG G.O.105');
  }

  /* ---------- G. Buildable plots (src/engine/buildable.js) ---------- */
  const reg = buildRegister(L, brief, profileName), rs = reg.summary, mpP = profileName === 'MP';
  Object.defineProperty(L, 'register', { value: reg, writable: true, configurable: true, enumerable: true }); // v.register: plot register of the layout as it stands now
  { const bad = reg.rows.filter(r => r.belowChosen && !r.exempt), exempt = reg.rows.filter(r => r.belowChosen && r.exempt);
    add('plot-chosen', 'Plots', 'No plot is smaller than its chosen type size (except edge / irregular plots)', bad.length ? 'fail' : 'pass', bad.length ? `${bad.length} below (${bad.slice(0, 3).map(r => r.id + ' ' + r.actual.area + ' < ' + r.chosen.area + ' m\u00b2').join('; ')})` : `0 unflagged; ${exempt.length} edge / irregular plot${exempt.length === 1 ? '' : 's'} below the chosen size`, 'Actual area at least the area of the chosen type (0.5 % / 0.3 m\u00b2 tolerance); edge and irregular plots shaped to the boundary are flagged, not hidden', 'Brief (chosen plot sizes)'); }
  { const bad = reg.rows.filter(r => !(r.buildableArea > 0));
    add('buildable-positive', 'Plots', 'Every plot has a buildable area after its setbacks', bad.length ? 'fail' : 'pass', bad.length ? `${bad.length} plot${bad.length > 1 ? 's' : ''} with no buildable area (${bad.slice(0, 4).map(r => r.id + ' ' + r.actual.area + ' m\u00b2').join(', ')})` : `smallest ${rs.buildableMin} m\u00b2, median ${rs.buildableMedian} m\u00b2`, 'Plot minus front, side and rear setbacks must leave an area above zero (reject the parcel)', 'Geometry (setbacks: ' + (mpP ? 'MP BVR Rule 56' : 'MP BVR Rule 56 used as reference') + ')'); }
  add('buildable-thin', 'Plots', `Buildable width of at least ${BUILDABLE_ASSUMPTION_MIN_WIDTH} m`, rs.thin ? 'info' : 'pass', rs.thin ? `${rs.thin} plot${rs.thin > 1 ? 's' : ''} have a buildable envelope narrower than ${BUILDABLE_ASSUMPTION_MIN_WIDTH} m on average` : 'none', `The ${BUILDABLE_ASSUMPTION_MIN_WIDTH} m is an assumed smallest usable house width; no rule gives one`, 'Engine assumption');
  add('reg-setbacks', 'Plots', 'Setbacks applied to the plot register', 'info', `row ${rs.byBuildingType.row} / semi-detached ${rs.byBuildingType.semi} / detached ${rs.byBuildingType.detached}; ${rs.corner} corner plots take the road-side margin on both streets (assumption); ${rs.roadWidthUnknown ? rs.roadWidthUnknown + ' plot(s) with no road found in front: a 9 m street is assumed' : 'all front streets found'}`, 'Front 3.0-6.0 m by street width, rear 0-3.0 m by plot area, side by building type (full values: building height is unknown)', 'MP BVR Rule 56(1)-(3), Rule 53(1)(i), Rule 46 (docs/rules.md M1-M4)');
  add('reg-far', 'Plots', 'Floor area ratio limit for residential plots', 'info', `FAR ${rs.farLimit}; ground coverage UNKNOWN (no limit in the rules read)`, 'Base FAR 1.25 unless the development plan says otherwise; premium FAR up to +25 % may be allowed', 'MP BVR Rule 61 Table 8 and Note (7) (docs/rules.md M6)');

  /* ---------- H. People and services (src/engine/services.js) ---------- */
  const svc = computeServices(L, brief, profileName), sd = svc.summary;
  Object.defineProperty(L, 'services', { value: svc, writable: true, configurable: true, enumerable: true }); // v.services
  add('svc-people', 'Services', 'Dwellings and population', 'info', `${sd.dwellings} dwellings x ${sd.personsPerDwelling} persons = ${sd.population} people (${sd.density} per ha)`, `One dwelling per plot unless the brief says otherwise (ASSUMPTION); ${sd.personsPerDwelling} persons per dwelling (ASSUMPTION, KB example 4.5). More dwellings per plot raise every load below.`, 'brief.personsPerDwelling / dwellingsPerPlot; KB section 7');
  add('svc-water', 'Services', 'Domestic water demand (scenario)', 'info', `${sd.waterKld} KLD at ${svc.inputs.waterLpcd.value} L per person per day`, 'Domestic only; fire, irrigation, club, shops and losses are separate. 135 L/person/day is a scenario default, not a legal figure. Water source and availability are UNKNOWN (see the not-assessed list).', 'KB section 7 (ASSUMPTION); MoHUA/CPHEEO-type reference, not MP law');
  add('svc-sewage', 'Services', 'Sewage generated', 'info', `${sd.sewageKld} KLD (80 % of water)`, 'Sewage = water x 0.8; peak flow and infiltration are a separate hydraulic design', 'CPHEEO sewerage manual para 3.2.4 (as quoted in docs/rules.md)');
  add('svc-stp', 'Services', 'STP land needed against land provided', sd.stpEnough ? 'info' : 'warn', `needs about ${sd.stpNeededM2} m\u00b2, layout provides ${sd.stpProvidedM2} m\u00b2${sd.stpEnough ? '' : ' (short by ' + svc.stp.shortfallM2 + ' m\u00b2)'}`, 'Land = max(150 m\u00b2, 1.5 m\u00b2 per KLD of sewage): a vendor rule of thumb, not a standard; the real size comes from the STP vendor\'s drawing', 'docs/rules.md (ASSUMPTION)');
  { const ss = svc.substation.items, ok = ss.length && ss.every(x => x.meets12x12);
    add('svc-substation', 'Services', 'Electric sub-station site of 12 m x 12 m', ss.length ? (ok ? 'info' : 'warn') : 'warn', ss.length ? ss.map(x => x.id + ' ' + x.area + ' m\u00b2, shorter side ' + x.side + ' m').join('; ') + '; number of sites needed is UNKNOWN (DISCOM load study)' : 'no sub-station site in the layout', 'Table 6: electric sub-station 12 m x 12 m (the land areas of the table are indicative); how many are needed is not in the rules', 'MP BVR Rule 49(1) Table 6 (docs/rules.md)'); }
  add('svc-waste', 'Services', 'Solid waste', 'info', svc.waste.quantity.value === null ? `UNKNOWN quantity (no per-person figure in the rules); ${svc.waste.spaceDuty.value ? 'separate waste space is required above 200 dwellings or 5,000 m\u00b2: ' + (L.amenities.some(a => a.kind === 'utility') ? 'a utility / STP site is in the layout, a dedicated waste site is not' : 'none in the layout') : 'below the SWM space threshold'}` : `${svc.waste.quantity.value} kg per day (brief input)`, 'Supply wasteKgPerCapitaDay on the brief for an estimate; SWM Rules 2016 space duty is shown as reference', 'SWM Rules 2016 via src/engine/rules.js; no per-capita figure verified');
  add('svc-power', 'Services', 'Power demand', 'info', svc.power.demand.value === null ? 'UNKNOWN (no kVA-per-dwelling figure in the rules); grid capacity UNKNOWN' : `${svc.power.demand.value} kVA (brief input, no diversity factor); grid capacity UNKNOWN`, 'Supply powerKvaPerDwelling on the brief for an estimate; the DISCOM load study decides the real figure', 'docs/rules.md');
  { const t = svc.table6.filter(x => x.id !== 'convenience-shop');
    add('svc-table6', 'Services', 'Table 6 community facilities for this population', 'info', t.map(x => `${x.label}: ${x.needed} needed / ${x.provided} in layout`).join('; '), 'Facilities by population (1 per 4,000 primary school, 16,000 high school and health centre, 10,000 post office, 15,000 hall and temple); land areas are indicative; whether a fractional need triggers a site is the Authority\'s call. Schools, health centre and post office are outside this tool\'s layouts.', 'MP BVR Rule 49(1) Table 6 (docs/rules.md)', 'The convenience-shop row ("1 per 100 population") is left out: as extracted it would need about ' + svc.table6.find(x => x.id === 'convenience-shop').needed + ' sites'); }

  /* ---------- I. Siting that reads the layout only ---------- */
  const si = svc.siting;
  add('site-shop-gate', 'Amenities', `Shops within ${si.shop.limit} m of the entrance gate by road`, si.shop.status, si.shop.value, `Nearest commercial site \u2264 ${si.shop.limit} m along the road from the primary gate (shops on the entrance road)`, 'docs/rules.md (design target, no statute)');
  add('site-noisy', 'Amenities', `Noisy uses \u2265 ${si.noisy.limit} m from plots`, si.noisy.status, si.noisy.value, `Sports, community hall and clubhouse (${NOISY_KINDS.join(', ')}) at least ${si.noisy.limit} m from every plot, edge to edge. Both the list and the distance are assumptions.`, '"noisy sports/events away from sensitive frontages" (no distance given); 30 m is the planner\'s assumption', si.noisy.items.map(n => `${n.name || n.id}: ${n.plotsWithin} plots within ${si.noisy.limit} m, nearest ${n.nearestGapM} m`).join('; '));
  add('site-stp', 'Amenities', `STP \u2265 ${si.stp.limit} m from plots and other amenities`, si.stp.status, si.stp.value, `Edge-to-edge gap of at least ${si.stp.limit} m from every plot and every amenity except the sub-station (assumption; no MP rule for STP distance)`, 'Planning practice (ASSUMPTION); MP rules hold no STP siting norm');
  add('site-queue', 'Roads', `Clear run inside the gate for ${si.queue.vehicles} queued vehicles`, si.queue.status, si.queue.value, `Straight road from the primary gate to the first side road of at least ${si.queue.neededM} m (${si.queue.vehicles} vehicles x ${si.queue.vehicleM} m). The stacking length is an ASSUMPTION; traffic at the gate is UNKNOWN.`, 'docs/rules.md (design pattern, no standard found)');

  checks.push(...ruleChecks(L, brief, profileName), ...notRunChecks());
  checks.forEach(c => annotate(c, profileName));
  const failed = checks.filter(c => c.status === 'fail').length, warned = checks.filter(c => c.status === 'warn').length;
  const failedGate = checks.filter(c => c.status === 'fail' && c.gate).length, unknown = checks.filter(c => c.status === 'unknown').length, assessed = checks.length - unknown;
  const verdict = failed ? 'Needs changes' : warned ? 'Approvable with remarks' : 'Likely approvable';
  return {
    profile: profileName, profileName: P.name, source: P.src, verdict, level: failed ? 'fail' : warned ? 'warn' : 'pass',
    passed: checks.filter(c => c.status === 'pass').length, warned, failed, failedGate, unknown, total: checks.length, checks,
    evidence: { assessed, unknown, pct: Math.round(100 * assessed / checks.length) }, // share of the checks this tool could actually run
    legalNote: LEGAL_NOTE,
    note: 'Pre-check against published norms for the chosen profile; final approval is by the local authority (RERA / DTCP / ULB). Road length is taken from the longest straight run of each road class. ' + unknown + ' items are not assessed by this tool (listed as UNKNOWN): a good verdict here is not an approval.',
  };
}
