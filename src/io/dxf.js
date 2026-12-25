// ASCII DXF reader (R12 .. 2018). Pure JS: runs in plain Node and in the browser (no fs / DOM).
//
//   parseDXF(textOrBytes, opts?) -> { units, bbox, layers, entities, polygons, texts, hints, ... }
//   decodeDXF(bytes)             -> string  (UTF-8 for R2007+, otherwise $DWGCODEPAGE / Windows-1252)
//
// Everything returned by parseDXF is in DRAWING UNITS (apply parsed.units.toMetres yourself, or use pickBoundary()).
import {
  signedArea, ringArea, ringPerimeter, ringCentroid, bboxOf, dedupeRing, dedupePath, stitchChains, polylineLength,
} from './geom.js';
import { cleanText, cleanMText } from './textscan.js';
import { UNIT_TABLE, resolveUnits, guessUnits } from './units.js';

export { UNIT_TABLE, resolveUnits, guessUnits } from './units.js';
export { cleanMText, cleanText } from './textscan.js';
export { pickBoundary, listCandidates } from './boundary.js';
export { extractRoughData } from './hints.js';
export { writeDXF } from './dxfwrite.js';

const DEG = Math.PI / 180;
const num = (v, d = 0) => {
  const x = parseFloat(v);
  return Number.isFinite(x) ? x : d;
};
const int = (v, d = 0) => {
  const x = parseInt(v, 10);
  return Number.isFinite(x) ? x : d;
};

// ------------------------------------------------------------------ decoding
const CODEPAGES = { ANSI_1250: 'windows-1250', ANSI_1251: 'windows-1251', ANSI_1252: 'windows-1252', ANSI_1253: 'windows-1253', ANSI_1254: 'windows-1254', ANSI_1255: 'windows-1255', ANSI_1256: 'windows-1256', ANSI_1257: 'windows-1257', ANSI_1258: 'windows-1258', ANSI_874: 'windows-874', ANSI_932: 'shift_jis', ANSI_936: 'gbk', ANSI_949: 'euc-kr', ANSI_950: 'big5' };

/** Decode DXF bytes (Uint8Array | ArrayBuffer | Buffer | string) to text. */
export function decodeDXF(input) {
  if (typeof input === 'string') return input;
  let u8;
  if (input instanceof Uint8Array) u8 = input;
  else if (input && input.buffer instanceof ArrayBuffer && typeof input.byteLength === 'number') u8 = new Uint8Array(input.buffer, input.byteOffset || 0, input.byteLength);
  else if (input instanceof ArrayBuffer) u8 = new Uint8Array(input);
  else return String(input ?? '');
  if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) return new TextDecoder('utf-8').decode(u8.subarray(3));
  if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(u8.subarray(2));
  const head = new TextDecoder('latin1').decode(u8.subarray(0, Math.min(u8.length, 16384)));
  const ver = /\$ACADVER\s*[\r\n]+\s*1\s*[\r\n]+\s*(AC\d+)/.exec(head);
  const cp = /\$DWGCODEPAGE\s*[\r\n]+\s*3\s*[\r\n]+\s*([A-Za-z0-9_]+)/.exec(head);
  const verNum = ver ? parseInt(ver[1].slice(2), 10) : 0;
  if (verNum >= 1021) return new TextDecoder('utf-8').decode(u8);
  let label = (cp && CODEPAGES[cp[1].toUpperCase()]) || 'windows-1252';
  try {
    return new TextDecoder(label).decode(u8);
  } catch {
    return new TextDecoder('latin1').decode(u8);
  }
}

// ------------------------------------------------------------------ tokenising
function tokenize(text) {
  const lines = text.split(/\r\n|\n|\r/);
  const n = lines.length;
  const recs = [];
  let cur = null;
  let i = 0;
  while (i < n) {
    const cl = lines[i];
    if (!/^\s*-?\d+\s*$/.test(cl)) { i++; continue; } // resync on garbage
    if (i + 1 >= n) break;
    const code = parseInt(cl, 10);
    const val = lines[i + 1];
    i += 2;
    if (code === 0) {
      cur = { type: val.trim().toUpperCase(), groups: [] };
      recs.push(cur);
    } else if (cur) cur.groups.push([code, val]);
  }
  return recs;
}

const firstOf = (groups) => {
  const m = {};
  for (let i = 0; i < groups.length; i++) {
    const c = groups[i][0];
    if (!(c in m)) m[c] = groups[i][1];
  }
  return m;
};

/** Group POLYLINE+VERTEX+SEQEND and INSERT+ATTRIB+SEQEND into composite items. */
function compose(recs) {
  const out = [];
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (r.type === 'POLYLINE') {
      const item = { type: 'POLYLINE', groups: r.groups, verts: [] };
      let j = i + 1;
      while (j < recs.length && recs[j].type === 'VERTEX') item.verts.push(recs[j++]);
      if (j < recs.length && recs[j].type === 'SEQEND') j++;
      i = j - 1;
      out.push(item);
    } else if (r.type === 'INSERT') {
      const item = { type: 'INSERT', groups: r.groups, attribs: [] };
      let j = i + 1;
      while (j < recs.length && recs[j].type === 'ATTRIB') item.attribs.push(recs[j++]);
      if (item.attribs.length && j < recs.length && recs[j].type === 'SEQEND') j++;
      i = j - 1;
      out.push(item);
    } else if (r.type === 'VERTEX' || r.type === 'SEQEND') {
      continue;
    } else out.push(r);
  }
  return out;
}

// ------------------------------------------------------------------ geometry helpers
function arcPoints(cx, cy, r, a0, a1, stepRad, ccw = true) {
  // a0,a1 radians. ccw: sweep a0 -> a1 increasing; else decreasing.
  let sweep = a1 - a0;
  if (ccw) { while (sweep <= 1e-12) sweep += 2 * Math.PI; while (sweep > 2 * Math.PI + 1e-9) sweep -= 2 * Math.PI; }
  else { sweep = -sweep; while (sweep <= 1e-12) sweep += 2 * Math.PI; while (sweep > 2 * Math.PI + 1e-9) sweep -= 2 * Math.PI; sweep = -sweep; }
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / stepRad));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (sweep * i) / n;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return { pts, full: Math.abs(Math.abs(sweep) - 2 * Math.PI) < 1e-6 };
}

/** Vertices [{x,y,b}] (+ closed) -> tessellated point list (bulge arcs expanded). */
export function tessellateBulges(verts, closed, stepRad = 3 * DEG) {
  const n = verts.length;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = verts[i];
    pts.push([a.x, a.y]);
    const last = i === n - 1;
    if (last && !closed) break;
    const b = verts[(i + 1) % n];
    const bulge = a.b || 0;
    if (Math.abs(bulge) < 1e-9) continue;
    const dx = b.x - a.x, dy = b.y - a.y, c = Math.hypot(dx, dy);
    if (c < 1e-12) continue;
    const theta = 4 * Math.atan(bulge); // signed included angle
    const off = c / 2 / Math.tan(theta / 2); // signed distance of centre from chord midpoint (left normal)
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const cx = mx + (-dy / c) * off, cy = my + (dx / c) * off;
    const r = Math.hypot(a.x - cx, a.y - cy);
    const a0 = Math.atan2(a.y - cy, a.x - cx);
    const steps = Math.max(2, Math.ceil(Math.abs(theta) / stepRad));
    for (let k = 1; k < steps; k++) {
      const ang = a0 + (theta * k) / steps;
      pts.push([cx + r * Math.cos(ang), cy + r * Math.sin(ang)]);
    }
  }
  return pts;
}

function evalBSpline(p, knots, ctrl, w, t) {
  const n = ctrl.length;
  let k = p;
  while (k < n - 1 && t >= knots[k + 1]) k++;
  const d = [];
  for (let j = 0; j <= p; j++) {
    const idx = j + k - p;
    const wt = w ? w[idx] : 1;
    d.push([ctrl[idx][0] * wt, ctrl[idx][1] * wt, wt]);
  }
  for (let r = 1; r <= p; r++) {
    for (let j = p; j >= r; j--) {
      const i = j + k - p;
      const den = knots[i + p - r + 1] - knots[i];
      const a = den === 0 ? 0 : (t - knots[i]) / den;
      d[j] = [(1 - a) * d[j - 1][0] + a * d[j][0], (1 - a) * d[j - 1][1] + a * d[j][1], (1 - a) * d[j - 1][2] + a * d[j][2]];
    }
  }
  const q = d[p];
  return q[2] ? [q[0] / q[2], q[1] / q[2]] : [q[0], q[1]];
}

function catmullRom(fit, closed, sub = 8) {
  const n = fit.length;
  const out = [];
  const get = (i) => (closed ? fit[((i % n) + n) % n] : fit[Math.max(0, Math.min(n - 1, i))]);
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    for (let s = 0; s < sub; s++) {
      const t = s / sub, t2 = t * t, t3 = t2 * t;
      out.push([
        0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  if (!closed) out.push(fit[n - 1].slice());
  return out;
}

function splinePoints(groups) {
  let flags = 0, deg = 3;
  const knots = [], w = [], ctrl = [], fit = [];
  for (const [c, v] of groups) {
    switch (c) {
      case 70: flags = int(v); break;
      case 71: deg = int(v, 3); break;
      case 40: knots.push(num(v)); break;
      case 41: w.push(num(v, 1)); break;
      case 10: ctrl.push([num(v), 0]); break;
      case 20: if (ctrl.length) ctrl[ctrl.length - 1][1] = num(v); break;
      case 11: fit.push([num(v), 0]); break;
      case 21: if (fit.length) fit[fit.length - 1][1] = num(v); break;
      default: break;
    }
  }
  let closed = !!(flags & 1);
  let pts = null;
  if (ctrl.length >= 2 && deg >= 1 && knots.length === ctrl.length + deg + 1) {
    const rational = w.length === ctrl.length && (flags & 4) !== 0;
    const t0 = knots[deg], t1 = knots[ctrl.length];
    if (t1 > t0) {
      const m = Math.max(24, ctrl.length * 10);
      pts = [];
      for (let i = 0; i <= m; i++) pts.push(evalBSpline(deg, knots, ctrl, rational ? w : null, t0 + ((t1 - t0) * i) / m));
    }
  }
  if (!pts && fit.length >= 2) pts = catmullRom(fit, closed);
  if (!pts && ctrl.length >= 2) pts = ctrl.map((p) => p.slice());
  if (!pts) return null;
  if (pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-9) { closed = true; pts.pop(); }
  return { pts, closed };
}

// HATCH boundary loops -> arrays of points
function hatchLoops(groups, stepRad) {
  const n = groups.length;
  let i = 0;
  while (i < n && groups[i][0] !== 91) i++;
  if (i >= n) return [];
  const npaths = int(groups[i][1]);
  i++;
  const loops = [];
  for (let p = 0; p < npaths && i < n; p++) {
    while (i < n && groups[i][0] !== 92) i++;
    if (i >= n) break;
    const flag = int(groups[i][1]);
    i++;
    if (flag & 2) {
      let hasBulge = 0, nv = 0;
      while (i < n && groups[i][0] !== 10) {
        const c = groups[i][0];
        if (c === 72) hasBulge = int(groups[i][1]);
        else if (c === 93) nv = int(groups[i][1]);
        else if (c === 92 || c === 91) break;
        i++;
      }
      const verts = [];
      for (let v = 0; v < nv && i < n; v++) {
        if (groups[i][0] !== 10) break;
        const x = num(groups[i][1]);
        i++;
        let y = 0;
        if (i < n && groups[i][0] === 20) { y = num(groups[i][1]); i++; }
        let b = 0;
        if (hasBulge && i < n && groups[i][0] === 42) { b = num(groups[i][1]); i++; }
        verts.push({ x, y, b });
      }
      if (verts.length >= 2) loops.push(tessellateBulges(verts, true, stepRad));
    } else {
      while (i < n && groups[i][0] !== 93) i++;
      if (i >= n) break;
      const nedges = int(groups[i][1]);
      i++;
      const edges = [];
      for (let e = 0; e < nedges && i < n; e++) {
        while (i < n && groups[i][0] !== 72) i++;
        if (i >= n) break;
        const type = int(groups[i][1]);
        i++;
        const v = {};
        const lists = { 40: [], 10: [], 20: [] };
        while (i < n) {
          const c = groups[i][0];
          if (c === 72 || c === 92 || c === 75) break;
          if (c === 97 && type !== 4) break;
          if (c === 40 || c === 10 || c === 20) lists[c].push(num(groups[i][1]));
          if (!(c in v)) v[c] = groups[i][1];
          i++;
        }
        let pts = null;
        if (type === 1) pts = [[num(v[10]), num(v[20])], [num(v[11]), num(v[21])]];
        else if (type === 2) {
          const r = num(v[40]);
          if (r > 0) pts = arcPoints(num(v[10]), num(v[20]), r, num(v[50]) * DEG, num(v[51]) * DEG, stepRad, int(v[73], 1) !== 0).pts;
        } else if (type === 3) {
          const mx = num(v[11]), my = num(v[21]), ratio = num(v[40], 1);
          const cx = num(v[10]), cy = num(v[20]);
          const ccw = int(v[73], 1) !== 0;
          let t0 = num(v[50]) * DEG, t1 = num(v[51], 360) * DEG;
          let sweep = t1 - t0;
          if (ccw) { while (sweep <= 0) sweep += 2 * Math.PI; } else { while (sweep >= 0) sweep -= 2 * Math.PI; }
          const m = Math.max(8, Math.ceil(Math.abs(sweep) / stepRad));
          pts = [];
          for (let k = 0; k <= m; k++) {
            const t = t0 + (sweep * k) / m;
            pts.push([cx + Math.cos(t) * mx - Math.sin(t) * ratio * my, cy + Math.cos(t) * my + Math.sin(t) * ratio * mx]);
          }
        } else if (type === 4) {
          const cps = [];
          const xs = lists[10], ys = lists[20];
          for (let k = 0; k < Math.min(xs.length, ys.length); k++) cps.push([xs[k], ys[k]]);
          if (cps.length >= 2) pts = cps;
        }
        if (pts && pts.length >= 2) edges.push(pts);
      }
      if (edges.length) {
        let ring = edges[0].slice();
        for (let k = 1; k < edges.length; k++) {
          const e = edges[k];
          const end = ring[ring.length - 1];
          const dS = Math.hypot(e[0][0] - end[0], e[0][1] - end[1]);
          const dE = Math.hypot(e[e.length - 1][0] - end[0], e[e.length - 1][1] - end[1]);
          const seq = dE < dS ? e.slice().reverse() : e;
          for (let q = 1; q < seq.length; q++) ring.push(seq[q]);
        }
        loops.push(ring);
      }
    }
  }
  return loops;
}

// ------------------------------------------------------------------ entity conversion
function mirrorX(pts, ez) {
  if (ez < 0) for (const p of pts) p[0] = -p[0];
  return pts;
}

function convertItem(item, ctx, depth, out) {
  const type = item.type;
  const g = item.groups || [];
  const m = firstOf(g);
  const layer = (m[8] != null ? String(m[8]).trim() : '') || '0';
  const ez = m[230] != null ? num(m[230], 1) : 1;
  const step = ctx.stepRad;
  const poly = (pts, closed, extra) => {
    pts = pts.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (pts.length < 2) return;
    out.push({ kind: 'poly', type: (extra && extra.type) || type, layer, pts, closed: !!closed });
  };
  switch (type) {
    case 'LINE': {
      poly(mirrorX([[num(m[10]), num(m[20])], [num(m[11]), num(m[21])]], ez), false);
      break;
    }
    case 'LWPOLYLINE': {
      const verts = [];
      let flags = 0, cur = null;
      for (const [c, v] of g) {
        if (c === 70) flags = int(v);
        else if (c === 10) { cur = { x: num(v), y: 0, b: 0 }; verts.push(cur); }
        else if (c === 20 && cur) cur.y = num(v);
        else if (c === 42 && cur) cur.b = num(v);
      }
      if (verts.length >= 2) {
        const closed = !!(flags & 1);
        poly(mirrorX(tessellateBulges(verts, closed, step), ez), closed);
      }
      break;
    }
    case 'POLYLINE': {
      const flags = int(m[70]);
      if (flags & (16 | 64)) break; // 3D mesh / polyface mesh
      const verts = [];
      for (const vr of item.verts || []) {
        const vm = firstOf(vr.groups);
        const vf = int(vm[70]);
        if (vf & (16 | 128)) continue; // spline frame control / polyface
        verts.push({ x: num(vm[10]), y: num(vm[20]), b: num(vm[42]) });
      }
      if (verts.length >= 2) {
        const closed = !!(flags & 1);
        poly(mirrorX(tessellateBulges(verts, closed, step), ez), closed);
      }
      break;
    }
    case 'ARC': {
      const r = num(m[40]);
      if (!(r > 0)) break;
      const { pts } = arcPoints(num(m[10]), num(m[20]), r, num(m[50]) * DEG, num(m[51], 360) * DEG, step, true);
      poly(mirrorX(pts, ez), false);
      break;
    }
    case 'CIRCLE': {
      const r = num(m[40]);
      if (!(r > 0)) break;
      const { pts } = arcPoints(num(m[10]), num(m[20]), r, 0, 2 * Math.PI, Math.min(step, (2 * Math.PI) / 72), true);
      pts.pop();
      poly(mirrorX(pts, ez), true);
      break;
    }
    case 'ELLIPSE': {
      const cx = num(m[10]), cy = num(m[20]);
      const mx = num(m[11]), my = num(m[21]);
      const ratio = num(m[40], 1);
      let t0 = num(m[41], 0), t1 = num(m[42], 2 * Math.PI);
      let sweep = t1 - t0;
      while (sweep <= 1e-12) sweep += 2 * Math.PI;
      const full = Math.abs(sweep - 2 * Math.PI) < 1e-6 || sweep > 2 * Math.PI - 1e-6;
      if (full) sweep = 2 * Math.PI;
      const px = ez < 0 ? my : -my, py = ez < 0 ? -mx : mx; // minor-axis direction (unit ratio)
      const nseg = Math.max(12, Math.ceil(sweep / step));
      const pts = [];
      for (let i = 0; i <= nseg; i++) {
        const t = t0 + (sweep * i) / nseg;
        pts.push([cx + Math.cos(t) * mx + Math.sin(t) * ratio * px, cy + Math.cos(t) * my + Math.sin(t) * ratio * py]);
      }
      if (full) pts.pop();
      poly(pts, full);
      break;
    }
    case 'SPLINE': {
      const sp = splinePoints(g);
      if (sp) poly(sp.pts, sp.closed);
      break;
    }
    case 'HATCH': {
      for (const ring of hatchLoops(g, step)) poly(ring, true);
      break;
    }
    case 'TEXT':
    case 'ATTRIB': {
      const raw = m[1];
      if (raw == null) break;
      const text = cleanText(raw).trim();
      if (!text) break;
      const useAlign = (int(m[72]) !== 0 || int(m[73]) !== 0) && m[11] != null;
      const xy = useAlign ? [num(m[11]), num(m[21])] : [num(m[10]), num(m[20])];
      out.push({ kind: 'text', type, layer, text, xy: mirrorX([xy], ez)[0], height: num(m[40]), rotation: num(m[50]) });
      break;
    }
    case 'MTEXT': {
      let raw = '';
      for (const [c, v] of g) if (c === 3) raw += v;
      raw += m[1] != null ? m[1] : '';
      const text = cleanMText(raw);
      if (!text) break;
      let rot = num(m[50]);
      if (m[11] != null && m[50] == null) rot = Math.atan2(num(m[21]), num(m[11])) / DEG;
      out.push({ kind: 'text', type, layer, text, xy: mirrorX([[num(m[10]), num(m[20])]], ez)[0], height: num(m[40]), rotation: rot });
      break;
    }
    case 'INSERT': {
      if (depth >= ctx.maxInsertDepth) { ctx.warn('INSERT nesting too deep: ' + m[2]); break; }
      const name = m[2] != null ? String(m[2]).trim() : '';
      const blk = ctx.blocks.get(name);
      const tx0 = num(m[10]), ty0 = num(m[20]);
      // ATTRIB texts attached to the INSERT
      for (const ar of item.attribs || []) convertItem({ type: 'ATTRIB', groups: ar.groups }, ctx, depth + 1, out);
      if (!blk) { if (name && !name.startsWith('*')) ctx.warn('INSERT of unknown block ' + name); break; }
      if (!blk.cache) {
        blk.cache = [];
        for (const it of blk.items) {
          try { convertItem(it, ctx, depth + 1, blk.cache); } catch (e) { ctx.warn('block ' + name + ': ' + e.message); }
        }
      }
      const sx = m[41] != null ? num(m[41], 1) : 1;
      const sy = m[42] != null ? num(m[42], 1) : 1;
      const rot = num(m[50]) * DEG;
      const cols = Math.max(1, Math.min(int(m[70], 1), 200)), rows = Math.max(1, Math.min(int(m[71], 1), 200));
      const cs = num(m[44]), rs = num(m[45]);
      const cos = Math.cos(rot), sin = Math.sin(rot);
      const base = blk.base;
      let copies = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (++copies > 2000) break;
          const ox = cos * (c * cs) - sin * (r * rs), oy = sin * (c * cs) + cos * (r * rs);
          const T = (p) => {
            const lx = (p[0] - base[0]) * sx, ly = (p[1] - base[1]) * sy;
            const x = tx0 + cos * lx - sin * ly + ox, y = ty0 + sin * lx + cos * ly + oy;
            return [ez < 0 ? -x : x, y];
          };
          for (const e of blk.cache) {
            const l = e.layer === '0' ? layer : e.layer;
            if (e.kind === 'poly') out.push({ ...e, layer: l, pts: e.pts.map(T), fromBlock: name });
            else out.push({ ...e, layer: l, xy: T(e.xy), height: e.height * Math.abs(sy), rotation: e.rotation + rot / DEG, fromBlock: name });
          }
        }
      }
      break;
    }
    default:
      ctx.unknown[type] = (ctx.unknown[type] || 0) + 1;
  }
}

// ------------------------------------------------------------------ main entry
const emptyParsed = (warnings, extra = {}) => ({
  units: { ...UNIT_TABLE[6], guessed: true, source: 'default' },
  bbox: null, layers: [], entities: [], polygons: [], texts: [], blocks: [],
  hints: { version: null, codepage: null, insunits: null, measurement: null, unitsGuessed: true, warnings, unknownEntities: {}, entityCounts: {}, extMin: null, extMax: null, ...extra },
});

/**
 * Parse an ASCII DXF.
 * @param {string|Uint8Array|ArrayBuffer} input
 * @param {{units?:string|number, stitchTol?:number, arcStepDeg?:number, gapCloseRatio?:number}} [opts]
 *   units: override drawing units ('m','ft','mm',... or $INSUNITS code); stitchTol: endpoint tolerance in drawing units
 *   (default 1e-3); gapCloseRatio: close chains whose end gap is < ratio * chain length (default 0.005, 0 disables).
 * @returns {{units:{code,name,toMetres,guessed,source}, bbox:{minX,minY,maxX,maxY,w,h}|null,
 *   layers:{name,count}[], entities:object[], polygons:{layer,ring,closed,area,perimeter,bbox,centroid,source}[],
 *   texts:{layer,text,xy,height,rotation,type}[], blocks:string[], hints:object}}
 *   All coordinates / areas are in DRAWING UNITS. polygon.ring is CCW for closed polygons (no repeated last point).
 */
export function parseDXF(input, opts = {}) {
  const warnings = [];
  const warn = (w) => { if (warnings.length < 50) warnings.push(w); };
  let text;
  try { text = decodeDXF(input); } catch (e) { text = String(input ?? ''); warn('decode failed: ' + e.message); }
  if (!text || !text.trim()) { warn('empty input'); return emptyParsed(warnings); }
  if (/^AutoCAD Binary DXF/.test(text.slice(0, 40))) { warn('Binary DXF is not supported - re-save as ASCII DXF'); return emptyParsed(warnings, { binary: true }); }

  let recs;
  try { recs = tokenize(text); } catch (e) { warn('tokenize failed: ' + e.message); return emptyParsed(warnings); }

  // ---- sections
  const header = {};
  const layerTable = new Map();
  const blocks = new Map();
  const entRecs = [];
  let section = null, tableName = null, curBlock = null;
  for (const r of recs) {
    switch (r.type) {
      case 'SECTION': {
        const nm = r.groups.find((x) => x[0] === 2);
        section = nm ? nm[1].trim().toUpperCase() : null;
        if (section === 'HEADER') {
          let v = null;
          for (const [c, val] of r.groups) {
            if (c === 9) { v = String(val).trim(); header[v] = {}; }
            else if (v && !(c in header[v])) header[v][c] = val;
          }
        }
        break;
      }
      case 'ENDSEC': section = null; curBlock = null; break;
      case 'TABLE': { const nm = r.groups.find((x) => x[0] === 2); tableName = nm ? nm[1].trim().toUpperCase() : null; break; }
      case 'ENDTAB': tableName = null; break;
      default:
        if (section === 'TABLES') {
          if (tableName === 'LAYER' && r.type === 'LAYER') {
            const m = firstOf(r.groups);
            const name = (m[2] != null ? String(m[2]).trim() : '') || '0';
            const color = int(m[62], 7);
            layerTable.set(name, { name, color: Math.abs(color), off: color < 0, frozen: !!(int(m[70]) & 1) });
          }
        } else if (section === 'BLOCKS') {
          if (r.type === 'BLOCK') {
            const m = firstOf(r.groups);
            curBlock = { name: String(m[2] ?? m[3] ?? '').trim(), base: [num(m[10]), num(m[20])], recs: [], items: null, cache: null };
            blocks.set(curBlock.name, curBlock);
          } else if (r.type === 'ENDBLK') curBlock = null;
          else if (curBlock) curBlock.recs.push(r);
        } else if (section === 'ENTITIES') entRecs.push(r);
    }
  }
  if (!entRecs.length && !blocks.size && !recs.some((r) => r.type === 'SECTION')) warn('no DXF sections found - is this really a DXF file?');
  for (const b of blocks.values()) b.items = compose(b.recs);

  const hv = (name, code) => (header[name] ? header[name][code] : undefined);
  const insunits = hv('$INSUNITS', 70) != null ? int(hv('$INSUNITS', 70)) : null;
  const measurement = hv('$MEASUREMENT', 70) != null ? int(hv('$MEASUREMENT', 70)) : null;
  const version = hv('$ACADVER', 1) != null ? String(hv('$ACADVER', 1)).trim() : null;
  const codepage = hv('$DWGCODEPAGE', 3) != null ? String(hv('$DWGCODEPAGE', 3)).trim() : null;
  const ext = (n) => (header[n] && header[n][10] != null ? [num(header[n][10]), num(header[n][20])] : null);

  // ---- entities
  const ctx = {
    blocks, unknown: {}, warn, maxInsertDepth: 4,
    stepRad: (opts.arcStepDeg > 0 ? opts.arcStepDeg : 3) * DEG,
  };
  const entities = [];
  for (const item of compose(entRecs)) {
    try { convertItem(item, ctx, 0, entities); } catch (e) { warn(`${item.type}: ${e.message}`); }
  }

  // ---- bbox, tolerance
  const geomPts = [];
  const textPts = [];
  for (const e of entities) {
    if (e.kind === 'poly') for (const p of e.pts) geomPts.push(p);
    else if (Number.isFinite(e.xy[0]) && Number.isFinite(e.xy[1])) textPts.push(e.xy);
  }
  const bbox = bboxOf(geomPts.length ? geomPts : textPts);
  const maxAbs = bbox ? Math.max(Math.abs(bbox.minX), Math.abs(bbox.maxX), Math.abs(bbox.minY), Math.abs(bbox.maxY)) : 0;
  const tol = Math.max(opts.stitchTol ?? 1e-3, maxAbs * 1e-10);
  const gapRatio = opts.gapCloseRatio ?? 0.005;

  // ---- polygons
  const polygons = [];
  const seen = new Set();
  const addPoly = (layer, pts, closed, source, extra) => {
    let ring;
    if (closed) {
      ring = dedupeRing(pts, tol);
      if (ring.length < 3) return;
      const sa = signedArea(ring);
      if (Math.abs(sa) < 1e-12) return;
      if (sa < 0) ring.reverse();
      const area = Math.abs(sa);
      const c = ringCentroid(ring);
      const key = layer + '|' + area.toFixed(3) + '|' + c[0].toFixed(2) + '|' + c[1].toFixed(2) + '|' + ring.length;
      if (seen.has(key)) return;
      seen.add(key);
      polygons.push({ layer, ring, closed: true, area, perimeter: ringPerimeter(ring), bbox: bboxOf(ring), centroid: c, source, ...extra });
    } else {
      ring = dedupePath(pts, tol);
      if (ring.length < 3) return;
      const area = ringArea(ring);
      polygons.push({ layer, ring, closed: false, area, perimeter: polylineLength(ring), bbox: bboxOf(ring), centroid: ringCentroid(ring), source, ...extra });
    }
  };
  const segsByLayer = new Map();
  for (const e of entities) {
    if (e.kind !== 'poly') continue;
    let closed = e.closed;
    if (!closed && e.pts.length >= 4 && Math.hypot(e.pts[0][0] - e.pts[e.pts.length - 1][0], e.pts[0][1] - e.pts[e.pts.length - 1][1]) <= tol) closed = true;
    if (closed) addPoly(e.layer, e.pts, true, e.type);
    else if (e.pts.length >= 2) {
      let l = segsByLayer.get(e.layer);
      if (!l) segsByLayer.set(e.layer, (l = []));
      l.push(e.pts);
    }
  }
  for (const [layer, segs] of segsByLayer) {
    for (const ch of stitchChains(segs, tol)) {
      if (ch.closed) { if (ch.pts.length >= 3) addPoly(layer, ch.pts, true, 'stitched'); continue; }
      if (ch.pts.length >= 4 && gapRatio > 0 && ch.gap <= gapRatio * ch.length && ch.gap > tol) {
        addPoly(layer, ch.pts, true, 'stitched', { gapClosed: true, gap: ch.gap });
      } else if (ch.pts.length >= 3) addPoly(layer, ch.pts, false, 'chain');
    }
  }

  // ---- texts, layers
  const texts = entities
    .filter((e) => e.kind === 'text')
    .map((e) => ({ layer: e.layer, text: e.text, xy: e.xy, height: e.height, rotation: e.rotation, type: e.type }));
  const counts = new Map();
  const typeCounts = {};
  for (const e of entities) {
    counts.set(e.layer, (counts.get(e.layer) || 0) + 1);
    typeCounts[e.type] = (typeCounts[e.type] || 0) + 1;
  }
  const layers = [];
  for (const [name, info] of layerTable) layers.push({ name, count: counts.get(name) || 0, color: info.color, off: info.off, frozen: info.frozen });
  for (const [name, count] of counts) if (!layerTable.has(name)) layers.push({ name, count });

  const parsed = {
    units: null, bbox, layers, entities, polygons, texts, blocks: [...blocks.keys()],
    hints: {
      version, codepage, insunits, measurement, unitsGuessed: false, warnings, unknownEntities: ctx.unknown, entityCounts: typeCounts,
      extMin: ext('$EXTMIN'), extMax: ext('$EXTMAX'),
    },
  };

  // ---- units
  const forced = opts.units != null ? resolveUnits(opts.units) : null;
  if (forced) parsed.units = { ...forced, guessed: false, source: 'option' };
  else if (insunits && UNIT_TABLE[insunits]) parsed.units = { ...UNIT_TABLE[insunits], guessed: false, source: '$INSUNITS' };
  else {
    const gu = guessUnits(parsed);
    parsed.units = { code: gu.code, name: gu.name, toMetres: gu.toMetres, guessed: true, source: 'guess', reason: gu.reason, confidence: gu.confidence };
    parsed.hints.unitsGuessed = true;
  }
  return parsed;
}
