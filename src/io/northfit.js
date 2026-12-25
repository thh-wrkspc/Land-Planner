// Find the real-world north angle of a drawing by fitting its road lines to OpenStreetMap roads (docs/north.md).
// Pure functions; the network fetch lives in scripts/fit-north.mjs. Result is a suggestion with a fit error: the user must confirm it.
const R_EARTH = 6378137;
/** lat/lng -> local metres (x east, y north) around a pin. */
export const toLocal = (lat, lng, pin) => [(lng - pin.lng) * Math.PI / 180 * R_EARTH * Math.cos(pin.lat * Math.PI / 180), (lat - pin.lat) * Math.PI / 180 * R_EARTH];

const densify = (paths, step) => { const out = []; for (const p of paths) for (let i = 0; i + 1 < p.length; i++) { const a = p[i], b = p[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)); for (let k = 0; k < n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); } return out; };

/**
 * @param drawingRoads array of polylines [[x,y],...] in drawing metres
 * @param osmRoads     array of polylines in local metres (x east, y north) relative to the pin
 * @param opts { land:[[x,y],...]|null (outline of the land in the drawing), pinInDrawing:[x,y]|null (where the pin is; default: the middle of the land, else of the drawing roads), maxShift }
 * @returns { northDeg, shift:[dx,dy], meanErr, medianErr, confidence:'good'|'weak'|'poor', runnerUp }
 */
export function fitNorth(drawingRoads, osmRoads, opts = {}) {
  const land = opts.land?.length > 2 ? opts.land : null, D = densify(drawingRoads, 6); if (!D.length) throw new Error('no drawing roads');
  const mean = (ps) => [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];
  const c = opts.pinInDrawing || mean(land ? densify([[...land, land[0]]], 6) : D), reach = land ? Math.max(...land.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]))) : 0;
  // people drop the pin on the land, at its gate or on the road in front: the middle of the land can be as far from it as the land is long
  const maxShift = Math.min(450, Math.max(opts.maxShift ?? 200, reach + 60)), rad = Math.PI / 180;
  const far = maxShift + Math.max(...D.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1])), reach) + 70, O = densify(osmRoads, 3).filter((p) => Math.abs(p[0]) < far && Math.abs(p[1]) < far); if (!O.length) throw new Error('no OSM roads');
  // how far every spot of the ground is from the nearest real road, up to 60 m, worked out once
  const cell = 4, n = Math.ceil((2 * far) / cell) + 1, field = new Float32Array(n * n).fill(60), w = Math.ceil(60 / cell), seen = new Set();
  for (const p of O) { const I = Math.round((p[0] + far) / cell), J = Math.round((p[1] + far) / cell), k = J * n + I; if (seen.has(k)) continue; seen.add(k);
    for (let j = Math.max(0, J - w); j <= Math.min(n - 1, J + w); j++) for (let i = Math.max(0, I - w); i <= Math.min(n - 1, I + w); i++) { const d = Math.hypot(i * cell - far - p[0], j * cell - far - p[1]), q = j * n + i; if (d < field[q]) field[q] = d; } }
  const near = (x, y) => { const i = Math.round((x + far) / cell), j = Math.round((y + far) / cell); return i < 0 || j < 0 || i >= n || j >= n ? 60 : field[j * n + i]; };
  const S = D.filter((_, i) => i % Math.max(1, Math.round(D.length / 70)) === 0).map((p) => [p[0] - c[0], p[1] - c[1]]), L = land?.map((p) => [p[0] - c[0], p[1] - c[1]]);
  const inside = (x, y) => { let k = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) if ((L[i][1] > y) !== (L[j][1] > y) && x < ((L[j][0] - L[i][0]) * (y - L[i][1])) / (L[j][1] - L[i][1]) + L[i][0]) k = !k; return k; };
  const toEdge = (x, y) => Math.min(...L.map((a, i) => { const b = L[(i + 1) % L.length], ex = b[0] - a[0], ey = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (y - a[1]) * ey) / (ex * ex + ey * ey || 1))); return Math.hypot(x - a[0] - t * ex, y - a[1] - t * ey); }));
  /** what speaks against a place besides the roads: a pin far away from the land, and real roads that run through it (a few may be the colony's own lanes) */
  const against = (th, dx, dy) => {
    if (!L) return 0; const cs = Math.cos(th * rad), sn = Math.sin(th * rad), px = -dx * cs - dy * sn, py = dx * sn - dy * cs, off = inside(px, py) ? 0 : toEdge(px, py);
    let cut = 0; for (const p of O) { const x = p[0] - dx, y = p[1] - dy; if (Math.hypot(x, y) < reach && inside(x * cs + y * sn, -x * sn + y * cs)) cut += 3; }
    return Math.max(0, off - 50) / 12 + cut / 60;
  };
  const score = (R, dx, dy, stop) => { let sum = 0; for (const p of R) { sum += near(p[0] + dx, p[1] + dy); if (sum > stop) return 1e9; } return sum / R.length; };
  const search = (th, cx, cy, r, step) => {
    const cs = Math.cos(th * rad), sn = Math.sin(th * rad), R = S.map(([x, y]) => [x * cs - y * sn, x * sn + y * cs]); let top = [];
    for (let dx = cx - r; dx <= cx + r + 1e-6; dx += step) for (let dy = cy - r; dy <= cy + r + 1e-6; dy += step) { const m = score(R, dx, dy, top.length > 3 ? top[3].m * R.length : Infinity); if (m < 1e8) { top.push({ th, dx, dy, m }); top.sort((p, q) => p.m - q.m); top.length = Math.min(4, top.length); } }
    return top.map((p) => ({ ...p, v: p.m + against(th, p.dx, p.dy) })).sort((p, q) => p.v - q.v)[0];
  };
  const apart = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };
  const res = []; for (let th = 0; th < 360; th += 3) res.push(search(th, 0, 0, maxShift, 15));
  res.sort((p, q) => p.v - q.v);
  const picks = []; for (const r of res) if (picks.length < 8 && picks.every((p) => apart(p.th, r.th) > 8)) picks.push(r);
  const closer = (p, turn, by, r, step) => { let best = p; for (let th = p.th - turn; th <= p.th + turn; th += by) { const q = search(th, p.dx, p.dy, r, step); if (q.v < best.v) best = q; } return best; };
  const refined = picks.map((p) => closer(p, 4, 1, 20, 5)).sort((p, q) => p.v - q.v), b = closer(refined[0], 1, 0.25, 6, 2);
  const other = refined.find((r) => apart(r.th, b.th) > 10), deg = (th) => (((-th) % 360) + 360) % 360;
  const errs = S.map(([x, y]) => { const cs = Math.cos(b.th * rad), sn = Math.sin(b.th * rad); return near(x * cs - y * sn + b.dx, x * sn + y * cs + b.dy); }).sort((x, y) => x - y), gap = other ? other.v - b.v : 99;
  return { northDeg: deg(b.th), shift: [b.dx, b.dy], meanErr: +b.m.toFixed(1), medianErr: +errs[errs.length >> 1].toFixed(1), runnerUp: other ? { northDeg: deg(other.th), meanErr: +other.m.toFixed(1) } : null, confidence: b.m < 12 && gap > 4 ? 'good' : b.m < 25 && gap > 2 ? 'weak' : 'poor' };
}
