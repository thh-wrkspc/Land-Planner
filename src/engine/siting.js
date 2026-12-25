// Where amenities should stand: Vastu directions, the catalogue of amenity names a developer types, and the coverage rule for greens.
// Common practice, not a Vastu certificate (docs/north.md).

/** Preferred true compass bearing of each amenity. */
export const VASTU_BEARING = { temple: 45, utility: 315, substation: 135, park: 45, clubhouse: 300, community: 300 };

/** A developer's own amenity, recognised by its name: how it is drawn (type) and where it stands when "Anywhere" is chosen (place). */
export const CATALOGUE = [
  { type: 'pool', re: /swim|\bpool\b/i, place: 'centre' },
  { type: 'cafe', re: /caf[eé]|cafeteria|canteen|food|restaurant|kiosk/i, place: 'entry' },
  { type: 'gym', re: /\bgym|fitness/i, place: 'park' },
  { type: 'yoga', re: /yoga|meditation/i, place: 'park' },
  { type: 'track', re: /jog|walking|running|cycl|skating|\btrack\b/i, place: 'park' },
  { type: 'amphi', re: /amphi|open.?air|\bstage\b/i, place: 'park' },
  { type: 'water', re: /pond|lake|water ?body|fountain/i, place: 'park' },
  { type: 'parking', re: /parking/i, place: 'entry' },
  { type: 'school', as: 'school', re: /school|cr[eè]che|day ?care|anganwadi/i, place: 'edge' },
  { type: 'clinic', re: /clinic|health|dispensary|medical|pharmacy/i, place: 'entry' },
  { type: 'shop', as: 'commercial', re: /\bmarts?\b|\bmalls?\b|market|bazaa?r|shop|store|grocer|kirana|du[kc]an|retail|commercial|plaza|showroom|\bbank\b|\batm\b|salon/i, place: 'entry' },
  { type: 'temple', as: 'temple', re: /temple|mandir|shrine/i, place: 'centre' },
  { type: 'court', as: 'sports', re: /\bcourt\b|badminton|tennis|basketball|volleyball|pickleball|cricket|football/i, place: 'park' },
  { type: 'play', as: 'kids', re: /\bkids?\b|children|\bplay/i, place: 'park' },
  { type: 'seating', re: /senior|elder|sit.?out|gazebo|pergola|garden|\bpark\b|lawn|green|orchard|nursery|farm|picnic|corner/i, place: 'park' },
  { type: 'pet', re: /\bpet\b|\bdog/i, place: 'edge' },
];
export const catalogueOf = name => CATALOGUE.find(c => c.re.test(name || '')) || null;
const LAWN = new Set(['yoga', 'track', 'amphi', 'water', 'seating', 'pet']);
/** What a place looks like. A developer's own one looks like what its name says; a name the planner does not know is a building on a paved yard, never a lawn: open land is only drawn where the name asks for it. */
export const looksLike = a => { if (a?.kind !== 'custom') return a?.kind; const c = catalogueOf(a.name); return c ? c.as || 'custom' : 'community'; };
export const onLawn = a => a.kind === 'custom' && LAWN.has(catalogueOf(a.name)?.type);

/** Unit vector in drawing space for a true compass bearing. northDeg = bearing of the drawing's +Y axis. */
export const bearingVector = (bearing, northDeg = 0) => { const a = (bearing - northDeg) * Math.PI / 180; return [Math.sin(a), Math.cos(a)]; };

/** Even sample points over a polygon: the stand-in for "where people live" when greens are spread. */
export function samplePoints(outer, inside, step = 20) {
  const xs = outer.map(p => p[0]), ys = outer.map(p => p[1]), out = [];
  for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step) for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step) if (inside([x, y])) out.push([x, y]);
  return out;
}
/** k centres that each serve an equal part of the land (plain k-means, started evenly along x so the result is repeatable). */
export function serviceCentres(points, k) {
  const sorted = points.slice().sort((a, b) => a[0] - b[0]);
  let centres = Array.from({ length: k }, (_, i) => sorted[Math.min(sorted.length - 1, Math.floor((i + 0.5) / k * sorted.length))]);
  for (let it = 0; it < 12; it++) {
    const sum = centres.map(() => [0, 0, 0]);
    for (const p of points) { let b = 0; for (let i = 1; i < k; i++) if (Math.hypot(p[0] - centres[i][0], p[1] - centres[i][1]) < Math.hypot(p[0] - centres[b][0], p[1] - centres[b][1])) b = i; sum[b][0] += p[0]; sum[b][1] += p[1]; sum[b][2]++; }
    centres = sum.map((s, i) => (s[2] ? [s[0] / s[2], s[1] / s[2]] : centres[i]));
  }
  return centres;
}
/** Mean walk (straight line) from the sample points to their nearest green once a new green stands at p. Smaller = p serves more of the people who are still far from one. */
export function coverScore(points, greens, p) {
  let t = 0;
  for (const q of points) { let m = Math.hypot(q[0] - p[0], q[1] - p[1]); for (const g of greens) m = Math.min(m, Math.hypot(q[0] - g[0], q[1] - g[1])); t += m; }
  return t / Math.max(1, points.length);
}
