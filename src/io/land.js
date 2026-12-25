// Which outline in a drawing is the land. It is found by what lies inside it: the land goes round (nearly) everything that is planned, one block of plots does not, and a sheet frame goes round the notes and the outside roads as well.
// Layer names only decide between outlines that pass this test, so a drawing with other names, or a boundary drawn as a few open lines, is read the same way.
import { ringArea, pointInRing, dedupeRing, stitchChains, bboxOf, ringPerimeter } from './geom.js';
import { union, offset, strip } from '../engine/geometry.js';

const NAMED = /revenue|plot ?bound|site ?bound|^bound|survey|parcel|land ?bound|property/i;
const FRAME = /border|frame|sheet|title|viewport|vport|legend|logo|format/i;
const GAP = 0.04;          // a break in a boundary of up to 4 % of its length is a drafting slip, not an opening
const ENOUGH = 0.7;        // the land holds at least this share of what the fullest outline holds

const middle = (pts) => { const b = bboxOf(pts); return [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2]; };
const gapOf = (c) => Math.hypot(c[0][0] - c.at(-1)[0], c[0][1] - c.at(-1)[1]);
/** the biggest clean ring of a hand-closed line (its ends may cross each other a little); null when it is not one shape */
function clean(pts) {
  const r = dedupeRing(pts); if (r.length < 3) return null;
  // Clipper works on whole numbers: the ring is moved to the origin, and scaled when the drawing is in millimetres
  const b = bboxOf(r), k = Math.min(1, 5000 / Math.max(b.maxX - b.minX, b.maxY - b.minY, 1e-9));
  const parts = union([{ outer: r.map(([x, y]) => [(x - b.minX) * k, (y - b.minY) * k]), holes: [] }]).sort((p, q) => ringArea(q.outer) - ringArea(p.outer));
  if (!parts.length || ringArea(parts[0].outer) < 0.9 * parts.reduce((s, p) => s + ringArea(p.outer), 0)) return null;
  return parts[0].outer.map(([x, y]) => [x / k + b.minX, y / k + b.minY]);
}
/** outlines made of open lines: the ends that meet are joined, then small gaps are bridged (nearest ends first) */
function chained(lines) {
  const out = [], byLayer = new Map();
  for (const l of lines) { if (!byLayer.has(l.layer)) byLayer.set(l.layer, []); byLayer.get(l.layer).push(l.pts); }
  for (const [layer, segs] of byLayer) {
    if (segs.length > 4000) continue;
    const b = bboxOf(segs.flat()), span = Math.max(b.maxX - b.minX, b.maxY - b.minY); if (!(span > 0)) continue;
    let ch = stitchChains(segs, span * 1e-4).map((c) => (c.pts || c)).filter((c) => ringPerimeter(c, false) > 0.15 * span).sort((p, q) => ringPerimeter(q, false) - ringPerimeter(p, false)).slice(0, 24);
    for (let joined = true; joined;) {
      joined = false; let best = null;
      for (let i = 0; i < ch.length; i++) for (let j = i + 1; j < ch.length; j++) for (const [x, y] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
        const p = x ? ch[i].at(-1) : ch[i][0], q = y ? ch[j].at(-1) : ch[j][0], d = Math.hypot(p[0] - q[0], p[1] - q[1]);
        if (d <= GAP / 2 * (ringPerimeter(ch[i], false) + ringPerimeter(ch[j], false)) && d < Math.min(gapOf(ch[i]), gapOf(ch[j])) && (!best || d < best.d)) best = { d, i, j, x, y };
      }
      if (best) { const a = best.x ? ch[best.i] : ch[best.i].slice().reverse(), c = best.y ? ch[best.j].slice().reverse() : ch[best.j]; ch = [...ch.filter((_, k) => k !== best.i && k !== best.j), [...a, ...c]]; joined = true; }
    }
    for (const c of ch) if (c.length > 2 && gapOf(c) <= GAP * ringPerimeter(c, false)) { const ring = clean(c); if (ring) out.push({ layer, ring, area: ringArea(ring), closed: true, joined: true }); }
  }
  return out;
}
/** what a net of lines shuts in: every line gets a little width, so ends that nearly meet do meet, and the closed-in pieces together are the outline. Loose ends (a road that runs on past the corner) and lines drawn twice do not matter. */
function shutIn(lines) {
  const segs = lines.length > 1500 ? lines.map((l) => [ringPerimeter(l.pts, false), l.pts]).sort((a, b) => b[0] - a[0]).slice(0, 1500).map((x) => x[1]) : lines.map((l) => l.pts);
  if (!segs.length) return [];
  const b = bboxOf(segs.flat()), span = Math.max(b.w, b.h); if (!(span > 0)) return [];
  const k = 1000 / span; let best = null;
  for (const w of [1.5, 5, 12]) {   // thousandths of the span; a wider line (a bigger gap closed) only counts when it shuts in clearly more
    const net = union(segs.flatMap((p) => { const q = dedupeRing(p.map(([x, y]) => [(x - b.minX) * k, (y - b.minY) * k]), 1e-3); return q.length > 1 ? strip(q, w) : []; }));
    const pieces = net.flatMap((q) => q.holes || []).filter((h) => ringArea(h) > w * w).map((h) => ({ outer: h.slice().reverse(), holes: [] })); if (!pieces.length) continue;
    const land = opened(union(offset(pieces, w / 2 + 0.05)), 6).sort((p, q) => ringArea(q.outer) - ringArea(p.outer))[0], area = land ? ringArea(land.outer) : 0;
    if (area > 2e4 && (!best || area > 1.3 * best.area)) best = { area, ring: land.outer };
  }
  if (!best) return [];
  const ring = straight(best.ring, 0.4).map(([x, y]) => [x / k + b.minX, y / k + b.minY]);
  return [{ layer: '', ring, area: ringArea(ring), closed: true, joined: true, net: true }];
}
/** closes slits and small notches narrower than 2·d, where a line is drawn twice side by side */
const opened = (polys, d) => offset(offset(polys.map((p) => ({ outer: p.outer, holes: [] })), d), -d);
/** leaves out corners that lie within `tol` of the line between their neighbours */
function straight(ring, tol) {
  let r = ring;
  for (let again = true; again && r.length > 4;) {
    again = false;
    for (let i = 0; i < r.length && r.length > 4; i++) {
      const a = r[(i + r.length - 1) % r.length], p = r[i], c = r[(i + 1) % r.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
      if (Math.abs((c[0] - a[0]) * (p[1] - a[1]) - (c[1] - a[1]) * (p[0] - a[0])) / l < tol) { r = r.filter((_, q) => q !== i); again = true; }
    }
    if (again) tol *= 0.5;   // a long gentle curve is not worn flat step by step
  }
  return r;
}
/** a rectangle standing square on the sheet */
const square = (r) => { const b = bboxOf(r); return ringArea(r) > 0.985 * (b.maxX - b.minX) * (b.maxY - b.minY); };

/**
 * The outlines that can be the land, best first; the others in the drawing are left out.
 * @param {{polygons:{layer:string,block?:string,ring:number[][],area:number,closed?:boolean}[], lines?:{layer:string,block?:string,pts:number[][]}[], texts?:{block?:string,xy:number[]}[]}} parsed
 */
export function findLand(parsed) {
  const spaces = new Map(), at = (k) => { const n = k || ''; if (!spaces.has(n)) spaces.set(n, { polys: [], lines: [], marks: [] }); return spaces.get(n); };
  const fill = (set, key) => {
    for (const p of set.polygons || []) if (p.closed !== false && p.area > 0) { const s = at(key ?? p.block); s.polys.push(p); s.marks.push(middle(p.ring)); }
    for (const l of set.lines || []) if (l.pts.length > 1) { const s = at(key ?? l.block); s.lines.push(l); s.marks.push(middle(l.pts)); }
    for (const t of set.texts || []) if (t.xy && isFinite(t.xy[0]) && isFinite(t.xy[1])) at(key ?? t.block).marks.push(t.xy);
  };
  fill(parsed); for (const k of [...spaces.keys()]) if (/^\*D/.test(k)) spaces.delete(k);   // the little pictures of the dimensions
  if (parsed.whole) fill(parsed.whole, WHOLE);
  const all = [], opens = (k) => k === WHOLE || (!parsed.whole && (!k || /^\*model/i.test(k)));   // the part one sees when the drawing opens
  for (const [block, s] of spaces) {
    const holds = (c) => { const b = bboxOf(c.ring); return s.marks.filter((m) => m[0] >= b.minX && m[0] <= b.maxX && m[1] >= b.minY && m[1] <= b.maxY && pointInRing(m, c.ring)).length; };
    const cands = [...s.polys, ...chained(s.lines)].sort((a, b) => b.area - a.area).slice(0, 60).map((c) => ({ ...c, block: c.block ?? block, own: c, holds: holds(c) }));
    // nothing drawn goes round most of it: the plots and roads themselves show where the land ends
    if (opens(block) && s.marks.length > 8 && !cands.some((c) => c.holds >= 0.6 * s.marks.length && (NAMED.test(c.layer) || !square(c.ring)))) for (const c of shutIn([...s.lines, ...s.polys.filter((p) => !FRAME.test(p.layer)).map((p) => ({ pts: [...p.ring, p.ring[0]] }))])) cands.push({ ...c, block, holds: holds(c) });
    if (!cands.length) continue;
    const isFrame = (c) => FRAME.test(c.layer) || (square(c.ring) && !NAMED.test(c.layer) && cands.some((o) => o !== c && !square(o.ring) && o.area < (o.net ? 0.6 : 0.9) * c.area && o.area > 0.05 * c.area && o.holds >= 0.5 * c.holds));
    const open = cands.filter((c) => !isFrame(c)), pool = open.length ? open : cands, most = Math.max(...pool.map((c) => c.holds));
    const good = pool.filter((c) => c.holds >= ENOUGH * most), drawn = good.filter((c) => !c.net);
    for (const c of drawn.length ? drawn : good) {   // an outline somebody drew comes before one worked out from the plots
      // an outline inside a placed block keeps the block's own position: its surroundings are drawn there too
      if (block !== WHOLE) all.push({ ...c, shown: opens(block) }); else if (c.own?.from) all.push({ ...c.own.from, holds: c.holds, shown: true }); else all.push({ ...c, whole: true, block: undefined, shown: true });
    }
  }
  const most = Math.max(1, ...all.map((c) => c.holds));
  // a named boundary first; then what is on screen when the drawing opens, before a detail kept in some unused block; then the outline that holds the most of the drawing (in tenths, so that near-equal ones are decided by their size)
  const seen = (c) => (c.shown && c.holds >= 0.1 * most ? 1 : 0);
  const byFill = (a, b) => seen(b) - seen(a) || Math.round(10 * b.holds / most) - Math.round(10 * a.holds / most) || b.area - a.area;
  all.sort(byFill); const lead = all[0];   // a name on a small piece (one plot, one hatch) says nothing about the land
  const name = (c) => (c.area < 0.25 * lead.area ? 0 : /revenue/i.test(c.layer) ? 2 : NAMED.test(c.layer) ? 1 : 0);
  return all.sort((a, b) => name(b) - name(a) || byFill(a, b));
}
const WHOLE = '(whole drawing)';
