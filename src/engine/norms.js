// Approval norms used by compliance.js. Numbers come from docs/rules.md (tags: V verified in regulation text, S secondary, H heuristic).
export const PROFILES = {
  SAFE: { name: 'Safe (strictest common)', minPlotArea: 50, minFrontage: 6, deadEndMax: 150, deadEndHard: 275, openPct: 10, saleableMax: 66,
    roadByLen: [[150, 9], [300, 12], [Infinity, 15]], src: 'UDCPR 2020 (MH) road table + TG/URDPFI plot minimums + 10 % open space', amenityFormula: true, utilityRule: true },
  MH: { name: 'Maharashtra (UDCPR 2020)', minPlotArea: 30, minFrontage: 3.5, deadEndMax: 150, deadEndHard: 275, openPct: 10, saleableMax: 100,
    roadByLen: [[150, 9], [300, 12], [Infinity, 15]], src: 'UDCPR 3.3, 3.4, 3.5, Table 6-D', amenityFormula: true, utilityRule: false },
  GJ: { name: 'Gujarat (CGDCR 2017)', minPlotArea: 50, minFrontage: 5.5, deadEndMax: 150, deadEndHard: 275, openPct: 10, saleableMax: 100,
    roadByLen: [[75, 6], [150, 7.5], [450, 9], [Infinity, 12]], src: 'CGDCR 2017 Table 6.47 road widths (6/7.5/9/12 m). Plot minimums calibrated to the approved reference layout (smallest plot 18\u2032\u00d745\u2032), not statute [?]', amenityFormula: false, utilityRule: false },
  TG: { name: 'Telangana (HMDA/DTCP)', minPlotArea: 50, minFrontage: 6, deadEndMax: 150, deadEndHard: 275, openPct: 10, saleableMax: 100,
    roadByLen: [[150, 9], [300, 12], [Infinity, 15]], src: 'G.O.105 FAQ: 9 % green + 1 % utility, utilities must not abut plots', amenityFormula: false, utilityRule: true },
  TN: { name: 'Tamil Nadu (TNCDBR 2019)', minPlotArea: 72, minFrontage: 6, deadEndMax: 60, deadEndHard: 60, openPct: 10, saleableMax: 100,
    roadByLen: [[120, 7.2], [240, 9], [400, 12], [1000, 18], [Infinity, 24]], src: 'TNCDBR rule 47: OSR 10 %, cul-de-sac 60 m', amenityFormula: false, utilityRule: false },
  MP: { name: 'Madhya Pradesh (Bhumi Vikas Rules 2012)', lenFromWider: true, turnHead: { area: 121, minDim: 11 }, // Rule 38(6): a street is measured from where it starts to the next WIDER road
 minPlotArea: 50, minFrontage: 4.5, deadEndMax: 150, deadEndHard: 275, openPct: 10, saleableMax: 100,
    roadByLen: [[150, 7.5], [250, 9], [400, 12], [1000, 18], [Infinity, 24]], src: 'MP Bhumi Vikas Rules 2012 (to 6-3-2025): Rule 38(4)(a) Table 3 road width by length, Rule 47 open space 10 %, Rule 53 plot types (row plot 50 m2, 4.5 m frontage). MP has NO cul-de-sac length cap (Rule 43: turn-around >= 121 m2, no side < 11 m): the 150/275 m dead-end limits here are the engine\u2019s own safe values [H]. See docs/rules.md', amenityFormula: false, utilityRule: false },
  // ---- from the state rule texts (docs/rules.md). `fit: true`: the planner also raises plot sizes and open space to these minima.
  // `note` says plainly what of the state's rules is NOT covered; where a number was not found in the text, the planner's own safe value stands.
  UP: { name: 'Uttar Pradesh (Model Bye-laws 2025)', fit: true, lenFromWider: true, minPlotArea: 35, minFrontage: 4.5, deadEndMax: 100, deadEndHard: 100, openPct: 15, saleableMax: 100,
    roadByLen: [[150, 7.5], [300, 9], [750, 12], [1200, 18], [1500, 24], [Infinity, 30]], src: 'UP Model Building Construction and Development Byelaws 2025, cl. 3.1.3.1, 3.1.2.2, 4.1.2',
    note: 'Non-built-up area road widths. Open space 15 % assumes no Zonal Development Plan (10 % with one). Frontage is not fixed in the bye-laws (4.5 m used). EWS / LIG units (10 % + 10 %) and industrial-authority rules (NOIDA, YEIDA) are not covered.', amenityFormula: false, utilityRule: false },
  RJ: { name: 'Rajasthan (Township Policy 2024)', fit: true, minPlotArea: 50, minFrontage: 4.5, deadEndMax: 150, deadEndHard: 275, openPct: 7, saleableMax: 60,
    roadByLen: [[100, 9], [400, 12], [750, 18], [Infinity, 24]], src: 'Rajasthan Township Policy 2024, cl. 3.2.1 and Table 6',
    note: 'Minimum plot, frontage and dead-end length are not in the policy (planner values used). A 7 Dec 2026 amendment reportedly allows 9 m roads up to 200 m; not applied. EWS / LIG and facility plots are not checked.', amenityFormula: false, utilityRule: false },
  AP: { name: 'Andhra Pradesh (Layout Rules 2017, amended 2025)', fit: true, minPlotArea: 100, minFrontage: 8, deadEndMax: 50, deadEndHard: 50, openPct: 10, saleableMax: 100,
    roadByLen: [[300, 9], [500, 12], [1000, 18], [Infinity, 24]], src: 'G.O.Ms.275 of 2017, rules 11-13, amended by G.O.Ms.3 of 2025',
    note: 'Amenity land (2-3 %), utility land (0.5-1 %) and the two 12 m internal roads above 5 acres are not checked.', amenityFormula: false, utilityRule: false },
  KL: { name: 'Kerala (Building Rules 2019)', fit: true, minPlotArea: 125, minFrontage: 6, deadEndMax: 250, deadEndHard: 250, openPct: 10, saleableMax: 100,
    roadByLen: [[Infinity, 7]], src: 'KMBR / KPBR 2019, rule 31',
    note: 'The access road from the main road and the transformer site are not checked. Amendments between 2019 and early 2025 were not read.', amenityFormula: false, utilityRule: false },
  WB: { name: 'West Bengal (Municipal Building Rules 2007)', fit: true, minPlotArea: 80, minFrontage: 6, deadEndMax: 50, deadEndHard: 50, openPct: 8, saleableMax: 100,
    roadByLen: [[75, 7], [150, 7.5], [Infinity, 10.5]], src: 'West Bengal Municipal (Building) Rules 2007, rule 9',
    note: 'Plains municipalities only (not hills, Kolkata or New Town). The 7 % facility land above 2.5 ha is not checked. Later amendments were not verified.', amenityFormula: false, utilityRule: false },
  KA: { name: 'Karnataka (Bengaluru BDA, RMP 2015)', fit: true, minPlotArea: 50, minFrontage: 6, deadEndMax: 150, deadEndHard: 275, openPct: 15, saleableMax: 55,
    roadByLen: [[Infinity, 9]], src: 'BDA Revised Master Plan 2015, Zoning Regulations ch. 6',
    note: 'Bengaluru development authority only. Minimum plot for a new layout was not found (planner values used). Civic-amenity land and the 12 m width of every fourth road are not checked.', amenityFormula: false, utilityRule: false },
  HR: { name: 'Haryana (DDJAY affordable plots)', fit: true, minPlotArea: 50, minFrontage: 4.5, maxPlotArea: 150, deadEndMax: 150, deadEndHard: 275, openPct: 7.5, saleableMax: 65,
    roadByLen: [[Infinity, 9]], src: 'Deen Dayal Jan Awas Yojana policy 2016, cl. 4',
    note: 'Only the DDJAY scheme (5-15 acres); other Haryana licences differ. The 10 % community land given to government is not drawn. Later changes to the scheme were not verified.', amenityFormula: false, utilityRule: false },
};
// Where each profile-specific number comes from (shown on the compliance checks so the label always names the state that was chosen).
export const CITES = {
  SAFE: { road: 'UDCPR 2020 Table 3A (Maharashtra), strictest common', plot: 'TG / URDPFI plot minimums', open: '10 % open space (UDCPR 3.4.1 / TG G.O.105)' },
  MH: { road: 'UDCPR 2020 reg. 3.3.2 Table 3A', plot: 'UDCPR 2020 Table 6-D', open: 'UDCPR 2020 reg. 3.4.1 (10 %)' },
  GJ: { road: 'CGDCR 2017 Table 6.47', plot: 'Calibrated to the approved reference layout (not statute)', open: '10 % (CGDCR common-plot rule differs)' },
  TG: { road: 'HMDA / DTCP road table', plot: 'TG / URDPFI plot minimums', open: 'G.O.Ms.105 MA 2021 (9 % green + 1 % utility)' },
  TN: { road: 'TNCDBR 2019 rule 47', plot: 'TNCDBR 2019 rule 47', open: 'TNCDBR 2019 rule 47 (OSR 10 %)' },
  MP: { road: 'MP Bhumi Vikas Rules 2012, Rule 38(4)(a) Table 3', plot: 'MP Bhumi Vikas Rules 2012, Rule 53(1)(i) row plot', open: 'MP Bhumi Vikas Rules 2012, Rule 47(1)(b)' },
  UP: { road: 'UP Model Bye-laws 2025, cl. 3.1.3.1', plot: 'UP Model Bye-laws 2025, cl. 4.1.2', open: 'UP Model Bye-laws 2025, cl. 3.1.2.2' },
  RJ: { road: 'Rajasthan Township Policy 2024, Table 6', plot: 'Planner value (not fixed in the Rajasthan policy)', open: 'Rajasthan Township Policy 2024, cl. 3.2.1' },
  AP: { road: 'G.O.Ms.3 of 2025, Table 3', plot: 'G.O.Ms.275 of 2017, rule 12', open: 'G.O.Ms.275 of 2017, rule 13' },
  KL: { road: 'KMBR 2019 rule 31(1)', plot: 'KMBR 2019 rule 31(1)', open: 'KMBR 2019 rule 31(1)' },
  WB: { road: 'WB Municipal (Building) Rules 2007, rule 9(3)', plot: 'WB Municipal (Building) Rules 2007, rule 9(2)(f)', open: 'WB Municipal (Building) Rules 2007, rule 9(4)' },
  KA: { road: 'BDA RMP 2015 ch. 6', plot: 'Planner value (not found for new BDA layouts)', open: 'BDA RMP 2015 ch. 6 (park)' },
  HR: { road: 'DDJAY 2016 cl. 4', plot: 'DDJAY 2016 cl. 4 (150 m2 maximum)', open: 'DDJAY 2016 cl. 4' },
};
export const OPEN_SPACE = { minDim: 10, minArea: 100, maxAspectIfNarrow: 2.5, narrowWidth: 20, splitOverHa: 0.8 };
export const PLOT_RATIO = { hardMin: 1.0, preferred: [1.5, 2.5], tolerated: [1.2, 4.0] };
export const amenityFormulaMH = (A) => (A <= 4000 ? 0 : A <= 10000 ? 0.05 * (A - 4000) : 300 + 0.1 * (A - 10000)); // UDCPR 3.5 (my reading)
export const reqRoadWidth = (table, len) => table.find(([l]) => len <= l)[1];
