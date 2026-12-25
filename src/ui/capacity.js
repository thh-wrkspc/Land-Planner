// How many plots a piece of land holds, before anything is drawn. Measured on finished plans: about half of the land is sold, a little less when plots are small (they need more road),
// and the sizes chosen come out in nearly equal numbers, so the land one plot takes on average is the harmonic mean of the sizes.
const SOLD = (mean) => Math.min(0.53, 0.44 + 0.001 * mean);
const neat = (n) => (n < 20 ? Math.max(1, Math.floor(n)) : n < 100 ? Math.floor(n / 5) * 5 : Math.floor(n / 10) * 10);
export function capacity(types, land) {
  if (!types.length) return 0;
  const sum = types.reduce((s, t) => s + (t.share || 1), 0), mean = sum / types.reduce((s, t) => s + (t.share || 1) / (t.w * t.d), 0);
  return neat((SOLD(mean) * Math.abs(land)) / mean);
}
/** the largest of the usual sizes that gives `want` plots, or null */
export const sizesFor = (want, land, sizes) => sizes.filter(([w, d]) => capacity([{ w, d, share: 1 }], land) >= want).sort((a, b) => b[0] * b[1] - a[0] * a[1])[0] || null;
