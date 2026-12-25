// True measures of a plot. A plot that is not a rectangle has no single "width x depth": the old w / d of such a plot were the length of its front edge and
// area / front edge, which are not sides of the drawn shape. These helpers give the real side lengths (starting at the front edge, going round) and a shape name.
const R = (v, n = 2) => +(+v).toFixed(n);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Real side lengths in metres, starting with the side nearest the front edge and going round the ring. Collinear points are not corners. */
export function plotSides(ring, frontEdge) {
  const pts = ring.filter((q, i) => { const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length]; return Math.abs((q[0] - a[0]) * (b[1] - q[1]) - (q[1] - a[1]) * (b[0] - q[0])) > 0.02; });
  const n = pts.length; if (n < 3) return [];
  const edges = pts.map((q, i) => ({ a: q, b: pts[(i + 1) % n], len: dist(q, pts[(i + 1) % n]) }));
  let k = 0;
  if (frontEdge && frontEdge.length >= 2) {
    const m = [(frontEdge[0][0] + frontEdge[1][0]) / 2, (frontEdge[0][1] + frontEdge[1][1]) / 2]; let best = 1e9;
    edges.forEach((e, i) => { const d = dist([(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2], m); if (d < best) { best = d; k = i; } });
  }
  return edges.map((_, i) => R(edges[(k + i) % n].len));
}

/** 'rectangle' (four corners within 2 degrees of a right angle), 'four-sided' (four corners, not a rectangle), 'irregular' (more than four corners). */
export function plotShape(ring) {
  const pts = ring.filter((q, i) => { const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length]; return Math.abs((q[0] - a[0]) * (b[1] - q[1]) - (q[1] - a[1]) * (b[0] - q[0])) > 0.02; });
  if (pts.length !== 4) return 'irregular';
  for (let i = 0; i < 4; i++) {
    const a = pts[(i + 3) % 4], b = pts[i], c = pts[(i + 1) % 4], u = [a[0] - b[0], a[1] - b[1]], v = [c[0] - b[0], c[1] - b[1]];
    const cos = (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v) || 1);
    if (Math.abs(Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI - 90) > 2) return 'four-sided';
  }
  return 'rectangle';
}
