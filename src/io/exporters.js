// Layout exporters: CSV schedule, standalone SVG plan, GeoJSON, plain-text summary. Pure JS (Node + browser).
import {
  SQFT_PER_M2, SQYD_PER_M2, ACRE_M2, ringArea, ringCentroid, bboxOf, asPolygons, ensureCCW, ensureCW,
} from './geom.js';

const r2 = (v) => Math.round(v * 100) / 100;
const fmtInt = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const fmt1 = (n) => (Math.round(n * 10) / 10).toFixed(1);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function plotNumber(p, i) {
  const m = /^[A-Za-z]*[-_ ]?0*(\d+)$/.exec(String(p.id ?? ''));
  return m ? m[1] : String(p.id ?? i + 1);
}

// ------------------------------------------------------------------ CSV
export const CSV_COLUMNS = ['id', 'type', 'label', 'w_m', 'd_m', 'area_m2', 'area_sqft', 'area_sqyd', 'facing', 'corner', 'block', 'on_park'];
export const CSV_SIZE_COLUMN = 'size_vs_type_pct'; // appended only when opts.sizeVsType(plot) is given: actual area against the area of the chosen type, in % (+62 = 62 % larger)
export const CSV_SHAPE_COLUMNS = ['shape', 'sides_m']; // appended only when opts.sides is true: for a plot that is not a rectangle w_m / d_m are not its sides; sides_m lists the real ones, front first, joined by '|'
export const CSV_STATUS_COLUMN = 'status'; // appended only when opts.plotStatus(plot) is given (after size_vs_type_pct if that is present)

const csvCell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

/** Plot schedule. Columns: id,type,label,w_m,d_m,area_m2,area_sqft,area_sqyd,facing,corner,block,on_park [,size_vs_type_pct] [,status]. */
export function writeCSV(layout, opts = {}) {
  const eol = opts.eol || '\r\n';
  const stat = typeof opts.plotStatus === 'function' ? opts.plotStatus : null;
  const sz = typeof opts.sizeVsType === 'function' ? opts.sizeVsType : null;
  const sd = !!opts.sides;
  const plc = !!(layout?.plots || []).some((p) => p.plc); // prime location charges, when the layout has them
  const rows = [[...CSV_COLUMNS, ...(sz ? [CSV_SIZE_COLUMN] : []), ...(sd ? CSV_SHAPE_COLUMNS : []), ...(stat ? [CSV_STATUS_COLUMN] : []), ...(plc ? ['plc_pct', 'plc_for'] : [])].join(',')];
  for (const p of (layout && layout.plots) || []) {
    const area = p.area != null ? p.area : ringArea(p.outer || []);
    rows.push([
      p.id, p.typeId, p.label, r2(p.w ?? 0), r2(p.d ?? 0), r2(area), Math.round(area * SQFT_PER_M2 * 10) / 10, Math.round(area * SQYD_PER_M2 * 10) / 10,
      p.facing ?? '', p.corner ? 'yes' : 'no', p.block ?? '', p.onPark ? 'yes' : 'no', ...(sz ? [sz(p) ?? ''] : []), ...(sd ? [p.shape ?? '', (p.sides || []).join('|')] : []), ...(stat ? [stat(p) || 'available'] : []), ...(plc ? [p.plc?.pct ?? 0, (p.plc?.tags || []).join('+')] : []),
    ].map(csvCell).join(','));
  }
  return (opts.bom ? '﻿' : '') + rows.join(eol) + eol;
}

// ------------------------------------------------------------------ GeoJSON
function lonlat(origin) {
  if (!origin) return (p) => [r2e(p[0]), r2e(p[1])];
  const kLat = 110574, kLon = 111320 * Math.cos((origin.lat * Math.PI) / 180);
  return (p) => [+(origin.lon + p[0] / kLon).toFixed(8), +(origin.lat + p[1] / kLat).toFixed(8)];
}
const r2e = (v) => Math.round(v * 1000) / 1000;

/** GeoJSON FeatureCollection object (RFC 7946 winding: outer CCW, holes CW, closed rings).
 *  Coordinates are local metres unless opts.origin={lon,lat} is given (then approx WGS84). */
export function toGeoJSON(layout, opts = {}) {
  const L = layout || {};
  const conv = lonlat(opts.origin);
  const ringC = (r, ccw) => {
    const rr = (ccw ? ensureCCW(r) : ensureCW(r)).map(conv);
    rr.push(rr[0].slice());
    return rr;
  };
  const geom = (poly) => {
    const ps = asPolygons(poly);
    const coords = ps.map((p) => [ringC(p.outer, true), ...p.holes.map((h) => ringC(h, false))]);
    if (coords.length === 1) return { type: 'Polygon', coordinates: coords[0] };
    return { type: 'MultiPolygon', coordinates: coords };
  };
  const features = [];
  const add = (kind, poly, props) => {
    if (!asPolygons(poly).length) return;
    features.push({ type: 'Feature', id: props.id, properties: { kind, ...props }, geometry: geom(poly) });
  };
  if (L.site) add('site', { outer: L.site.outer, holes: L.site.holes }, { id: 'site', area: L.site.area ?? undefined, perimeter: L.site.perimeter ?? undefined });
  for (const r of L.roads || []) add('road', r.polygon, { id: r.id, roadKind: r.kind, width: r.width, length: r.length });
  for (const g of L.greens || []) add('green', g.polygon, { id: g.id, greenKind: g.kind, area: g.area });
  for (const a of L.amenities || []) add('amenity', a.polygon, { id: a.id, amenityKind: a.kind, name: a.name, area: a.area });
  for (const p of L.plots || []) {
    add('plot', { outer: p.outer }, {
      id: p.id, typeId: p.typeId, label: p.label, w: r2(p.w ?? 0), d: r2(p.d ?? 0), area: r2(p.area ?? ringArea(p.outer || [])),
      facing: p.facing, corner: !!p.corner, block: p.block, onPark: !!p.onPark, plcPct: p.plc?.pct ?? null,
    });
  }
  // Without opts.origin the coordinates are LOCAL site metres (x = east, y = north, no geographic position): RFC 7946 says GeoJSON is WGS84 lon/lat, so
  // the file says so itself: a legacy "crs" member (GDAL / QGIS read it as a named engineering CRS) plus a plain-text note. Pass opts.origin = {lon, lat}
  // to get approximate WGS84 instead (small-area equirectangular).
  const local = !opts.origin;
  return {
    type: 'FeatureCollection',
    name: L.name || L.id || 'layout',
    ...(local ? { crs: { type: 'name', properties: { name: 'local-metres' } } } : {}),
    properties: {
      units: local ? 'metres' : 'degrees', crs: local ? 'local planar metres, y = north' : 'WGS84 (approx)', layoutId: L.id, style: L.style,
      ...(local ? { note: 'LOCAL coordinates in metres (x east, y north) with no geographic position: not longitude / latitude, do not load as WGS84. Georeference by passing a site origin when exporting.' } : {}),
    },
    features,
  };
}

/** GeoJSON string. opts: {origin:{lon,lat}, pretty:boolean} */
export function writeGeoJSON(layout, opts = {}) {
  return JSON.stringify(toGeoJSON(layout, opts), null, opts.pretty ? 2 : 0);
}

// ------------------------------------------------------------------ SVG
export const PALETTE = {
  day: { bg: '#f6f6f4', plots: '#a98d6a', resC: '#bfa47e', road: '#8a8a86', green: '#7aac4e', buffer: '#5b8e40', amenity: '#dcc7a6', sport: '#5f907b', comm: '#c8a3c0', util: '#b3a7c9', site: '#ebebe6', stroke: '#6a6a64', text: '#2b2b28', sub: '#6d6d68', panel: '#ffffff' },
  night: { bg: '#090b0e', plots: '#8b6a48', resC: '#a18058', road: '#4a4e54', green: '#4f8447', buffer: '#3d6b3c', amenity: '#a08e72', sport: '#4c8574', comm: '#94708e', util: '#6f6788', site: '#12161b', stroke: '#8a929a', text: '#d9dde1', sub: '#8a929a', panel: '#0f1318' },
};

function amenityColour(kind, P) {
  switch (kind) {
    case 'sports': return P.sport;
    case 'commercial': return P.comm;
    case 'utility': case 'substation': return P.util;
    case 'park': case 'kids': return P.green;
    default: return P.amenity;
  }
}

const NICE = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];

/**
 * Standalone SVG plan (y flipped so north is up), legend, stats, scale bar and north arrow.
 * @param {object} layout
 * @param {{theme?:'day'|'night', labels?:boolean|'full', legend?:boolean, width?:number, title?:string}} [opts]
 *   labels: true = plot numbers + amenity names, 'full' = also plot areas, false = none.
 */
export function writeSVG(layout, opts = {}) {
  const o = { theme: 'day', labels: true, legend: true, width: 1400, title: null, ...opts };
  const P = PALETTE[o.theme === 'night' ? 'night' : 'day'];
  const L = layout || {};
  const site = L.site || {};
  const plots = L.plots || [];
  const roads = L.roads || [];
  const greens = L.greens || [];
  const amenities = L.amenities || [];
  const stats = L.stats || {};

  let pts = (site.outer || []).slice();
  if (!pts.length) {
    for (const p of plots) pts.push(...(p.outer || []));
    for (const r of roads) for (const q of asPolygons(r.polygon)) pts.push(...q.outer);
  }
  const bb = bboxOf(pts) || { minX: 0, minY: 0, maxX: 100, maxY: 100, w: 100, h: 100 };
  const W = Math.max(bb.w, 1), H = Math.max(bb.h, 1);
  const pad = 0.05 * Math.max(W, H);
  const planW = W + 2 * pad, planH = H + 2 * pad;
  const fs = Math.max(planW, planH) / 70; // base font size in plan metres
  const panelW = o.legend ? fs * 25 : 0;
  const sx = (x) => +(x - bb.minX + pad).toFixed(2);
  const sy = (y) => +(bb.maxY - y + pad).toFixed(2);
  const ringD = (r) => 'M' + r.map((p) => sx(p[0]) + ',' + sy(p[1])).join('L') + 'Z';
  const polyD = (poly) => asPolygons(poly).map((p) => [p.outer, ...p.holes].map(ringD).join('')).join('');

  const g = [];
  g.push(`<g id="site"><path d="${polyD({ outer: site.outer || [], holes: site.holes })}" fill="${P.site}" fill-rule="evenodd" stroke="${P.stroke}" stroke-width="${(fs * 0.12).toFixed(2)}" stroke-dasharray="${(fs * 0.6).toFixed(2)} ${(fs * 0.35).toFixed(2)}"/></g>`);
  g.push('<g id="greens">' + greens.filter((x) => x.kind !== 'buffer').map((x) => `<path d="${polyD(x.polygon)}" fill="${P.green}" fill-rule="evenodd"><title>${esc(x.id)} ${esc(x.kind)} ${r2(x.area ?? 0)} m2</title></path>`).join('') + '</g>');
  g.push('<g id="roads">' + roads.map((x) => `<path d="${polyD(x.polygon)}" fill="${P.road}" fill-rule="evenodd"><title>${esc(x.id)} ${esc(x.kind)} ${x.width ?? ''} m</title></path>`).join('') + '</g>');
  g.push('<g id="amenities">' + amenities.map((x) => `<path d="${polyD(x.polygon)}" fill="${amenityColour(x.kind, P)}" fill-rule="evenodd" stroke="${P.bg}" stroke-width="${(fs * 0.08).toFixed(2)}"><title>${esc(x.name || x.kind)} ${fmtInt(x.area ?? 0)} m2</title></path>`).join('') + '</g>');
  g.push(`<g id="plots" stroke="${P.bg}" stroke-width="${(fs * 0.08).toFixed(2)}">` + plots.map((p) => `<path id="${esc(p.id)}" d="${ringD(p.outer || [])}" fill="${p.corner ? P.resC : P.plots}"><title>${esc(p.id)} | ${esc(p.label)} | ${r2(p.area ?? 0)} m2 | ${esc(p.facing ?? '')}${p.corner ? ' | corner' : ''}</title></path>`).join('') + '</g>');

  if (o.labels) {
    const dims = plots.map((p) => Math.min(p.w || 0, p.d || 0)).filter((v) => v > 0).sort((a, b) => a - b);
    const md = dims.length ? dims[Math.floor(dims.length / 2)] : 9;
    const pf = Math.min(md * 0.34, fs * 1.1);
    g.push(`<g id="labels" fill="${o.theme === 'night' ? '#f3ece2' : '#fff'}" font-size="${pf.toFixed(2)}" text-anchor="middle" dominant-baseline="central" font-weight="600">` + plots.map((p, i) => {
      const c = ringCentroid(p.outer || []);
      const t = `<text x="${sx(c[0])}" y="${sy(c[1]) - (o.labels === 'full' ? pf * 0.45 : 0)}">${esc(plotNumber(p, i))}</text>`;
      const a = o.labels === 'full' ? `<text x="${sx(c[0])}" y="${(sy(c[1]) + pf * 0.7).toFixed(2)}" font-size="${(pf * 0.62).toFixed(2)}" font-weight="400">${fmtInt(p.area ?? 0)} m2</text>` : '';
      return t + a;
    }).join('') + '</g>');
    g.push(`<g id="amenity-labels" fill="${P.text}" font-size="${(fs * 0.8).toFixed(2)}" text-anchor="middle" dominant-baseline="central">` + amenities.map((a) => {
      const polys = asPolygons(a.polygon);
      const c = a.anchor || (polys[0] ? ringCentroid(polys[0].outer) : null);
      return c ? `<text x="${sx(c[0])}" y="${sy(c[1])}">${esc(a.name || a.kind)}</text>` : '';
    }).join('') + '</g>');
  }

  // ---- panel
  const panel = [];
  let totalH = planH;
  let totalW = planW;
  if (o.legend) {
    const px = planW; // panel x offset
    let y = fs * 2.4;
    const t = (txt, x, yy, size, weight = 400, fill = P.text, extra = '') => `<text x="${(x).toFixed(2)}" y="${yy.toFixed(2)}" font-size="${size.toFixed(2)}" font-weight="${weight}" fill="${fill}" ${extra}>${esc(txt)}</text>`;
    const mx = px + fs * 1.2;
    const title = o.title || [L.name, L.id && `(${L.id})`].filter(Boolean).join(' ') || 'Colony layout';
    panel.push(t(title, mx, y, fs * 1.25, 700));
    y += fs * 1.5;
    if (L.short) { panel.push(t(String(L.short).slice(0, 46), mx, y, fs * 0.8, 400, P.sub)); y += fs * 1.2; }
    // north arrow (top right of panel)
    {
      const ax = px + panelW - fs * 3, ay = fs * 3, s = fs * 1.8;
      panel.push(`<g id="north" transform="rotate(${-(L.site?.northDeg || 0)} ${ax} ${ay})"><path d="M${ax},${ay - s}L${ax + s * 0.38},${ay + s * 0.55}L${ax},${ay + s * 0.2}L${ax - s * 0.38},${ay + s * 0.55}Z" fill="${P.text}"/>` + t('N', ax, ay - s - fs * 0.35, fs * 1.1, 700, P.text, 'text-anchor="middle"') + '</g>');
    }
    y += fs * 0.8;
    const kinds = new Set(amenities.map((a) => a.kind));
    const entries = [['Residential plot', P.plots], ];
    if (plots.some((p) => p.corner)) entries.push(['Corner plot', P.resC]);
    entries.push(['Road', P.road]);
    if (greens.some((x) => x.kind !== 'buffer')) entries.push(['Green / open space', P.green]);
    if ([...kinds].some((k) => !['sports', 'commercial', 'utility', 'substation', 'park', 'kids'].includes(k))) entries.push(['Amenity', P.amenity]);
    if (kinds.has('park') || kinds.has('kids')) entries.push(['Park / kids play', P.green]);
    if (kinds.has('sports')) entries.push(['Sports', P.sport]);
    if (kinds.has('commercial')) entries.push(['Commercial', P.comm]);
    if (kinds.has('utility') || kinds.has('substation')) entries.push(['Utility', P.util]);
    const seen = new Set();
    for (const [name, col] of entries) {
      if (seen.has(name)) continue;
      seen.add(name);
      panel.push(`<rect x="${mx.toFixed(2)}" y="${(y - fs * 0.8).toFixed(2)}" width="${(fs * 1.4).toFixed(2)}" height="${(fs * 1.0).toFixed(2)}" fill="${col}" rx="${(fs * 0.15).toFixed(2)}"/>`);
      panel.push(t(name, mx + fs * 2, y, fs * 0.9));
      y += fs * 1.6;
    }
    y += fs * 0.8;
    const siteArea = stats.siteArea ?? site.area ?? ringArea(site.outer || []);
    const pct = stats.pct || {};
    const lines = [
      [`Site area`, `${fmtInt(siteArea)} m2 (${(siteArea / ACRE_M2).toFixed(2)} ac)`],
      [`Plots`, `${stats.plotCount ?? plots.length}  (${fmtInt((stats.plotArea ?? 0) * SQYD_PER_M2)} sq yd)`],
      [`Efficiency`, `${fmt1(stats.efficiency ?? 0)} %`],
      [`Corner plots`, `${stats.cornerPlots ?? plots.filter((p) => p.corner).length}`],
    ];
    if (pct.roads != null) lines.push([`Roads / Green / Amen.`, `${fmt1(pct.roads)} / ${fmt1(pct.green)} / ${fmt1(pct.amenities)} %`]);
    if (stats.roadLength != null) lines.push([`Road length`, `${fmtInt(stats.roadLength)} m`]);
    if (L.score && L.score.total != null) lines.push([`Score`, `${Math.round(L.score.total)} / 100`]);
    for (const [k, v] of lines) {
      panel.push(t(k, mx, y, fs * 0.82, 400, P.sub));
      panel.push(t(v, px + panelW - fs * 1.2, y, fs * 0.82, 600, P.text, 'text-anchor="end"'));
      y += fs * 1.35;
    }
    // scale bar
    y += fs * 1.2;
    let sb = NICE[0];
    for (const n of NICE) if (n <= (panelW - fs * 2.4) * 0.85) sb = n;
    const segs = 4, sw = sb / segs;
    for (let i = 0; i < segs; i++) panel.push(`<rect x="${(mx + i * sw).toFixed(2)}" y="${y.toFixed(2)}" width="${sw.toFixed(2)}" height="${(fs * 0.45).toFixed(2)}" fill="${i % 2 ? P.panel : P.text}" stroke="${P.text}" stroke-width="${(fs * 0.06).toFixed(2)}"/>`);
    panel.push(t('0', mx, y + fs * 1.5, fs * 0.75, 400, P.sub, 'text-anchor="middle"'));
    panel.push(t(`${sb / 2}`, mx + sb / 2, y + fs * 1.5, fs * 0.75, 400, P.sub, 'text-anchor="middle"'));
    panel.push(t(`${sb} m`, mx + sb, y + fs * 1.5, fs * 0.75, 400, P.sub, 'text-anchor="middle"'));
    y += fs * 3;
    totalW = planW + panelW;
    totalH = Math.max(planH, y + fs);
    panel.unshift(`<rect x="${px}" y="0" width="${panelW.toFixed(2)}" height="${totalH.toFixed(2)}" fill="${P.panel}"/>`);
  }

  const pxW = o.width, pxH = Math.round((o.width * totalH) / totalW);
  const f = (n) => +n.toFixed(2);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${pxW}" height="${pxH}" viewBox="0 0 ${f(totalW)} ${f(totalH)}" font-family="Inter, 'Segoe UI', Helvetica, Arial, sans-serif">`,
    `<title>${esc(o.title || L.name || 'Colony layout')}</title>`,
    `<rect width="${f(totalW)}" height="${f(totalH)}" fill="${P.bg}"/>`,
    ...g,
    ...panel,
    '</svg>',
  ].join('\n') + '\n';
}

// ------------------------------------------------------------------ plain-text summary
/** Human-readable multi-line summary of a layout. */
export function summaryText(layout) {
  const L = layout || {};
  const s = L.stats || {};
  const site = L.site || {};
  const siteArea = s.siteArea ?? site.area ?? ringArea(site.outer || []);
  const out = [];
  out.push(`${L.name || 'Layout'}${L.id ? ' [' + L.id + ']' : ''}${L.style ? ' - ' + L.style : ''}`);
  if (L.short) out.push(L.short);
  out.push('');
  out.push(`Site area     : ${fmtInt(siteArea)} sq m = ${(siteArea / ACRE_M2).toFixed(2)} acres = ${fmtInt(siteArea * SQFT_PER_M2)} sq ft = ${fmtInt(siteArea * SQYD_PER_M2)} sq yd`);
  const plots = L.plots || [];
  out.push(`Plots         : ${s.plotCount ?? plots.length} (avg ${fmt1((s.avgPlotArea ?? 0))} sq m, min ${fmt1(s.minPlot ?? 0)}, max ${fmt1(s.maxPlot ?? 0)}); corner plots ${s.cornerPlots ?? plots.filter((p) => p.corner).length}`);
  for (const t of s.byType || []) out.push(`  Type ${t.typeId} ${t.label}: ${t.achieved}${t.requested != null ? ' / ' + t.requested + ' requested' : ''}  (${fmtInt(t.area ?? 0)} sq m)`);
  if (s.pct) out.push(`Land use      : plots ${fmt1(s.pct.plots)}%  roads ${fmt1(s.pct.roads)}%  amenities ${fmt1(s.pct.amenities)}%  green ${fmt1(s.pct.green)}%`);
  if (s.efficiency != null) out.push(`Efficiency    : ${fmt1(s.efficiency)}% saleable plot area`);
  if (s.roadLength != null) out.push(`Roads         : ${fmtInt(s.roadLength)} m total length, ${s.blocks ?? '-'} blocks`);
  const am = L.amenities || [];
  if (am.length) out.push(`Amenities     : ${am.map((a) => `${a.name || a.kind} (${fmtInt(a.area ?? 0)} sq m)`).join(', ')}`);
  if (L.score) {
    out.push(`Score         : ${Math.round(L.score.total)}/100` + (L.score.parts ? '  [' + Object.entries(L.score.parts).map(([k, v]) => `${k} ${typeof v === 'number' ? Math.round(v) : v}`).join(', ') + ']' : ''));
  }
  if (L.logic) { out.push(''); out.push(L.logic); }
  if (L.moves && L.moves.length) { out.push(''); for (const m of L.moves) out.push(' - ' + m); }
  if (L.tradeoff) { out.push(''); out.push('Trade-off: ' + L.tradeoff); }
  if (L.warnings && L.warnings.length) { out.push(''); out.push('Warnings:'); for (const w of L.warnings) out.push(' ! ' + w); }
  return out.join('\n') + '\n';
}
