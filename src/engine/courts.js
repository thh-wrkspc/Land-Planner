// Standard playing courts with their real marked sizes (metres) and the free run-off every governing body asks for behind and beside them.
// The engine names the sports amenity after the biggest court that fits its land together with a seating / waiting strip; the 3D model draws that court to scale.
export const SEAT = 2.5; // bench strip for players waiting their turn and spectators, along one long side
export const COURTS = [
  { id: 'tennis', name: 'Tennis court', L: 23.77, W: 10.97, end: 6.4, side: 3.66 },      // ITF: 6.40 m behind the baseline, 3.66 m at the sides
  { id: 'basketball', name: 'Basketball court', L: 28, W: 15, end: 2, side: 2 },          // FIBA: 2 m free zone all round
  { id: 'volleyball', name: 'Volleyball court', L: 18, W: 9, end: 3, side: 3 },           // FIVB: 3 m free zone
  { id: 'pickleball', name: 'Pickleball court', L: 13.41, W: 6.1, end: 2.44, side: 1.98 },  // USA Pickleball: 13.41 x 6.10 m playing area, 10.06 x 18.29 m recommended overall
  { id: 'badminton', name: 'Badminton court', L: 13.4, W: 6.1, end: 2, side: 2 },         // BWF: doubles court, 2 m run-off
];
/** Footprint (long x short, metres) a court needs, including run-off and the seating strip. */
export const courtFootprint = c => ({ long: c.L + 2 * c.end, short: c.W + 2 * c.side + SEAT });
/** The biggest court that fits in a long x short rectangle; badminton (the smallest) if nothing bigger does. */
export function pickCourt(long, short) {
  for (const c of COURTS) { const f = courtFootprint(c); if (long >= f.long - 0.01 && short >= f.short - 0.01) return c; }
  return COURTS[COURTS.length - 1];
}
