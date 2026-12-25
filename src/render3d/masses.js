// Simple low-poly 3D masses for amenities, by kind.
import * as THREE from 'three';
import { obb, fitRect, inPoly, distToPoly, innerRect } from './geom.js';
import { catalogueOf, looksLike } from '../engine/siting.js';
import { COURTS, SEAT, pickCourt, courtFootprint } from '../engine/courts.js';

export const PAD_H = { park: 0.14, sports: 0.2, default: 0.24 };
export const padHeight = kind => PAD_H[kind] ?? PAD_H.default;

const TOY = ['#e8590c', '#2f9e44', '#1971c2', '#f08c00', '#ae3ec9'].map(c => new THREE.Color(c));
const AWN = ['#e07a5f', '#81b29a', '#f2cc8f', '#6c8ebf', '#c8a3c0', '#e9c46a'].map(c => new THREE.Color(c));

const FREE = new Set(['park', 'plaza', 'rotary']); // these place every feature by their own shape test
/** how far (m) the things on this land would stand outside it, when laid out in `frame` */
function overhang(kind, am, ctx, frame) {
  let worst = 0; const poly = am.polygon;
  const test = (x, y, hx, hz, r) => { const c = Math.cos(r || 0), s = Math.sin(r || 0); for (const [p, q] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 0]]) { const w = [x + c * p * hx - s * q * hz, y + s * p * hx + c * q * hz]; if (!inPoly(w, poly)) worst = Math.max(worst, distToPoly(w, poly)); } };
  const b = { box: (g, m, x, y, y0, sx, sh, sz, r) => test(x, y, sx / 2, sz / 2, r), put: (g, m, x, y, yc, sx, sy, sz, r) => (g === ctx.G.box ? test(x, y, sx / 2, sz / 2, r) : test(x, y, sx * 0.7, sz * 0.7, r)) };
  drawMass(kind, am, { ...ctx, b, rnd: () => 0.5, keepouts: [] }, frame); return worst;
}
/** The things on an amenity stand inside its own land. A plain plot uses its whole box; on a bent, tapering or L-shaped piece, where that box reaches over
 *  the road or the plots beside it, everything is laid out in the largest rectangle that really fits in the piece. */
export function buildMass(kind, am, ctx) {
  if (kind === 'custom') kind = looksLike(am);
  let frame = null;
  if (!FREE.has(kind) && overhang(kind, am, ctx, null) > 0.6) frame = innerRect(am.polygon, 0.4);
  drawMass(kind, am, ctx, frame);
}

/** the middle and half length of what stands on this land, for a close look at it */
export function massFrame(am) { const kind = am.kind === 'custom' ? looksLike(am) : am.kind, box = obb(am.polygon.outer), f = FREE.has(kind) || inPoly(box.c, am.polygon) && box.a * box.b * 4 < am.area * 1.35 ? box : innerRect(am.polygon, 0.4) || box; return { c: f.c, a: Math.max(f.a, f.b) }; }

function drawMass(kind, am, ctx, frame) {
  const { b, G, M, rnd } = ctx;
  const poly = am.polygon, h0 = padHeight(kind);
  const o = frame || obb(poly.outer), u = o.u, v = o.v, rot = o.ang;
  const own = { kind: 'amenity', item: am };
  const P = (du, dv) => [o.c[0] + u[0] * du + v[0] * dv, o.c[1] + u[1] * du + v[1] * dv];
  const box = (mat, du, dv, y0, sx, sh, sz, color = null, r = rot) => { const [x, y] = P(du, dv); b.box(G.box, mat, x, y, y0, sx, sh, sz, r, color, own); };
  const put = (geo, mat, du, dv, yc, sx, sy, sz, color = null, r = rot) => { const [x, y] = P(du, dv); b.put(geo, mat, x, y, yc, sx, sy, sz, r, color, own); };
  const A = o.a, B = o.b;                    // half extents along u (long) / v
  const keep = (du, dv, hu, hv) => ctx.keepouts.push({ c: P(du, dv), u, v, hu, hv });
  const fit = (du, dv, hu, hv) => { const [x, y] = P(du, dv); const r = fitRect(poly, [x, y], u, v, hu, hv); return r; };

  switch (kind) {
    case 'clubhouse': {
      const [ha, hb] = fit(-A * 0.28, 0, Math.min(A * 0.55, 14), Math.min(B * 0.6, 8));
      const du = -A * 0.28;
      box(M.bldg, du, 0, h0, ha * 2, 7.4, hb * 2);
      box(M.roof, du, 0, h0 + 7.4, ha * 2 + 1.2, 0.45, hb * 2 + 1.2);
      box(M.glass, du, 0, h0 + 1.0, ha * 2 + 0.12, 2.1, hb * 2 + 0.12);
      box(M.glass, du, 0, h0 + 4.2, ha * 2 + 0.12, 2.1, hb * 2 + 0.12);
      box(M.bldg, du + ha * 0.2, -hb - 2.4, h0, ha * 0.9, 3.8, 4.8);          // entrance porch
      box(M.roof, du + ha * 0.2, -hb - 2.4, h0 + 3.8, ha * 0.9 + 0.8, 0.35, 5.6);
      // pool
      const pw = Math.min(A * 0.5, 14), pd = Math.min(B * 0.5, 6.5), pcx = A * 0.42;
      if (pcx - pw / 2 > du + ha) {
        box(M.gate, pcx, 0, h0, pw + 1.6, 0.35, pd + 1.6);
        box(M.water, pcx, 0, h0 + 0.2, pw, 0.3, pd);
        keep(pcx, 0, pw / 2 + 2, pd / 2 + 2);
      } else {
        box(M.gate, 0, B * 0.5 + 3, h0, 12, 0.35, 6.6); box(M.water, 0, B * 0.5 + 3, h0 + 0.2, 10.5, 0.3, 5.1);
      }
      keep(du, 0, ha + 2, hb + 2);
      // the land round it: a lawn on the free side, beds of trees along the edge, seats with shades by the pool
      const inn = (x, y, r) => [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]].every(([p, q]) => inPoly(P(x + p, y + q), poly)), lawnV = (hb + B) / 2, lawnH = (B - hb) / 2 - 1.2;
      if (lawnH > 1.5) { const lu = Math.min(A - 2, ha + 8); if ([[-1, -1], [1, -1], [-1, 1], [1, 1]].every(([p, q]) => inPoly(P(du * 0.5 + p * lu * 0.8, lawnV + q * lawnH), poly))) box(M.green || M.paving, du * 0.5, lawnV, h0, lu * 1.6, 0.12, lawnH * 2); }
      for (const side of [-1, 1]) for (let x = -A + 2.5; x <= A - 2.5; x += 6) { const y = side * (B - 2.2), r = 1.5; if (!inn(x, y, 2) || (side < 0 && Math.abs(x - du - ha * 0.2) < ha * 0.45 + 4) || (Math.abs(x - du) < ha + 2.5 && Math.abs(y) < hb + 2.5)) continue; put(G.cyl12, M.trunk || M.bldg, x, y, h0, 0.2, 2, 0.2); put(G.sphere, M.green || M.paving, x, y, h0 + 3, r, 1.7, r); }
      if (pcx - pw / 2 > du + ha) for (const side of [-1, 1]) for (const k of [-0.3, 0.3]) { const x = pcx + k * pw, y = side * (pd / 2 + 2.6); if (!inn(x, y, 1.6)) continue; put(G.cyl6, M.gate, x, y, h0 + 1.2, 0.08, 2.4, 0.08); put(G.cone8, M.roof, x, y, h0 + 2.6, 1.6, 0.7, 1.6); box(M.temple, x + 1.6, y, h0, 0.7, 0.4, 1.9); }
      break;
    }
    case 'temple': {
      const garden = 4 * A * B >= 650 && Math.min(A, B) >= 9; // a big temple plot is a temple garden, as in a sale plan: lawn, brick paths, the temple, a round fountain, a tree-pit sit-out, gate pillars, trees
      if (garden) {
        const BR = AWN[0].clone().set('#a8503a'), BR2 = AWN[0].clone().set('#c07a5a'), [ha, hb] = fit(0, 0, A, B), ux = ha - 1.2, vy = hb - 1.2;
        box(M.green || M.paving, 0, 0, h0, ha * 2, 0.1, hb * 2);
        const tw = Math.min(ux * 0.9, 13), tvx = -ux * 0.55, tvy = vy * 0.1; // the temple pavilion on the west side, on a brick plinth
        box(M.paving, tvx, tvy, h0 + 0.1, tw, 0.45, Math.min(vy * 0.55, 8), BR2);
        box(M.temple, tvx, tvy, h0 + 0.55, tw * 0.8, 3.4, Math.min(vy * 0.55, 8) * 0.7);
        put(G.prism, M.roof, tvx, tvy, h0 + 3.95 + 0.7, tw * 0.8 + 0.6, 1.4, Math.min(vy * 0.55, 8) * 0.7 + 0.6);
        box(M.temple, tvx - tw * 0.26, tvy, h0 + 0.55, tw * 0.22, 5.2, tw * 0.22); put(G.cone8, M.gold, tvx - tw * 0.26, tvy, h0 + 5.75 + 0.9, tw * 0.13, 1.8, tw * 0.13);
        const fx = 0, fy = -vy * 0.5, fr = Math.min(ux, vy) * 0.3; // round fountain
        const path = (du, dv, w, d) => box(M.paving, du, dv, h0 + 0.1, w, 0.06, d, BR);
        path((tvx + tw / 2 + 0) / 1 + (fx - (tvx + tw / 2)) / 2, tvy, Math.abs(fx - (tvx + tw / 2)) + 2.4, 2.4); // temple to the centre line
        path(fx, (tvy + fy) / 2, 2.4, Math.abs(tvy - fy) + 2.4);                                        // centre line down to the fountain
        path((fx + ha) / 2, fy, ha - fx, 2.4);                                                          // fountain to the east gate
        path(-ux * 0.15 + 1, (vy + tvy) / 2 + 0.5, 2.4, vy - tvy);                                       // north gate to the temple path
        put(G.cyl20, M.paving, fx, fy, h0 + 0.1, fr + 1.6, 0.07, fr + 1.6, BR); put(G.cyl20, M.curb, fx, fy, h0 + 0.17, fr, 0.4, fr); put(G.cyl20, M.water, fx, fy, h0 + 0.5, fr * 0.88, 0.1, fr * 0.88);
        put(G.cyl20, M.paving, fx, fy, h0 + 0.5, 0.7, 1.0, 0.7); put(G.cone8, M.water, fx, fy, h0 + 1.9, 0.35, 1.9, 0.35);
        const tx0 = ux * 0.62, ty0 = vy * 0.55; // tree-pit sit-out: a tree, a round bench and dotted brick arcs round it
        put(G.cyl20, M.curb, tx0, ty0, h0 + 0.1, 1.6, 0.45, 1.6); put(G.cyl12, M.trunk || M.bldg, tx0, ty0, h0 + 0.1, 0.25, 2.2, 0.25); put(G.sphere, M.green || M.paving, tx0, ty0, h0 + 3.4, 2.1, 1.8, 2.1);
        for (const rr of [3.2, 4.6, 6.0]) for (let k = 0; k < Math.round(rr * 4.2); k++) { const a = -2.3 + 4.6 * k / Math.round(rr * 4.2), px = tx0 + rr * Math.cos(a + 0.7), py = ty0 + rr * Math.sin(a + 0.7); if (Math.abs(px) < ux + 0.8 && Math.abs(py) < vy + 0.8) put(G.cyl6, M.paving, px, py, h0 + 0.1, 0.22, 0.08, 0.22, BR); }
        for (const [gx, gy] of [[ux * 0.5 + 1, -vy - 1.0], [fx - 1.0, -vy - 1.0], [-ux * 0.15 + 1 - 1.4, vy + 1.0], [-ux * 0.15 + 1 + 1.4, vy + 1.0]]) box(M.bldg, gx, gy, h0 + 0.1, 0.9, 2.4, 0.9); // gate pillars
        const tr = (du, dv, r = 1.5) => { put(G.cyl12, M.trunk || M.bldg, du, dv, h0 + 0.1, 0.2, 2.0, 0.2); put(G.sphere, M.green || M.paving, du, dv, h0 + 3.1, r, 1.7, r); };
        for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { tr(a * (ux - 0.5), b * (vy - 0.5), 1.9); tr(a * (ux - 3), b * (vy - 0.5), 1.4); tr(a * (ux - 0.5), b * (vy - 3), 1.4); }
        for (let du = -ux + 6; du < ux - 5; du += 5) { tr(du, vy - 0.4, 1.3); tr(du, -vy + 0.4, 1.3); }
        keep(0, 0, ha, hb);
        break;
      }
      const S = Math.min(A, B) * 1.55;
      const [ha] = fit(0, 0, S / 2, S / 2);
      const s = ha * 2;
      box(M.temple, 0, 0, h0, s, 0.7, s, null, rot);
      box(M.temple, 0, 0, h0 + 0.7, s * 0.86, 0.7, s * 0.86, null, rot);
      const mw = s * 0.62;
      box(M.temple, 0, -s * 0.06, h0 + 1.4, mw, 4.2, mw * 0.8);          // mandapa
      put(G.prism, M.roof, 0, -s * 0.06, h0 + 5.6 + 0.9, mw + 0.8, 1.8, mw * 0.8 + 0.8);
      const sw = s * 0.34;
      box(M.temple, 0, s * 0.2, h0 + 1.4, sw, 6.2, sw);                   // sanctum
      let y = h0 + 7.6, w = sw * 0.95;
      for (let i = 0; i < 6; i++) { box(M.temple, 0, s * 0.2, y, w, 1.5, w); y += 1.5; w *= 0.8; }
      put(G.cyl12, M.temple, 0, s * 0.2, y + 0.25, w * 0.7, 0.5, w * 0.7);
      put(G.sphere, M.gold, 0, s * 0.2, y + 0.85, 0.5, 0.6, 0.5);
      box(M.gold, 0, s * 0.2, y + 1.1, 0.08, 2.0, 0.08);
      keep(0, 0, s / 2 + 2, s / 2 + 2);
      break;
    }
    case 'commercial': {
      const depth = Math.min(B * 2 * 0.55, 13), n = Math.max(2, Math.min(9, Math.floor((A * 2) / 7.5)));
      const len = A * 2 * 0.94, wI = len / n, dv = -B * 0.2;
      for (let i = 0; i < n; i++) {
        const du = -len / 2 + wI * (i + 0.5), hgt = i % 3 === 1 ? 10.2 : 7.2;
        const [ha, hb] = fit(du, dv, wI / 2 - 0.15, depth / 2);
        box(M.bldg, du, dv, h0, ha * 2, hgt, hb * 2);
        box(M.roof, du, dv, h0 + hgt, ha * 2 + 0.3, 0.35, hb * 2 + 0.3);
        box(M.glass, du, dv + hb, h0 + 0.6, ha * 2 - 0.5, 2.4, 0.2, AWN[0].clone().set('#9db4c0'));
        box(M.toy, du, dv + hb + 0.9, h0 + 3.2, ha * 2 - 0.3, 0.25, 1.8, AWN[(i + Math.floor(rnd() * 3)) % AWN.length]);
        if (hgt > 8) box(M.glass, du, dv + hb, h0 + 4.4, ha * 2 - 0.5, 1.8, 0.2);
      }
      keep(0, dv, A, depth / 2 + 2);
      break;
    }
    case 'sports': { // a real, standard court drawn to scale (marked sizes from courts.js) with its run-off, a bench strip for waiting players and a shade shelter
      const c = COURTS.find(x => x.id === am.sport) || pickCourt(A * 2, B * 2), fp = courtFootprint(c);
      const long = A >= B ? 1 : 0; // the court's long side follows the land's long side (u is the long axis of the oriented box)
      const cy = -SEAT / 2 + 0.0;  // court centre, shifted so the bench strip sits on the +v side
      const L = (du, dv, sx, sz) => box(M.line, du, dv + cy, h0 + 0.09, sx, 0.04, sz), t = 0.1;
      const CL = Math.min(c.L, A * 2 - 0.5), CW = Math.min(c.W, B * 2 - SEAT - 0.5);
      const apron = c.id === 'pickleball' ? (M.courtBlue || M.courtSurf) : M.courtSurf; // the sale plan draws the pickleball court blue
      box(apron, 0, cy, h0, Math.min(CL + 2 * c.end, A * 2), 0.08, Math.min(CW + 2 * c.side, B * 2 - SEAT)); // playing surface incl. run-off
      L(0, CW / 2, CL, t); L(0, -CW / 2, CL, t); L(CL / 2, 0, t, CW); L(-CL / 2, 0, t, CW);
      if (c.id === 'basketball') {
        L(0, 0, t, CW); put(G.cyl20, M.line, 0, cy, h0 + 0.1, 1.8, 0.03, 1.8); put(G.cyl20, M.courtSurf, 0, cy, h0 + 0.12, 1.7, 0.03, 1.7);
        for (const sx of [-1, 1]) { L(sx * (CL / 2 - 2.9), 0, t, 4.9); L(sx * (CL / 2 - 1.45), 2.45, 2.9, t); L(sx * (CL / 2 - 1.45), -2.45, 2.9, t); box(M.gate, sx * (CL / 2 + 0.6), cy, h0, 0.14, 3.4, 0.14); box(M.line, sx * (CL / 2 + 0.2), cy, h0 + 3.1, 0.12, 0.9, 1.5); }
      } else if (c.id === 'tennis') {
        const sw = Math.min(8.23, CW); L(0, sw / 2, CL, t); L(0, -sw / 2, CL, t); L(6.4, 0, t, sw); L(-6.4, 0, t, sw); L(0, 0, 12.8, t);
        box(M.gate, 0, cy, h0, 0.05, 1.07, CW + 1.8); for (const sz of [-1, 1]) box(M.tankLeg, 0, sz * (CW / 2 + 0.9) + cy, h0, 0.12, 1.1, 0.12);
      } else if (c.id === 'volleyball') {
        L(3, 0, t, CW); L(-3, 0, t, CW); box(M.gate, 0, cy, h0, 0.05, 2.43, CW + 1); for (const sz of [-1, 1]) box(M.tankLeg, 0, sz * (CW / 2 + 0.5) + cy, h0, 0.12, 2.5, 0.12);
      } else if (c.id === 'pickleball') { // kitchen (non-volley) lines 2.13 m each side of the net, centre lines from the kitchen to the baseline, net 0.9 m
        L(2.13, 0, t, CW); L(-2.13, 0, t, CW); L(4.27, 0, CL / 2 - 2.13, t); L(-4.27, 0, CL / 2 - 2.13, t); box(M.gate, 0, cy, h0, 0.05, 0.9, CW + 0.4);
      } else { // badminton
        L(1.98, 0, t, CW); L(-1.98, 0, t, CW); L(0, 0, CL, t); L(0, CW / 2 - 0.46, CL, t); L(0, -CW / 2 + 0.46, CL, t); box(M.gate, 0, cy, h0, 0.05, 1.55, CW + 0.6);
      }
      // seating: two benches on the bench strip, and a small shade shelter at one end
      const by = (Math.min(CW + 2 * c.side, B * 2 - SEAT)) / 2 + cy + SEAT / 2 + 0.2;
      for (const bx of [-1, 1]) { box(M.tankLeg, bx * Math.min(CL * 0.28, A * 0.5), by, h0, 2.4, 0.45, 0.5); box(M.foot, bx * Math.min(CL * 0.28, A * 0.5), by + 0.35, h0 + 0.45, 2.4, 0.5, 0.1); }
      const sx = Math.min(A - 2.2, CL * 0.5 + 0.5);
      for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(M.tankLeg, sx + dx * 1.4, by + dz * 0.9, h0, 0.14, 2.6, 0.14);
      box(M.roof, sx, by, h0 + 2.6, 3.4, 0.14, 2.4);
      for (const [sxl, szl] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        box(M.lamp, sxl * (Math.min(CL + 2 * c.end, A * 2) / 2 - 0.4), szl * (Math.min(CW + 2 * c.side, B * 2 - SEAT) / 2) + cy, h0, 0.2, 7, 0.2);
        put(G.box, M.lampHead, sxl * (Math.min(CL + 2 * c.end, A * 2) / 2 - 0.4), szl * (Math.min(CW + 2 * c.side, B * 2 - SEAT) / 2) + cy, h0 + 7.1, 0.7, 0.25, 0.7);
      }
      keep(0, 0, A, B);
      break;
    }
    case 'kids': {
      const k = Math.min(A, B, 9); // play sets keep a real size on a big piece
      if (k < 3.2) { box(M.sand, 0, 0, h0, Math.min(A * 1.6, 5), 0.3, B * 1.5); break; } // too narrow for swings: a sand pit only
      box(M.sand, -k * 0.35, k * 0.1, h0, k * 0.55, 0.3, k * 0.55);
      // swing set
      const sx = Math.min(k * 0.3, A - 1.9), sz = k * 0.15;
      for (const d of [-1, 1]) { box(M.toy, sx + d * 1.6, sz + 0.5, h0, 0.12, 2.6, 0.12, TOY[1]); box(M.toy, sx + d * 1.6, sz - 0.5, h0, 0.12, 2.6, 0.12, TOY[1]); }
      box(M.toy, sx, sz, h0 + 2.5, 3.5, 0.14, 0.14, TOY[1]);
      for (const d of [-0.7, 0.7]) box(M.toy, sx + d, sz, h0 + 0.8, 0.5, 0.08, 0.4, TOY[0]);
      // slide
      const lx = -k * 0.1, lz = -Math.min(k * 0.45, B - 1.7);
      box(M.toy, lx, lz, h0, 1.1, 2.0, 1.1, TOY[2]);
      b.put(G.box, M.toy, ...P(lx + 1.8, lz), h0 + 1.0, 0.7, 0.1, 3.0, rot + 0, TOY[3], own);
      put(G.cone8, M.toy, lx, lz, h0 + 2.5, 0.9, 0.9, 0.9, TOY[0]);
      // seesaw
      const wx = Math.min(k * 0.45, A - 1.8);
      box(M.toy, wx, -k * 0.35, h0 + 0.5, 3.2, 0.12, 0.35, TOY[4]);
      box(M.toy, wx, -k * 0.35, h0, 0.25, 0.5, 0.35, TOY[0]);
      break;
    }
    case 'utility': {
      const s = Math.min(A, B);
      { const [ya, yb] = fit(0, 0, A - 0.8, B - 0.8); box(M.curb, 0, 0, h0, ya * 2, 0.05, yb * 2); } // the paved yard in a planted compound: never read as a piece of road
      const cx = -A * 0.35, r = Math.min(3.2, s * 0.26), legH = 11;
      for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(M.tankLeg, cx + dx * r * 0.7, dz * r * 0.7, h0, 0.45, legH, 0.45);
      box(M.tankLeg, cx, 0, h0 + legH * 0.45, r * 1.6, 0.25, r * 1.6);
      put(G.cyl20, M.tank, cx, 0, h0 + legH + 2, r, 4, r);
      put(G.cone, M.roof, cx, 0, h0 + legH + 4.7, r * 1.04, 1.4, r * 1.04);
      box(M.tankLeg, cx + r + 0.3, 0, h0, 0.12, legH + 4, 0.12);
      const [ha, hb] = fit(A * 0.3, 0, Math.min(A * 0.5, 6), Math.min(B * 0.5, 4));
      box(M.bldg, A * 0.3, 0, h0, ha * 2, 3.4, hb * 2);
      box(M.roof, A * 0.3, 0, h0 + 3.4, ha * 2 + 0.5, 0.3, hb * 2 + 0.5);
      const tr = Math.min(2.6, hb, (B - hb) / 2 - 0.3); if (tr > 0.8) put(G.cyl20, M.tank, A * 0.3, hb + tr + 0.3, h0 + 0.25, tr, 0.5, tr);
      keep(0, 0, A, B);
      break;
    }
    case 'substation': { // electrical substation: transformer bays under a steel gantry, a control room and an earthing yard
      const k = Math.min(A, B), tw = Math.min(3.2, k * 0.28), gz = Math.min(3.2, B * 0.6);
      { const [ya, yb] = fit(0, 0, A - 0.8, B - 0.8); box(M.curb, 0, 0, h0, ya * 2, 0.05, yb * 2); }
      for (const dx of [-1, 1]) {
        box(M.tank, dx * A * 0.42, -B * 0.25, h0, tw, 3.4, tw * 0.8);
        box(M.tankLeg, dx * A * 0.42, -B * 0.25, h0 + 3.4, tw + 0.3, 0.25, tw * 0.8 + 0.3);
        for (const ox of [-0.8, 0, 0.8]) box(M.gate, dx * A * 0.42 + ox * tw * 0.4, -B * 0.25, h0 + 3.65, 0.25, 1.1, 0.25);
      }
      for (const dz of [-1, 1]) for (const dx of [-1, 1]) box(M.tankLeg, dx * A * 0.75, B * 0.15 + dz * gz, h0, 0.3, 7, 0.3);
      for (const dz of [-1, 1]) box(M.tankLeg, 0, B * 0.15 + dz * gz, h0 + 6.7, A * 1.5, 0.25, 0.25);
      const cw = Math.min(A * 0.9, 7), cd = Math.min(B * 0.35, 4);
      box(M.bldg, 0, B * 0.62, h0, cw, 3.2, cd); box(M.roof, 0, B * 0.62, h0 + 3.2, cw + 0.5, 0.3, cd + 0.5);
      keep(0, 0, A, B);
      break;
    }
    case 'school': {
      const len = Math.min(A * 2 * 0.8, 60), th = Math.min(B * 2 * 0.3, 12);
      const [ha, hb] = fit(0, -B + th / 2 + 2, len / 2, th / 2);
      const dv = -B + hb + 2;
      const H = 10.5;
      box(M.bldg, 0, dv, h0, ha * 2, H, hb * 2);
      box(M.roof, 0, dv, h0 + H, ha * 2 + 0.6, 0.4, hb * 2 + 0.6);
      for (let f = 0; f < 3; f++) box(M.glass, 0, dv, h0 + 1.0 + f * 3.3, ha * 2 + 0.1, 1.6, hb * 2 + 0.1);
      const wl = Math.min(B * 2 * 0.62, 24), [wa, wb] = fit(-ha + hb, dv + hb + wl / 2, hb, wl / 2);
      box(M.bldg, -ha + wb, dv + hb + wa, h0, wb * 2, 7.2, wa * 2, null, rot + Math.PI / 2 * 0);
      box(M.roof, -ha + wb, dv + hb + wa, h0 + 7.2, wb * 2 + 0.6, 0.4, wa * 2 + 0.6);
      box(M.gate, ha * 0.4, B * 0.2, h0, 0.12, 8, 0.12);
      keep(0, dv, ha + 3, hb + 3);
      break;
    }
    case 'community': {
      const w = Math.min(A * 2 * 0.65, 24), d = Math.min(B * 2 * 0.55, 14);
      const [ha, hb] = fit(0, 0, w / 2, d / 2);
      box(M.bldg, 0, 0, h0, ha * 2, 5.2, hb * 2);
      put(G.prism, M.roof, 0, 0, h0 + 5.2 + 1.2, ha * 2 + 1.2, 2.4, hb * 2 + 1.2);
      box(M.glass, 0, -hb, h0 + 1, ha * 1.4, 2.4, 0.2);
      keep(0, 0, ha + 2, hb + 2);
      break;
    }
    case 'ews': {
      const rows = 3, d = Math.min(B * 2 * 0.22, 7);
      for (let i = 0; i < rows; i++) {
        const dv = (i - 1) * (B * 0.62);
        const [ha, hb] = fit(0, dv, A * 0.85, d / 2);
        box(M.bldg, 0, dv, h0, ha * 2, 6.2, hb * 2);
        put(G.prism, M.roof, 0, dv, h0 + 6.2 + 0.6, ha * 2 + 0.5, 1.2, hb * 2 + 0.5);
      }
      break;
    }
    case 'plaza': { // the main gate's two courts: paved, not lawn. visitor = guard office + visitor bays; feature = name wall, flag masts, planters, water feature
      const ins = (du, dv, hu, hv) => [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]].every(([p, q]) => inPoly(P(du + p * hu, dv + q * hv), poly));
      const accent = TOY[0], pave = new THREE.Color('#d9cdb8');
      if (am.role === 'visitor') {
        if (ins(-A + 3.2, 0, 2.4, 2.0)) { box(M.bldg, -A + 3.2, 0, h0, 4.4, 2.8, 3.6); box(M.roof, -A + 3.2, 0, h0 + 2.8, 5.2, 0.25, 4.4); box(M.toy, -A + 3.2, 0, h0 + 3.05, 5.2, 0.18, 4.4, accent); keep(-A + 3.2, 0, 3, 2.6); }
        const row = B - 3.0; // visitor bays along one long edge, 2.6 m wide each, 5 m deep
        for (let du = -A + 8; du <= A - 2; du += 2.6) {
          if (!ins(du, row, 1.3, 2.5)) continue;
          box(M.curb, du - 1.3, row, h0, 0.12, 0.04, 5.0);
          if (Math.abs(Math.round((du + A) / 2.6)) % 3 === 0) box(M.bldg, du, row, h0, 1.7, 1.25, 4.0, new THREE.Color('#e9e6df'));
        }
        if (ins(A - 1.0, row, 0.1, 2.5)) box(M.curb, A - 1.0, row, h0, 0.12, 0.04, 5.0); keep(0, row, A, 2.8);
      } else {
        const wl = Math.min(2 * A * 0.55, 15), wv = -B + 1.1; // the name wall stands on the edge farther from the road
        if (ins(0, wv, wl / 2, 0.5)) {
          box(M.wall, 0, wv, h0, wl, 1.7, 0.5); box(M.toy, 0, wv, h0 + 1.7, wl + 0.4, 0.25, 0.7, accent); box(M.toy, 0, wv + 0.28, h0 + 0.5, wl * 0.62, 0.8, 0.08, new THREE.Color('#fff7e6'));
          for (const e of [-1, 1]) box(M.gate, e * (wl / 2 + 0.2), wv, h0, 0.7, 2.4, 0.7);
          keep(0, wv, wl / 2 + 1, 1.2);
        }
        for (const e of [-1, 1]) { const mu = e * (A - 1.6); if (ins(mu, wv + 1.8, 0.4, 0.4)) { box(M.curb, mu, wv + 1.8, h0, 0.18, 7.5, 0.18); box(M.toy, mu + 0.45, wv + 1.8, h0 + 6.4, 0.9, 0.55, 0.05, e < 0 ? accent : new THREE.Color('#2f9e44')); } }
        const pr = Math.min(B * 0.3, 2.8);
        if (pr >= 1.6 && ins(0, 0.8, pr + 0.4, pr + 0.4)) { put(G.cyl20, M.gate, 0, 0.8, h0 + 0.12, pr + 0.5, 0.24, pr + 0.5); put(G.cyl20, M.water, 0, 0.8, h0 + 0.26, pr, 0.1, pr); put(G.cyl20, M.gate, 0, 0.8, h0 + 0.7, 0.35, 1.2, 0.35); keep(0, 0.8, pr + 1, pr + 1); }
        for (let du = -A + 2.2; du <= A - 2; du += 4.4) { if (Math.abs(du) < pr + 1.5 || !ins(du, B - 1.1, 1.0, 0.8)) continue; box(M.curb, du, B - 1.1, h0, 2.0, 0.45, 1.3); box(M.crown, du, B - 1.1, h0 + 0.45, 1.7, 0.12, 1.0, new THREE.Color('#8fb26a')); box(M.trunk, du, B - 1.1, h0 + 0.5, 0.25, 1.6, 0.25); put(G.sphere, M.crown, du, B - 1.1, h0 + 2.7, 1.6, 1.6, 1.6, new THREE.Color('#8fb26a')); }
      }
      break;
    }
    case 'custom': { // a developer's own amenity: an open, landscaped plot. A known name gets its own feature; any other name gets a lawn, a small pavilion, benches and trees
      const type = catalogueOf(am.name)?.type || null;
      const [ha, hb] = fit(0, 0, Math.max(2, A - 1.2), Math.max(2, B - 1.2));
      const tree = (x, z, r = 1.2) => { if (!inPoly(P(x, z), poly)) return; put(G.cyl20, M.trunk || M.bldg, x, z, h0 + 0.9, 0.18, 1.8, 0.18); put(G.sphere, M.green || M.paving, x, z, h0 + 2.6, r, 1.4, r); };
      const pavilion = (du, dv, s) => { box(M.paving, du, dv, h0, s * 2 + 0.6, 0.2, s * 2 + 0.6); for (const i of [-1, 1]) for (const j of [-1, 1]) box(M.bldg, du + i * s * 0.85, dv + j * s * 0.85, h0 + 0.2, 0.22, 2.7, 0.22); put(G.cone4, M.roof, du, dv, h0 + 3.5, s * 1.35, 1.3, s * 1.35, null, rot + Math.PI / 4); };
      const bench = (du, dv) => { if (inPoly(P(du, dv), poly)) box(M.bldg, du, dv, h0, 1.6, 0.45, 0.5); };
      if (type === 'pool' || type === 'water') {
        const [wa, wb] = fit(0, 0, ha * (type === 'pool' ? 0.72 : 0.8), hb * (type === 'pool' ? 0.62 : 0.75));
        box(M.paving, 0, 0, h0, wa * 2 + 2.4, 0.14, wb * 2 + 2.4); box(M.curb, 0, 0, h0 + 0.12, wa * 2 + 0.6, 0.16, wb * 2 + 0.6); box(type === 'pool' ? M.courtBlue || M.water : M.water, 0, 0, h0 + 0.2, wa * 2, 0.14, wb * 2);
        if (type === 'pool') for (let du = -wa + 1; du <= wa - 1; du += 2.4) for (const sg of [-1, 1]) if (hb - wb > 1.6) box(M.bldg, du, sg * (wb + 1.6), h0, 0.7, 0.3, 1.7);
      } else if (type === 'cafe' || type === 'clinic') {
        const w = Math.min(ha * 0.9, 6), d = Math.min(hb * 0.55, 4);
        box(M.bldg, -ha + w, 0, h0, w * 1.7, 3.4, d * 2); box(M.roof, -ha + w, 0, h0 + 3.4, w * 1.7 + 0.8, 0.3, d * 2 + 0.8); box(M.glass, -ha + w, 0, h0 + 0.9, w * 1.7 + 0.1, 1.6, d * 2 + 0.1);
        box(M.paving, w * 0.4, 0, h0, Math.max(2, ha * 2 - w * 2.2), 0.12, hb * 1.6);
        if (type === 'cafe') for (let du = -ha + w * 2.6; du <= ha - 1.4; du += 3.4) for (let dv = -hb + 1.8; dv <= hb - 1.6; dv += 3.4) { put(G.cyl20, M.bldg, du, dv, h0 + 1.1, 0.08, 2.2, 0.08); put(G.cone8, M.roof, du, dv, h0 + 2.2, 1.3, 0.55, 1.3); put(G.cyl20, M.curb, du, dv, h0 + 0.75, 0.55, 0.08, 0.55); }
      } else if (type === 'track') {
        const n = 56, ra = Math.max(3, ha - 1.4), rb = Math.max(2.5, hb - 1.4);
        for (let i = 0; i < n; i++) { const t = i / n * Math.PI * 2, t2 = (i + 1) / n * Math.PI * 2, x = ra * Math.cos(t), z = rb * Math.sin(t), x2 = ra * Math.cos(t2), z2 = rb * Math.sin(t2), [wx, wy] = P((x + x2) / 2, (z + z2) / 2), dx = x2 - x, dz = z2 - z;
          b.box(G.box, M.gate, wx, wy, h0, Math.hypot(dx, dz) + 0.5, 0.12, 2.2, rot + Math.atan2(dz, dx), null, own); }
        for (let du = -ha * 0.5; du <= ha * 0.5; du += 5) tree(du, 0, 1.3);
      } else if (type === 'amphi') {
        const R0 = Math.min(ha, hb * 1.6) * 0.95;
        box(M.paving, 0, -hb + Math.min(3, hb * 0.35), h0, R0, 0.6, Math.min(4, hb * 0.55));
        for (let k = 0; k < 6; k++) { const r = R0 * 0.34 + k * R0 * 0.12; for (let i = 0; i <= 26; i++) { const t = 0.12 * Math.PI + i / 26 * 0.76 * Math.PI, x = r * Math.cos(t), z = -hb + 2 + r * Math.sin(t) * Math.min(1, (hb * 1.9) / R0); const [wx, wy] = P(x, z); if (inPoly([wx, wy], poly)) b.box(G.box, k % 2 ? M.curb : M.paving, wx, wy, h0, r * 0.1 + 0.35, 0.25 + k * 0.28, 0.9, rot + t + Math.PI / 2, null, own); } }
      } else if (type === 'gym') {
        box(M.paving, 0, 0, h0, ha * 1.8, 0.14, hb * 1.8);
        for (let du = -ha * 0.7; du <= ha * 0.7; du += 3.2) for (let dv = -hb * 0.6; dv <= hb * 0.6; dv += 3.2) { for (const s of [-0.6, 0.6]) box(M.roof, du + s, dv, h0, 0.12, 1.5, 0.12); box(M.gold || M.bldg, du, dv, h0 + 1.45, 1.35, 0.1, 0.1); }
      } else if (type === 'yoga') {
        box(M.gate, 0, 0, h0, ha * 1.5, 0.3, hb * 1.5);
        for (let du = -ha * 0.55; du <= ha * 0.55; du += 1.8) for (let dv = -hb * 0.5; dv <= hb * 0.5; dv += 2.6) box(M.water, du, dv, h0 + 0.3, 0.7, 0.04, 1.8);
        for (let du = -ha + 1; du <= ha - 1; du += 3.4) { tree(du, -hb + 0.9); tree(du, hb - 0.9); }
      } else if (type === 'parking') {
        box(M.gate, 0, 0, h0, ha * 2, 0.1, hb * 2);
        for (let du = -ha + 0.4; du <= ha - 0.3; du += 2.7) for (const sg of [-1, 1]) box(M.paving, du, sg * (hb - 2.7), h0 + 0.1, 0.12, 0.04, 5);
      } else { // seating, garden and pet corner
        const s = Math.max(1.6, Math.min(ha, hb) * 0.28);
        box(M.foot, 0, 0, h0, ha * 2, 0.06, 1.6); box(M.foot, 0, 0, h0, 1.6, 0.06, hb * 2);
        pavilion(0, 0, s);
        for (const i of [-1, 1]) { bench(i * (s + 1.6), 1.4); bench(i * (s + 1.6), -1.4); }
        for (let du = -ha + 1; du <= ha - 0.8; du += 3.6) { tree(du, -hb + 0.9); tree(du, hb - 0.9); }
      }
      keep(0, 0, ha, hb);
      break;
    }
    case 'rotary': { // the island of a street circle: a kerb, a planted ring and a tiered fountain in the middle
      const r = Math.min(A, B);
      put(G.cyl20, M.curb, 0, 0, h0 + 0.05, r - 0.1, 0.35, r - 0.1); put(G.cyl20, M.crown, 0, 0, h0 + 0.35, r - 0.7, 0.12, r - 0.7);
      put(G.cyl20, M.paving, 0, 0, h0 + 0.4, r * 0.62, 0.2, r * 0.62); put(G.cyl20, M.water, 0, 0, h0 + 0.58, r * 0.55, 0.1, r * 0.55);
      put(G.cyl20, M.paving, 0, 0, h0 + 0.6, 0.8, 1.2, 0.8); put(G.cyl20, M.water, 0, 0, h0 + 1.75, 1.6, 0.12, 1.6); put(G.cone8, M.water, 0, 0, h0 + 3.1, 0.55, 2.6, 0.55);
      for (let k = 0; k < 8; k++) { const t = k * Math.PI / 4; put(G.sphere, M.crown, Math.cos(t) * (r - 1.3), Math.sin(t) * (r - 1.3), h0 + 0.9, 0.55, 0.55, 0.55); }
      break;
    }
    case 'park': {
      // every feature is kept INSIDE the park polygon (irregular parks used to get their pond/gazebo placed outside it)
      const rings = [poly.outer, ...(poly.holes || [])];
      const clear = (du, dv) => { const q = P(du, dv); if (!inPoly(q, poly)) return -1; let m = 1e9; for (const r of rings) for (let i = 0; i < r.length; i++) { const p1 = r[i], p2 = r[(i + 1) % r.length]; const ex = p2[0] - p1[0], ey = p2[1] - p1[1], l2 = ex * ex + ey * ey || 1; const t = Math.max(0, Math.min(1, ((q[0] - p1[0]) * ex + (q[1] - p1[1]) * ey) / l2)); m = Math.min(m, Math.hypot(q[0] - p1[0] - ex * t, q[1] - p1[1] - ey * t)); } return m; };
      // a plantation strip or a small park is just lawn and trees: no paths, fountain, pond, mounds or sit-outs (those belong to a real garden)
      if (/strip|plantation/i.test(am.name || '') || (am.area || 0) < 700 || Math.min(A, B) < 7) {
        const dvs = B < 3.4 ? [0] : []; if (!dvs.length) for (let dv = -B + 1.6; dv <= B - 1.4; dv += 4.4) dvs.push(dv);
        let k = 0;
        for (let du = -A + 1.8; du <= A - 1.6; du += 4.0) for (const dv of dvs) { k++; const j = ((k * 7) % 5) / 5 - 0.4, x = du + j * 1.2, z = dv + (((k * 11) % 5) / 5 - 0.4) * 1.0; if (clear(x, z) < 1.7) continue;
          const r = 1.2 + ((k * 3) % 4) * 0.22; put(G.cyl20, M.trunk || M.bldg, x, z, h0, 0.18, 1.8, 0.18);
          if (k % 4 === 0 && M.pine) put(G.cone8, M.pine, x, z, h0 + 2.6, r * 0.95, 3.4, r * 0.95); else put(G.sphere, M.green || M.paving, x, z, h0 + 2.7, r, 1.5, r); }
        break;
      }
      let cu = 0, cv = 0, cd = clear(0, 0);
      for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) { const d = clear(A * i / 4.5, B * j / 4.5); if (d > cd) { cd = d; cu = A * i / 4.5; cv = B * j / 4.5; } }
      if (cd < 1.8) break;
      const cvv0 = (c0, b0) => c0 + b0 * 0.62; // the channel line: no row tree is planted on it
      const pw = 2.2, charbagh = Math.min(A, B) >= 14 && A / B < 1.8 && cd >= 8; // a big, squarish garden becomes a charbagh: four lawns round a central fountain, water runnels along the paths
      for (let du = -A; du <= A; du += 2) if (clear(cu + du, cv) >= 1.3) box(M.foot, cu + du, cv, h0, 2.1, 0.05, pw);
      if (B > 8) for (let dv = -B; dv <= B; dv += 2) if (clear(cu, cv + dv) >= 1.3) box(M.foot, cu, cv + dv, h0, pw, 0.05, 2.1);
      keep(cu, cv, A, pw / 2 + 0.8); if (B > 8) keep(cu, cv, pw / 2 + 0.8, B);
      const pr = Math.min(B * 0.38, 7, cd * 0.7);
      if (pr >= 2.4 && charbagh) {
        put(G.cyl20, M.paving, cu, cv, h0 + 0.04, pr, 0.08, pr); put(G.cyl20, M.curb, cu, cv, h0 + 0.1, pr * 0.62, 0.4, pr * 0.62); put(G.cyl20, M.water, cu, cv, h0 + 0.3, pr * 0.55, 0.12, pr * 0.55);
        put(G.cyl20, M.paving, cu, cv, h0 + 0.3, 0.55, 1.1, 0.55); put(G.cone8, M.water, cu, cv, h0 + 1.4, 0.3, 1.8, 0.3); keep(cu, cv, pr + 1, pr + 1);
        for (const sg of [-1, 1]) for (let d = pr + 1.2; d <= A - 1.5; d += 2) { if (clear(cu + sg * d, cv) >= 1.3) { box(M.water, cu + sg * d, cv + 1.65, h0, 2, 0.1, 0.8); box(M.water, cu + sg * d, cv - 1.65, h0, 2, 0.1, 0.8); } }
        if (B > 8) for (const sg of [-1, 1]) for (let d = pr + 1.2; d <= B - 1.5; d += 2) { if (clear(cu, cv + sg * d) >= 1.3) { box(M.water, cu + 1.65, cv + sg * d, h0, 0.8, 0.1, 2); box(M.water, cu - 1.65, cv + sg * d, h0, 0.8, 0.1, 2); } }
      } else if (pr >= 2.4) {
        put(G.cyl20, M.paving, cu, cv, h0 + 0.04, pr, 0.08, pr);
        keep(cu, cv, pr + 1, pr + 1);
        for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(M.bldg, cu + dx * pr * 0.32, cv + dz * pr * 0.32, h0, 0.22, 2.9, 0.22);
        put(G.cone4, M.roof, cu, cv, h0 + 3.7, pr * 0.62, 1.6, pr * 0.62, null, rot + Math.PI / 4);
      }
      // pond: only where a full pond (plus margin) fits inside the park
      for (const k of [0.58, -0.58, 0.9, -0.9]) { const px = cu + A * k, pr2 = Math.min(B * 0.4, 6); if (A > 22 && clear(px, cv) >= pr2 + 1.5) { put(G.cyl20, M.gate, px, cv, h0 + 0.1, pr2 + 0.6, 0.2, pr2 + 0.6); put(G.cyl20, M.water, px, cv, h0 + 0.22, pr2, 0.22, pr2); keep(px, cv, pr2 + 2, pr2 + 2); break; } }
      // landscape features of a sale plan: two grass mounds, a water fountain and a sculpture on a pedestal, each only where it fits inside the park
      for (const [mu, mv] of [[-A * 0.7, B * 0.55], [A * 0.7, -B * 0.55]]) if (clear(cu + mu, cv + mv) >= 3.4) put(G.cone8, M.green || M.paving, cu + mu, cv + mv, h0, 3.2, 1.2, 3.2);
      if (clear(cu - A * 0.3, cv + B * 0.5) >= 2.8) { put(G.cyl20, M.paving, cu - A * 0.3, cv + B * 0.5, h0, 2.2, 0.3, 2.2); put(G.cyl20, M.water, cu - A * 0.3, cv + B * 0.5, h0 + 0.3, 1.9, 0.1, 1.9); put(G.cone8, M.water, cu - A * 0.3, cv + B * 0.5, h0 + 0.4, 0.3, 1.7, 0.3); }
      if (clear(cu + A * 0.3, cv - B * 0.5) >= 1.8) { box(M.paving, cu + A * 0.3, cv - B * 0.5, h0, 0.9, 0.8, 0.9); put(G.sphere, M.gold, cu + A * 0.3, cv - B * 0.5, h0 + 1.2, 0.45, 0.55, 0.45); }
      // a water channel along the long side of a long garden, a footbridge across it and sit-outs beside it (only where the whole channel fits inside the park)
      if (!charbagh && A >= 16 && B >= 7) {
        const cvv = cv + B * 0.62; let okc = true; for (let du = -A * 0.7; du <= A * 0.7; du += 2) if (clear(cu + du, cvv) < 2.2) { okc = false; break; }
        if (okc) {
          for (let du = -A * 0.7; du <= A * 0.7; du += 2) { box(M.curb, cu + du, cvv, h0, 2, 0.2, 2.2); box(M.water, cu + du, cvv, h0 + 0.12, 2, 0.1, 1.6); }
          const bu = cu + A * 0.15; box(M.paving, bu, cvv, h0 + 0.18, 2.2, 0.25, 3.4); for (const sz of [-1, 1]) box(M.curb, bu, cvv + sz * 1.6, h0 + 0.43, 2.2, 0.9, 0.12); // water bridge with its railings
          for (const du of [-A * 0.45, A * 0.45]) { box(M.bldg, cu + du, cvv + 2, h0, 1.6, 0.45, 0.5); box(M.bldg, cu + du, cvv - 2, h0, 1.6, 0.45, 0.5); } // sit-outs along the channel
        }
      }
      // tree plantation: a double row of young trees along the edge of the garden, and two tree-pit sit-outs (a tree with a round bench round its pit)
      const tree = (x, z, r = 1.3) => { put(G.cyl20, M.trunk || M.bldg, x, z, h0, 0.18, 1.8, 0.18); put(G.sphere, M.green || M.paving, x, z, h0 + 2.7, r, 1.5, r); };
      for (const sg of [-1, 1]) for (let du = -A + 2; du <= A - 2; du += 3.2) { const vv = cv + sg * (B - 1.6); if (Math.abs(vv - cvv0(cv, B)) > 0 && clear(cu + du, vv) >= 1.2) tree(cu + du, vv); }
      for (const [tu, tv] of [[-A * 0.3, -B * 0.4], [A * 0.4, B * 0.3]]) if (clear(cu + tu, cv + tv) >= 2.4) { put(G.cyl20, M.curb, cu + tu, cv + tv, h0, 1.9, 0.42, 1.9); put(G.cyl20, M.paving, cu + tu, cv + tv, h0 + 0.42, 1.55, 0.05, 1.55); tree(cu + tu, cv + tv, 1.5); }
      for (const sgn of [-1, 1]) for (const du of [-A * 0.5, A * 0.5]) if (clear(cu + du, cv + sgn * 1.9) >= 1.5) box(M.bldg, cu + du, cv + sgn * 1.9, h0, 1.6, 0.45, 0.5);
      break;
    }
    default: {
      const [ha, hb] = fit(0, 0, A * 0.6, B * 0.6);
      box(M.bldg, 0, 0, h0, ha * 2, 6, hb * 2); box(M.roof, 0, 0, h0 + 6, ha * 2 + 0.5, 0.4, hb * 2 + 0.5);
    }
  }
}

export function inKeepout(p, keepouts) {
  for (const k of keepouts) {
    const dx = p[0] - k.c[0], dy = p[1] - k.c[1];
    if (Math.abs(dx * k.u[0] + dy * k.u[1]) < k.hu && Math.abs(dx * k.v[0] + dy * k.v[1]) < k.hv) return true;
  }
  return false;
}
