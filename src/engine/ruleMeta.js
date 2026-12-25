// Honesty layer for every compliance check.
//   class:   LAW         a statute of the chosen profile, read in the rule text
//            STANDARD    a code or guideline that is not binding for the chosen profile (reference)
//            TARGET      a design goal of the brief or of good practice (not a rule)
//            ASSUMPTION  a value the engine chose because no rule or data gives one
//            DERIVED     a fact measured on the drawing (geometry, areas, counts)
//   status:  pass | warn | fail | info | unknown | na      (unknown = the tool cannot know; it is never a pass and never zero)
//   source, verifiedAt (date the rule text was read; null = not read here), draft (true for a rule that is only a draft: never binding)
// Nothing is a norm without a source: a check that is not in META below is reported as ASSUMPTION, so a new check cannot pass as law by accident.

/** Date `docs/rules.md` was researched: the consolidated BVR text to 6 March 2025 (a Scribd copy of the official PDF) and the 2021 colony rules. */
export const MP_VERIFIED_AT = '2026-12-15';

export const LEGAL_NOTE = 'Checks marked LAW are measured against the Madhya Pradesh Bhumi Vikas Rules 2012 (consolidated to 6 March 2025) and Colony Development Rules 2021, as read in the rule text on ' + MP_VERIFIED_AT +
  ' (see docs/rules.md). The 2026 MP drafts and township rules have not been read and are NOT applied. Other states\' codes, NBC, IRC and URDPFI are shown as STANDARD (reference only).';

const STATE = ['MP', 'MH', 'GJ', 'TG', 'TN']; // profiles that are one state's own rule set (SAFE is a blend: nothing in it is law)

// id -> [class when it is not law, profiles for which it is LAW (null = never)]
const META = {
  // drawing integrity: measured facts
  inside: ['DERIVED'], overlap: ['DERIVED'], onroad: ['DERIVED'], access: ['DERIVED'], 'area-sum': ['DERIVED'], measure: ['DERIVED'], 'plot-shape': ['DERIVED'],
  network: ['DERIVED'], 'road-taper': ['DERIVED'], 'amen-access': ['DERIVED'], 'amen-road': ['DERIVED'], 'plot-open': ['DERIVED'], 'open-topology': ['DERIVED'], 'street-section': ['ASSUMPTION'], 'green-dead': ['DERIVED'],
  // rules of the state profiles
  'road-width': ['STANDARD', STATE], open: ['STANDARD', STATE], 'plot-min': ['STANDARD', ['MP', 'MH', 'TG', 'TN']], 'amenity-space': ['STANDARD', ['MH']],
  'park-dim': ['STANDARD', ['MH', 'TN']], 'park-area': ['STANDARD', ['TN']], 'park-aspect': ['STANDARD', ['MH']], 'park-one': ['STANDARD', ['MH']], 'park-access': ['STANDARD', ['MH']], 'park-missing': ['STANDARD', ['MH']],
  'entry-width': ['STANDARD', ['TG']], utility: ['STANDARD', ['TG']], deadend: ['ASSUMPTION', ['MH', 'GJ', 'TN']], turning: ['STANDARD', ['MH', 'GJ', 'TN']],
  'temple-junction': ['STANDARD', ['MP']],
  'mp-turnspace': ['LAW', ['MP']], 'mp-open-aspect': ['LAW', ['MP']], 'mp-min-road': ['LAW', ['MP']], 'mp-ews': ['LAW', ['MP']], 'mp-plot-duties': ['LAW', ['MP']],
  // engine practice and brief goals
  'mp-deadend-len': ['ASSUMPTION'], 'leftover-area': ['TARGET'], saleable: ['TARGET'], roads: ['TARGET'], 'garden-walk': ['TARGET'], 'club-reach': ['ASSUMPTION'], 'stp-away': ['ASSUMPTION'],
  gates: ['ASSUMPTION'], 'outside-road': ['ASSUMPTION'], ratio: ['STANDARD'], target: ['TARGET'], scale: ['TARGET'], mix: ['TARGET'],
  'ref-nbc-open': ['STANDARD'], 'ref-swm': ['STANDARD'], 'ref-nbc-roads': ['STANDARD'],
  // buildable plots: src/engine/buildable.js
  'plot-chosen': ['TARGET'], 'buildable-positive': ['DERIVED'], 'buildable-thin': ['ASSUMPTION'], 'reg-far': ['LAW', ['MP']], 'reg-setbacks': ['LAW', ['MP']],
  // people, services, siting: src/engine/services.js. Population / water / STP rest on assumed inputs; sewage is derived from water; nothing here is a pass on an unknown.
  'svc-people': ['ASSUMPTION'], 'svc-water': ['ASSUMPTION'], 'svc-sewage': ['DERIVED'], 'svc-stp': ['ASSUMPTION'], 'svc-substation': ['STANDARD', ['MP']], 'svc-waste': ['ASSUMPTION'], 'svc-power': ['ASSUMPTION'], 'svc-table6': ['LAW', ['MP']],
  'site-shop-gate': ['TARGET'], 'site-noisy': ['ASSUMPTION'], 'site-stp': ['ASSUMPTION'], 'site-queue': ['ASSUMPTION'],
};

/** What a layout tool cannot know. They are listed in every approval panel as UNKNOWN: never pass, never fail, never zero. */
export const NOT_RUN = [
  ['nr-title', 'Land title, ownership, encumbrances and covenants', 'Title documents, revenue records and a legal search'],
  ['nr-water', 'Water source and availability for the demand', 'Borewell yield test or a municipal supply letter'],
  ['nr-flood', 'Flood line, levels and storm-water outfall', 'A topographic survey and a drainage study'],
  ['nr-terrain', 'Terrain, soil and ground conditions', 'Contour survey and a soil investigation'],
  ['nr-approvals', 'Statutory approvals and NOCs that apply to this site', 'The local authority and the departments that issue them'],
  ['nr-hydraulics', 'Water, sewer and storm-drain pipe sizing', 'A hydraulic design by a services engineer'],
  ['nr-traffic', 'Traffic on the approach road and at the gate', 'A traffic count and a junction study'],
  ['nr-thermal', 'Thermal comfort and wind (microclimate)', 'A microclimate simulation'],
  ['nr-finance', 'Financial viability (cost, absorption, maintenance)', 'A feasibility model with local prices'],
  ['nr-grid', 'Power grid capacity, sanctioned load and the number of transformer sites', 'A DISCOM load study and sanction (no MP kVA-per-plot figure was found)'],
  ['nr-coverage', 'Ground coverage limit and building height on the plots', 'BVR Table 8 coverage and the development plan (docs/rules.md holds no coverage figure)'],
];
export const notRunChecks = () => NOT_RUN.map(([id, label, needs]) => ({ id, group: 'Not assessed by this tool', label, status: 'unknown', value: 'not run', rule: 'Needs: ' + needs, source: 'Outside this tool (docs/rules.md)', detail: '', unknownGate: true }));

/** Adds class / verifiedAt / draft / gate to a check. `gate` = a failure of this check makes the layout rank below every layout without one (LAW and DERIVED only). */
export function annotate(c, profile) {
  if (c.unknownGate) return Object.assign(c, { class: null, verifiedAt: null, draft: false, gate: false });
  const m = META[c.id] || ['ASSUMPTION'], law = !!(m[1] && m[1].includes(profile)) || m[0] === 'LAW' && profile === 'MP';
  c.class = law ? 'LAW' : m[0] === 'LAW' ? 'STANDARD' : m[0];
  c.verifiedAt = c.class === 'LAW' && profile === 'MP' ? MP_VERIFIED_AT : null;
  c.draft = false; // a rule that is only a draft is never applied here; if one is ever added it must set draft: true and may not fail a layout
  c.gate = c.class === 'LAW' || c.class === 'DERIVED';
  return c;
}
