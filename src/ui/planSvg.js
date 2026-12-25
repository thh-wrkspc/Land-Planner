// Static SVG plan builder (used by Flat plan, Compare thumbnails, SVG/PNG export, Client sheet).
import { typeLabels, PAL, TYPE_COLORS, FACING_COLORS, amenityFill, bbox, centroid, FACINGS, fmtLenShort, fmtLen, edgeLen, entryPoint, pointInRing, getUnits } from './util.js';
import { esc } from './dom.js';

const r2 = (v) => Math.round(v * 100) / 100;
const P2 = (p) => `${r2(p[0])},${r2(-p[1])}`;
export const ringPath = (r) => (r && r.length ? 'M' + r.map(P2).join('L') + 'Z' : '');
const polyPath = (poly) => ringPath(poly.outer) + (poly.holes || []).map(ringPath).join('');

export const COLOR_MODES = [
  { id: 'type', label: 'Plot type' }, { id: 'facing', label: 'Facing' }, { id: 'corner', label: 'Corner plots' },
  { id: 'park', label: 'Park-facing' }, { id: 'area', label: 'Plot area' }, { id: 'plc', label: 'Prime location charges' },
];

export function typeIndex(layout) {
  const m = new Map(); (layout.stats?.byType || []).forEach((t, i) => m.set(t.typeId, i));
  layout.plots.forEach((p) => { if (!m.has(p.typeId)) m.set(p.typeId, m.size); });
  return m;
}
function lerpHex(a, b, t) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16)), pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
const PLC_SHADE = { day: ['#f3d999', '#a4361f'], night: ['#8a7440', '#f0765a'] };
export function plotColorFn(layout, mode, theme) {
  const pal = PAL[theme], ti = typeIndex(layout);
  const areas = layout.plots.map((p) => p.area), mn = Math.min(...areas), mx = Math.max(...areas);
  return (p) => {
    switch (mode) {
      case 'plain': return pal.plot;
      case 'facing': return FACING_COLORS[p.facing] || pal.plot;
      case 'corner': return p.corner ? pal.accent : pal.plot;
      case 'park': return p.onPark ? (theme === 'day' ? '#3f9d6b' : '#4cb07c') : pal.plot;
      case 'plc': { const v = p.plc?.pct || 0; return v ? lerpHex(PLC_SHADE[theme][0], PLC_SHADE[theme][1], Math.min(1, v / Math.max(1, layout.plc?.rates?.cap || 15))) : pal.plot; }
      case 'area': return lerpHex(theme === 'day' ? '#d8c7a8' : '#6f5a40', theme === 'day' ? '#7a5b34' : '#d8b98a', mx > mn ? (p.area - mn) / (mx - mn) : 0.5);
      default: return TYPE_COLORS[theme][(ti.get(p.typeId) ?? 0) % TYPE_COLORS[theme].length];
    }
  };
}
export function legendFor(layout, mode, theme) {
  const pal = PAL[theme];
  if (mode === 'facing') { const used = new Set(layout.plots.map((p) => p.facing)); return FACINGS.filter((f) => used.has(f)).map((f) => ({ color: FACING_COLORS[f], label: f })); }
  if (mode === 'corner') return [{ color: pal.accent, label: 'Corner plot' }, { color: pal.plot, label: 'Regular' }];
  if (mode === 'park') return [{ color: theme === 'day' ? '#3f9d6b' : '#4cb07c', label: 'Faces a park' }, { color: pal.plot, label: 'Other' }];
  if (mode === 'plc') return [...new Set(layout.plots.map((p) => p.plc?.pct || 0))].sort((a, b) => a - b).map((v) => ({ color: v ? lerpHex(PLC_SHADE[theme][0], PLC_SHADE[theme][1], Math.min(1, v / Math.max(1, layout.plc?.rates?.cap || 15))) : pal.plot, label: v ? `+${v}%` : 'Base rate' }));
  if (mode === 'area') return [{ color: lerpHex('#d8c7a8', '#7a5b34', 0), label: 'Smaller' }, { color: lerpHex('#d8c7a8', '#7a5b34', 1), label: 'Larger' }];
  const ti = typeIndex(layout); const lab = typeLabels(layout);
  return [...ti.entries()].map(([id, i]) => ({ color: TYPE_COLORS[theme][i % TYPE_COLORS[theme].length], label: lab.get(id) || id }));
}
/** Outside roads found around the site (layout.site.context.roads = [{path:[[x,y]..], width, layer}]), metres, same frame as the plan. */
export const contextRoads = (layout) => (layout?.site?.context?.roads || []).filter((r) => r && Array.isArray(r.path) && r.path.length >= 2 && r.path.every((p) => isFinite(p[0]) && isFinite(p[1])));
const CONTEXT_PAD = 45; // metres of outside road that the fit may add beyond the site's bounding box
export const layoutBounds = (layout, margin = 0.06) => {
  if (!layout.site?.outer?.length) return { minx: 0, miny: 0, maxx: 100, maxy: 100, w: 100, h: 100 }; // no site yet
  const b = bbox([layout.site.outer]); const m = Math.max(b.w, b.h) * margin;
  let minx = b.minx, miny = b.miny, maxx = b.maxx, maxy = b.maxy;
  for (const r of contextRoads(layout)) for (const p of r.path) { // roads reach at most CONTEXT_PAD m past the site, so the plan stays zoomed on the site
    minx = Math.min(minx, Math.max(p[0], b.minx - CONTEXT_PAD)); maxx = Math.max(maxx, Math.min(p[0], b.maxx + CONTEXT_PAD));
    miny = Math.min(miny, Math.max(p[1], b.miny - CONTEXT_PAD)); maxy = Math.max(maxy, Math.min(p[1], b.maxy + CONTEXT_PAD));
  }
  return { minx: minx - m, miny: miny - m, maxx: maxx + m, maxy: maxy + m, w: maxx - minx + 2 * m, h: maxy - miny + 2 * m };
};
/** Muted asphalt bands + dashed centre line for the outside roads (drawn under the site, so only the outside part shows). */
function contextRoadsSvg(layout, pal, o) {
  const roads = contextRoads(layout); if (!roads.length) return '';
  const g = [], lab = [], detail = o.detail !== false && o.labels !== false;
  for (const r of roads) {
    const d = 'M' + r.path.map(P2).join('L'), w = Math.max(3, +r.width || 12);
    g.push(`<path d="${d}" fill="none" stroke="${pal.road}" stroke-opacity=".34" stroke-width="${r2(w)}" stroke-linejoin="round" stroke-linecap="butt"/>`);
    g.push(`<path d="${d}" fill="none" stroke="${pal.ink}" stroke-opacity=".38" stroke-width="1" stroke-dasharray="7 5" vector-effect="non-scaling-stroke"/>`);
    if (detail) { // label at the middle of the road, rotated along it and kept upright
      let tot = 0; const seg = []; for (let i = 1; i < r.path.length; i++) { const l = Math.hypot(r.path[i][0] - r.path[i - 1][0], r.path[i][1] - r.path[i - 1][1]); seg.push(l); tot += l; }
      let acc = 0, i = 0; while (i < seg.length - 1 && acc + seg[i] < tot / 2) { acc += seg[i]; i++; }
      const a = r.path[i], b = r.path[i + 1], t = seg[i] ? Math.min(1, Math.max(0, (tot / 2 - acc) / seg[i])) : 0;
      const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t; let ang = (-Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI; if (ang > 90) ang -= 180; if (ang < -90) ang += 180;
      lab.push(`<text transform="translate(${r2(x)} ${r2(-y)}) rotate(${r2(ang)})">Outside road ${fmtLen(w, getUnits().len === 'ft' ? 0 : 1)}</text>`);
    }
  }
  if (lab.length) g.push(`<g class="lbl-ctx" fill="${pal.text}" fill-opacity=".8" style="font-size:calc(${o.fsAm ?? 'var(--fs-am, 3)'} * 1px)" font-weight="600" text-anchor="middle" dominant-baseline="middle" paint-order="stroke" stroke="${pal.bg}" stroke-width="3" stroke-linejoin="round" pointer-events="none">${lab.join('')}</g>`);
  return `<g class="ctx-roads">${g.join('')}</g>`;
}
export const viewBoxOf = (b) => `${r2(b.minx)} ${r2(-b.maxy)} ${r2(b.w)} ${r2(b.h)}`;

/** Build inner SVG markup. o: { theme, colorMode, detail, hiddenLabels, brief } */
export function buildPlanInner(layout, o = {}) {
  const theme = o.theme || 'day', pal = PAL[theme], mode = o.colorMode || 'type', detail = o.detail !== false;
  const colorOf = plotColorFn(layout, mode, theme);
  const out = [];
  const outer = layout.site.outer;
  out.push(contextRoadsSvg(layout, pal, { ...o, detail }));
  out.push(`<path d="${ringPath(outer)}${(layout.site.holes || []).map(ringPath).join('')}" fill="${pal.site}" fill-rule="evenodd" stroke="none"/>`);
  // greens
  const gB = layout.greens.filter((g) => g.kind === 'buffer'), gL = layout.greens.filter((g) => g.kind === 'leftover'), gO = layout.greens.filter((g) => g.kind !== 'buffer' && g.kind !== 'leftover');
  // A buffer is a setback and a leftover is unallocated land. Neither is a designed garden.
  for (const g of gB) out.push(`<path ${o.interactive ? `data-gid="${esc(g.id)}"` : ''} d="${polyPath(g.polygon)}" fill="${pal.buffer}" fill-rule="evenodd"/>`);
  for (const g of gL) out.push(`<path ${o.interactive ? `data-gid="${esc(g.id)}"` : ''} d="${polyPath(g.polygon)}" fill="${pal.leftover}" fill-rule="evenodd"/>`);
  for (const g of gO) out.push(`<path ${o.interactive ? `data-gid="${esc(g.id)}"` : ''} d="${polyPath(g.polygon)}" fill="${pal.green}" fill-rule="evenodd"/>`);
  // roads
  out.push(`<path d="${layout.roads.map((r) => polyPath(r.polygon)).join('')}" fill="${pal.road}" fill-rule="nonzero"/>`);
  if (o.interactive) for (const r of layout.roads) out.push(`<path data-road="${esc(r.id)}" d="${polyPath(r.polygon)}" fill="transparent" fill-rule="evenodd"/>`);   // each road can be tapped
  // amenities
  for (const a of layout.amenities) out.push(`<path ${o.interactive ? `data-am="${esc(a.id)}"` : ''} d="${polyPath(a.polygon)}" fill="${amenityFill(a.kind, theme)}" stroke="${pal.ink}" stroke-opacity="${a.partOf || a.whole ? 0 : .25}" stroke-width=".8" vector-effect="non-scaling-stroke"/>`);
  for (const a of layout.amenities) if (a.whole) out.push(`<path d="${polyPath(a.whole.polygon)}" fill="none" stroke="${pal.ink}" stroke-opacity=".25" stroke-width=".8" vector-effect="non-scaling-stroke" pointer-events="none"/>`); // a joined garden has one outline
  if (detail) { // trees in parks
    const trees = [];
    for (const a of layout.amenities) if (a.kind === 'park' || a.kind === 'kids') {
      const b = bbox([a.polygon.outer]); const step = Math.max(5, Math.sqrt(a.area / 36));
      for (let x = b.minx + step / 2, i = 0; x < b.maxx; x += step, i++) for (let y = b.miny + step / 2 + (i % 2) * step * 0.3, j = 0; y < b.maxy; y += step, j++) {
        const pt = [x + ((i * 7 + j * 3) % 5 - 2) * 0.35, y + ((i * 5 + j * 11) % 5 - 2) * 0.35];
        if (pointInRing(pt, a.polygon.outer)) trees.push(`<circle cx="${r2(pt[0])}" cy="${r2(-pt[1])}" r="${r2(step * 0.28)}"/>`);
      }
    }
    if (trees.length) out.push(`<g fill="${theme === 'night' ? '#8eae79' : '#4e7e36'}" fill-opacity=".7">${trees.join('')}</g>`);
  }
  // plots
  const plots = layout.plots.map((p) => `<path ${o.interactive ? `data-pid="${p.id}"` : ''} d="${ringPath(p.outer)}" fill="${colorOf(p)}"/>`).join('');
  out.push(`<g stroke="${pal.stroke}" stroke-width="${detail ? 0.8 : 0.4}" ${detail ? 'vector-effect="non-scaling-stroke"' : ''} stroke-linejoin="round">${plots}</g>`);
  if (detail) { // front-edge ticks
    out.push(`<path d="${layout.plots.map((p) => (p.frontEdge ? `M${P2(p.frontEdge[0])}L${P2(p.frontEdge[1])}` : '')).join('')}" fill="none" stroke="${pal.ink}" stroke-opacity=".55" stroke-width="1.6" vector-effect="non-scaling-stroke"/>`);
  }
  // road-side edges
  const rs = o.brief?.roadSideEdges || [];
  if (rs.length && o.brief?.site?.outer?.length === outer.length) {
    out.push(rs.map((i) => { const a = outer[i], b = outer[(i + 1) % outer.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, ox = dy / l * 9, oy = -dx / l * 9; return `<path d="M${P2(a)}L${P2(b)}L${P2([b[0] + ox, b[1] + oy])}L${P2([a[0] + ox, a[1] + oy])}Z" fill="${pal.road}" fill-opacity=".28"/>`; }).join(''));
    out.push(rs.map((i) => { const a = outer[i], b = outer[(i + 1) % outer.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, ox = dy / l * 9, oy = -dx / l * 9; return `<path d="M${P2(a)}L${P2(b)}L${P2([b[0] + ox, b[1] + oy])}L${P2([a[0] + ox, a[1] + oy])}Z" fill="${pal.road}" fill-opacity=".28"/>`; }).join(''));
    out.push(`<path d="${rs.map((i) => `M${P2(outer[i])}L${P2(outer[(i + 1) % outer.length])}`).join('')}" fill="none" stroke="${pal.road}" stroke-width="5" stroke-linecap="round" stroke-opacity=".7" vector-effect="non-scaling-stroke"/>`);
  }
  // boundary
  out.push(`<path d="${ringPath(outer)}${(layout.site.holes || []).map(ringPath).join('')}" fill="none" stroke="${pal.ink}" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`);
  // entry marker
  const en = layout.site.entry;
  if (en?.xy) out.push(entryMarker(en.xy, en.normal, pal, o.markerR || 4));
  for (const g of layout.site.gates || []) if (!g.primary) out.push(entryMarker(g.xy, g.normal, pal, o.markerR || 4));
  // labels
  if (o.labels !== false && detail) {
    const fsn = o.fsNum ?? 'var(--fs-num, 2.4)', fsd = o.fsDim ?? 'var(--fs-dim, 1.9)';
    const num = [], dim = [];
    for (const p of layout.plots) {
      const c = centroid(p.outer);
      num.push(`<text x="${r2(c[0])}" y="${r2(-c[1] + 0.2)}">${p.id.replace(/^P-0*/, '')}</text>`);
      dim.push(`<text x="${r2(c[0])}" y="${r2(-c[1] + (o.interactive ? 0 : o.dimDy ?? 2.6))}"${o.interactive ? ' dy="1.5em"' : ''}>${fmtLenShort(p.w)}×${fmtLenShort(p.d)}</text>`);
    }
    out.push(`<g class="lbl-num" fill="${pal.text}" style="font-size:calc(${fsn} * 1px)" text-anchor="middle" dominant-baseline="middle" font-weight="600" pointer-events="none">${num.join('')}</g>`);
    out.push(`<g class="lbl-dim" fill="${pal.text}" fill-opacity=".75" style="font-size:calc(${fsd} * 1px)" text-anchor="middle" dominant-baseline="middle" pointer-events="none">${dim.join('')}</g>`);
    // labels of amenities that stand close together are moved apart (up or down) so no two overlap
    const fsA = Number(o.fsAm) || o.fsRoom || 3, boxes = [], am = layout.amenities.filter((a) => !a.partOf).sort((p, q) => (q.area || 0) - (p.area || 0)).map((a) => {
      const name = o.nameOf?.(a) || a.name, w = name.length * fsA * 0.78, h = fsA * 1.45; let x = a.anchor[0], y = -a.anchor[1];
      // free spot nearest to the anchor: first straight up / down, then slid sideways by the width of the label it would hit
      const free = (cx, cy) => !boxes.some((b) => Math.abs(b.x - cx) < (b.w + w) / 2 + fsA * 0.4 && Math.abs(b.y - cy) < h);
      if (o.interactive) { // on screen a name stays at its place: one that would cover another waits until the plan is zoomed in
        const fit = [0, h, -h].find((dy) => free(x, y + dy)); if (fit === undefined) return `<text class="later" x="${r2(x)}" y="${r2(y)}">${esc(name)}</text>`;
        y += fit; boxes.push({ x, y, w }); return `<text x="${r2(x)}" y="${r2(y)}">${esc(name)}</text>`;
      }
      search: for (let k = 0; k < 13; k++) { const dy = Math.ceil(k / 2) * h * (k % 2 ? 1 : -1); for (const dx of [0, w * 0.7, -w * 0.7, w * 1.4, -w * 1.4]) if (free(x + dx, y + dy)) { x += dx; y += dy; break search; } }
      boxes.push({ x, y, w }); return `<text x="${r2(x)}" y="${r2(y)}">${esc(name)}</text>`; }).join('');
    out.push(`<g class="lbl-am" fill="${pal.text}" style="font-size:calc(${o.fsAm ?? 'var(--fs-am, 3)'} * 1px)" font-weight="600" text-anchor="middle" dominant-baseline="middle" pointer-events="none">${am}</g>`);
    const ed = [];
    for (let i = 0; i < outer.length; i++) {
      const p = outer[i], q = outer[(i + 1) % outer.length], l = edgeLen(outer, i);
      if (l < 14) continue; // hide labels on tiny boundary segments
      ed.push(`<text x="${r2((p[0] + q[0]) / 2)}" y="${r2(-(p[1] + q[1]) / 2)}">${fmtLen(l, undefined, false)}</text>`);
    }
    out.push(`<g class="lbl-edge" fill="${pal.ink}" style="font-size:calc(${o.fsAm ?? 'var(--fs-am, 3)'} * 1px)" text-anchor="middle" dominant-baseline="middle" paint-order="stroke" stroke="${pal.site}" stroke-width="3" stroke-linejoin="round" pointer-events="none">${ed.join('')}</g>`);
  }
  return out.join('');
}
export function entryMarker(xy, n, pal, r = 4) {
  const [x, y] = xy; const ang = (-Math.atan2(n[1], n[0]) * 180) / Math.PI; // svg y flipped
  return `<g class="entry-mk" transform="translate(${r2(x)} ${r2(-y)}) rotate(${r2(ang)})"><circle r="${r}" fill="${pal.accent}" stroke="${pal.site}" stroke-width="1.4" vector-effect="non-scaling-stroke"/><path d="M${-r * 0.45} ${-r * 0.5}L${r * 0.6} 0L${-r * 0.45} ${r * 0.5}Z" fill="#fff"/></g>`;
}

/** Complete standalone SVG string. */
export function buildPlanSvg(layout, o = {}) {
  const theme = o.theme || 'day', pal = PAL[theme];
  const b = layoutBounds(layout, o.margin ?? 0.06);
  const W = o.width || 1200, H = Math.round((W * b.h) / b.w);
  const k = W / b.w; // px per metre
  const o2 = { ...o, fsNum: o.fsNum ?? 11 / k, fsDim: o.fsDim ?? 8.5 / k, fsAm: o.fsAm ?? 10 / k, dimDy: 9 / k, markerR: 7 / k };
  const hasLabels = o.labels === true;
  let inner = buildPlanInner(layout, { ...o2, labels: hasLabels, detail: o.detail !== false });
  let chrome = '';
  if (o.chrome) { // scale bar + north + legend
    const targetM = 100 / k, nice = [1, 2, 5, 10, 20, 50, 100, 200].reduce((a, v) => (Math.abs(v - targetM) < Math.abs(a - targetM) ? v : a), 10);
    const x0 = b.minx + b.w * 0.03, y0 = -b.miny - b.h * 0.04;
    chrome += `<g stroke="${pal.ink}" stroke-width="${1.5 / k}" fill="none"><path d="M${r2(x0)} ${r2(y0 - 3 / k)}V${r2(y0)}H${r2(x0 + nice)}V${r2(y0 - 3 / k)}"/></g><text x="${r2(x0)}" y="${r2(y0 - 7 / k)}" font-size="${11 / k}" fill="${pal.text}">${fmtLen(nice, 0)}</text>`;
    const nx = b.maxx - b.w * 0.05, ny = -b.maxy + b.h * 0.08;
    chrome += `<g transform="translate(${r2(nx)} ${r2(ny)}) rotate(${-(layout.site?.northDeg || 0)})"><path d="M0 ${-22 / k}L${7 / k} ${6 / k}L0 ${2 / k}L${-7 / k} ${6 / k}Z" fill="${pal.ink}"/><text y="${-27 / k}" text-anchor="middle" font-size="${12 / k}" font-weight="700" fill="${pal.text}">N</text></g>`;
    inner += chrome;
  }
  inner += o.over || '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBoxOf(b)}" width="${W}" height="${H}" font-family="Inter, system-ui, Segoe UI, sans-serif">${o.bg === false ? '' : `<rect x="${r2(b.minx)}" y="${r2(-b.maxy)}" width="${r2(b.w)}" height="${r2(b.h)}" fill="${pal.bg}"/>`}${inner}</svg>`;
}
