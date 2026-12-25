// Road usage as a heat map: a smooth colour field over the site instead of one flat colour per piece of road.
// Pure (no DOM, no three.js), so the plan view, the 3D model and the tests use the same picture.
// The colour at a spot is the distance-weighted AVERAGE of the roads around it (never a sum, so a crossing does not
// look busier than the roads that meet there); the strength fades out with distance from any road.

export const HEAT_STOPS = ['#2c7bb6', '#2fb3c4', '#7ccf5a', '#f5e342', '#f59323', '#d7191c']; // quiet -> busy, the colony average in the middle
const RGB = HEAT_STOPS.map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** index (1 = the colony average) -> 0..1 on the ramp; a quarter of the average is the cold end, four times it the hot end */
export const heatT = (index) => (index > 0 ? clamp01((Math.log2(index) / 2 + 1) / 2) : 0);

export function heatColor(t) {
  const x = clamp01(t) * (RGB.length - 1), i = Math.min(RGB.length - 2, Math.floor(x)), f = x - i;
  return RGB[i].map((v, k) => Math.round(v + (RGB[i + 1][k] - v) * f));
}

/** sets `value` in every grid cell whose centre lies inside the polygon (even-odd rule, so holes stay empty) */
function scanFill(poly, g, put) {
  const rings = [poly.outer, ...(poly.holes || [])];
  let lo = Infinity, hi = -Infinity;
  for (const p of poly.outer) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }
  const j0 = Math.max(0, Math.floor((g.maxy - hi) / g.cell)), j1 = Math.min(g.h - 1, Math.ceil((g.maxy - lo) / g.cell));
  for (let j = j0; j <= j1; j++) {
    const y = g.maxy - (j + 0.5) * g.cell, xs = [];
    for (const r of rings) {
      for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
        const p = r[a], q = r[b];
        if ((p[1] > y) !== (q[1] > y)) xs.push(p[0] + ((y - p[1]) * (q[0] - p[0])) / (q[1] - p[1]));
      }
    }
    xs.sort((u, v) => u - v);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - g.minx) / g.cell - 0.5)), i1 = Math.min(g.w - 1, Math.floor((xs[k + 1] - g.minx) / g.cell - 0.5));
      for (let i = i0; i <= i1; i++) put(j * g.w + i);
    }
  }
}

/** three box blurs in each direction: close to a gaussian, and linear in the number of cells whatever the radius */
function blur(a, w, h, r) {
  const tmp = new Float32Array(a.length), span = 2 * r + 1;
  const pass = (src, dst, n, m, stepN, stepM) => {
    for (let line = 0; line < m; line++) {
      const at = line * stepM;
      let sum = 0;
      for (let i = 0; i <= r && i < n; i++) sum += src[at + i * stepN];
      for (let i = 0; i < n; i++) {
        dst[at + i * stepN] = sum / span;
        if (i + r + 1 < n) sum += src[at + (i + r + 1) * stepN];
        if (i - r >= 0) sum -= src[at + (i - r) * stepN];
      }
    }
  };
  for (let k = 0; k < 3; k++) { pass(a, tmp, w, h, 1, w); pass(tmp, a, h, w, w, 1); }
}

/**
 * items: [{ polygons: [{ outer, holes }], t }] with t = 0..1 on the ramp.
 * Returns RGBA pixels, row 0 = the highest y (north on the plan), and the box in metres that the picture covers.
 */
export function heatField(outer, holes, items, { maxPx = 640, reach = 6 } = {}) {
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (const [x, y] of outer) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y); }
  const cell = Math.max(0.5, Math.max(maxx - minx, maxy - miny) / maxPx);
  const g = { minx, maxy, cell, w: Math.max(1, Math.ceil((maxx - minx) / cell)), h: Math.max(1, Math.ceil((maxy - miny) / cell)) };
  const sum = new Float32Array(g.w * g.h), mass = new Float32Array(g.w * g.h), inside = new Uint8Array(g.w * g.h);
  for (const it of items) for (const p of it.polygons || []) scanFill(p, g, (k) => { sum[k] += it.t; mass[k] += 1; });
  scanFill({ outer, holes }, g, (k) => { inside[k] = 1; });
  const r = Math.max(1, Math.round(reach / cell));
  blur(sum, g.w, g.h, r); blur(mass, g.w, g.h, r);
  const rgba = new Uint8ClampedArray(g.w * g.h * 4);
  for (let k = 0; k < mass.length; k++) {
    if (!inside[k] || mass[k] < 0.004) continue;
    const t = clamp01(sum[k] / mass[k]), fade = clamp01(mass[k] / 0.26), [cr, cg, cb] = heatColor(t);
    rgba.set([cr, cg, cb, Math.round(255 * fade * fade * (3 - 2 * fade) * (0.62 + 0.3 * t))], k * 4);
  }
  return { rgba, w: g.w, h: g.h, box: { minx, maxx: minx + g.w * cell, miny: maxy - g.h * cell, maxy } };
}
