// Street section arithmetic (test T06): the right of way (ROW) must hold ALL its parts. A road width is not a design until
//   carriageway + 2 x clear footway + 2 x furniture/tree/drainage strip (+ parking, + cycle track) <= ROW.
// The clear footway is never shrunk to make the sum close: a shortfall is reported, and it is for the designer to revise the whole section.
//
// Classes of the numbers below (none is MP law; MP BVR 2012 only fixes the 7.5 m minimum approach road, see rules.js 'road.minApproach'):
//   FOOTWAY_CLEAR 1.8 m   ASSUMPTION  1.5 m can be too little once access and utilities are checked
//   STRIP         1.0 m   ASSUMPTION  2 x 1 m service strips (tree / lamp / drainage / utility)
//   CARRIAGEWAY   5.5 m   ASSUMPTION  two-way local street, two 2.75 m lanes; 3.0 m single lane for a shared lane only if law and emergency access allow
export const SECTION_PARTS = {
  FOOTWAY_CLEAR: { value: 1.8, cls: 'ASSUMPTION', note: '1.5 m may be too little after accessibility checks' },
  STRIP: { value: 1.0, cls: 'ASSUMPTION', note: '2 x 1 m service strips for trees, lamps, drainage, utilities' },
  CARRIAGEWAY: { value: 5.5, cls: 'ASSUMPTION', note: 'two-way local street, 2 x 2.75 m lanes' },
  PARKING: { value: 2.0, cls: 'ASSUMPTION', note: 'one parallel parking lane, only when asked for' },
};

/** Sum a section and compare it with the ROW. `parts` = { carriageway, footway (each side), strip (each side), parking (per lane), parkingLanes, extra }.
 *  Returns { total, row, balance (row - total; negative = the section does not fit), ok, footwayKept, issues[] }. Nothing is shrunk silently. */
export function checkSection(row, parts = {}) {
  const p = { carriageway: SECTION_PARTS.CARRIAGEWAY.value, footway: SECTION_PARTS.FOOTWAY_CLEAR.value, strip: SECTION_PARTS.STRIP.value, parking: SECTION_PARTS.PARKING.value, parkingLanes: 0, extra: 0, ...parts };
  const total = p.carriageway + 2 * p.footway + 2 * p.strip + p.parkingLanes * p.parking + p.extra;
  const balance = Math.round((row - total) * 100) / 100;
  const issues = [];
  if (balance < 0) issues.push(`the parts add up to ${total.toFixed(1)} m but the ROW is ${row} m (${(-balance).toFixed(1)} m short): revise the whole section; the ${p.footway} m clear footway is not reduced to make it fit`);
  return { row, total: Math.round(total * 100) / 100, balance, ok: balance >= 0, footwayKept: p.footway, parts: p, issues };
}

/** Distinct road widths of a layout and whether the standard section (no parking) closes in each. */
export function sectionsOfLayout(L, parts = {}) {
  const byW = new Map();
  for (const r of L.roads || []) { const w = Math.round(r.width * 10) / 10; byW.set(w, (byW.get(w) || 0) + 1); }
  return [...byW.entries()].sort((a, b) => a[0] - b[0]).map(([w, n]) => ({ width: w, roads: n, ...checkSection(w, parts) }));
}
