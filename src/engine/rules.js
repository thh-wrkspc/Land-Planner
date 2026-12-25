// RuleSet: every norm number the planner uses for the two scopes the team works in, with its source and how sure we are.
//   MP     = Madhya Pradesh Bhumi Vikas Rules 2012 (to 6-3-2025) + Nagarpalika (Colony Development) Rules 2021  -> PRIMARY
//   INDIA  = India-wide reference codes (NBC 2016 Part 3 and 9, IRC:86, IRC:103, SWM Rules 2016, Harmonised Accessibility Guidelines 2021)
// conf: 'V' read in the rule text itself | 'S' secondary source | 'H' planner heuristic (never a hard fail)
// scope: 'colony' = applies to the layout drawing | 'plot' = building / plot level (reported, not drawn) | 'process' = paperwork
// See docs/rules.md for the sources and the open questions.

export const MP_RULES = {
  // ---- roads ----
  'road.width.table': { value: [[150, 7.5], [250, 9], [400, 12], [1000, 18], [Infinity, 24]], unit: 'm by length', src: 'BVR Rule 38(4)(a) Table 3', conf: 'V', scope: 'colony' },
  'road.length.from': { value: 'next wider road', unit: '', src: 'BVR Rule 38(6): a subsidiary access way is measured from where it starts to the next wider road it meets', conf: 'V', scope: 'colony' },
  'road.minApproach': { value: 7.5, unit: 'm', src: 'BVR Rule 38(4)(a): plots must be reached by a public street of at least 7.5 m', conf: 'V', scope: 'colony' },
  'road.oneSidedReduction': { value: 0.5, unit: 'm', src: 'BVR Rule 38(4)(a) Table 3 note 2', conf: 'V', scope: 'colony' },
  'road.culdesac.turn': { value: { area: 121, minDim: 11 }, unit: 'm2 / m', src: 'BVR Rule 43: cul-de-sac only on straight roads, turning space >= 121 m2 and no side < 11 m; no maximum length stated', conf: 'V', scope: 'colony' },
  'road.culdesac.maxLen': { value: 150, unit: 'm', src: 'Engine practice: MP states NO limit, so a long stub is a warning only', conf: 'H', scope: 'colony' },
  'road.alley.min': { value: 3, unit: 'm', src: 'BVR Rule 44', conf: 'V', scope: 'colony' },
  'road.junction.angle': { value: { avoidBelowDeg: 30 }, unit: 'deg', src: 'BVR Rule 45(1): as far as possible right angles; avoid roads meeting below 30 deg', conf: 'V', scope: 'colony' },
  'road.junction.radius': { value: null, unit: '', src: 'BVR Rule 45(2): splay "to the satisfaction of the Authority", no number', conf: 'V', scope: 'colony' },
  'road.buildingLine': { value: 3, unit: 'm', src: 'BVR Rule 46: building line >= 3 m from the means of access', conf: 'V', scope: 'plot' },
  // ---- open space ----
  'open.pct': { value: 10, unit: '% of layout', src: 'BVR Rule 47(1)(b), 47(2)', conf: 'V', scope: 'colony' },
  'open.aspect': { value: 2.5, unit: 'length / average width', src: 'BVR Rule 47(3)', conf: 'V', scope: 'colony' },
  'open.access': { value: { independent: true, buildingLine: 3 }, unit: 'm', src: 'BVR Rule 47(5)', conf: 'V', scope: 'colony' },
  'open.noServices': { value: true, unit: '', src: 'CDR 2021 Rule 2(h)(xi): developed open space carries no service infrastructure', conf: 'V', scope: 'colony' },
  // ---- plots ----
  'plot.row': { value: { area: [50, 225], frontage: [4.5, 12] }, unit: 'm2 / m', src: 'BVR Rule 53(1)(i) row type', conf: 'V', scope: 'colony' },
  'plot.semi': { value: { area: [125, 225], frontage: [8, 12] }, unit: 'm2 / m', src: 'BVR Rule 53(1)(i) semi-detached', conf: 'V', scope: 'colony' },
  'plot.detached': { value: { area: [225, Infinity], frontage: [12, Infinity] }, unit: 'm2 / m', src: 'BVR Rule 53(1)(i) detached', conf: 'V', scope: 'colony' },
  'plot.ews': { value: { share: 15, ews: [30, 40], lig: [41, 96] }, unit: '% of plots, m2', src: 'CDR 2021 Rule 10(1), 10(3): reserve 15 % developed plots (or units, or pay the shelter fee)', conf: 'V', scope: 'process' },
  // ---- plot / building level and process (reported only) ----
  'plot.trees': { value: { plotMinArea: 100, treesPer: 100 }, unit: 'trees per m2', src: 'BVR Rule 67', conf: 'V', scope: 'plot' },
  'plot.rwh': { value: { plotMinArea: 140, layoutMinHa: 2 }, unit: 'm2 / ha', src: 'BVR Rule 81(4) plots > 140 m2; Rule 16(5)(h) layouts >= 2 ha show rainwater harvesting', conf: 'V', scope: 'plot' },
  'plot.frontMargin': { value: [[9, 3.0], [12, 3.6], [18, 4.5], [Infinity, 6.0]], unit: 'm by street width', src: 'BVR Rule 56(1)(a)', conf: 'V', scope: 'plot' },
  'plot.rearMargin': { value: [[40, 0], [150, 1.5], [225, 2.5], [Infinity, 3.0]], unit: 'm by plot area', src: 'BVR Rule 56(2)(a)', conf: 'V', scope: 'plot' },
  'water.bodyBuffer': { value: { waterBody: 9, river: 15 }, unit: 'm', src: 'BVR Rule 50(b)', conf: 'V', scope: 'colony' },
  'process.phases': { value: { overHa: 2, phases: 3 }, unit: '', src: 'CDR 2021 Rule 8(3): colonies over 2 ha are permitted in three phases', conf: 'V', scope: 'process' },
};

export const INDIA_RULES = {
  // NBC 2016 Part 3 (a model code: reference for MP, not statute). Open space number differs from the state rule.
  'nbc.road.table': { value: [[75, 6], [150, 7.5], [250, 9], [400, 12], [1000, 18], [Infinity, 24]], unit: 'm by length', src: 'NBC 2016 Part 3 Table 1', conf: 'V', scope: 'colony' },
  'nbc.open.pct': { value: 15, unit: '% of layout (layouts >= 0.3 ha)', src: 'NBC 2016 Part 3 cl. 5.1', conf: 'V', scope: 'colony' },
  'nbc.open.minArea': { value: 450, unit: 'm2', src: 'NBC 2016 Part 3 cl. 5.2 recreational space', conf: 'V', scope: 'colony' },
  'nbc.open.minDim': { value: 7.5, unit: 'm average', src: 'NBC 2016 Part 3 cl. 5.2', conf: 'V', scope: 'colony' },
  'irc103.footpath': { value: { rowGte10: 1.8, rowLt10: 1.5 }, unit: 'm clear', src: 'IRC:103 footpath clear width', conf: 'V', scope: 'colony' },
  'irc86.lane': { value: { general: 3.5, residentialAccess: 3.0 }, unit: 'm', src: 'IRC:86 Table 5.1 / carriageway lane', conf: 'V', scope: 'colony' },
  'swm.wasteSpace': { value: { dwellings: 200, area: 5000 }, unit: 'dwellings / m2', src: 'SWM Rules 2016: separate space for waste in layouts above 200 dwellings or 5,000 m2', conf: 'V', scope: 'colony' },
  'rera.threshold': { value: { area: 500, units: 8 }, unit: 'm2 / units', src: 'RERA s.3(2)(a)', conf: 'V', scope: 'process' },
};

/** Rules that apply to a profile. MP is the primary set; other profiles still get the India-wide reference rules. */
export const rulesFor = (profile) => ({ primary: profile === 'MP' ? MP_RULES : null, india: INDIA_RULES });
export const ruleValue = (id) => (MP_RULES[id] || INDIA_RULES[id])?.value;
