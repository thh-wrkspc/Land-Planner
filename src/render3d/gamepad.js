// Game controller helpers for the 3D model (Gamepad API).
// - navigator.getGamepads() is read EVERY frame (Chrome hands out snapshots); any connected pad works, "standard" mapping or not.
//   Non-standard pads (typical over Bluetooth on Windows) are normalised by id + rest-value calibration, as in the tour.
// - This file only reads and normalises the pad and moves the orbit camera. What the buttons do (select, menu focus, legend) is in ui/pad.js.
import * as THREE from 'three';

export const DEAD = 0.15, TRIG_ON = 0.5;
const SONY = /054c|dualshock|dualsense|playstation|ps4|ps5|sony/i, XBOX = /045e|xbox|xinput/i;
const IDENT = Array.from({ length: 24 }, (_, i) => (i < 17 ? i : -1));
export const LAYOUTS = {
  identity: IDENT,
  sony: [2, 0, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 16, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1],       // square, cross, circle, triangle, L1, R1, L2, R2, Share, Options, L3, R3, PS
  xbt: [0, 1, -1, 2, 3, -1, 4, 5, -1, -1, 8, 9, 16, 10, 11, -1, -1, -1, -1, -1, -1, -1, -1, -1],       // Xbox pad in the older HID order over Bluetooth
};
/** logical buttons = indices of the standard mapping */
export const BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, Back: 8, Start: 9, L3: 10, R3: 11, Up: 12, Down: 13, Left: 14, Right: 15, Home: 16 };
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const familyOf = (id) => (XBOX.test(id) ? 'xbox' : SONY.test(id) ? 'sony' : 'generic');

export function readPadList() {
  let l = null; try { l = navigator.getGamepads ? navigator.getGamepads() : null; } catch { l = null; }
  const out = []; if (l) for (let i = 0; i < l.length; i++) if (l[i] && l[i].connected !== false) out.push(l[i]);
  return out;
}
function hat(v) { // hat-switch axis (non-standard pads, axis 9): -1 up, then clockwise in steps of 2/7
  if (typeof v !== 'number' || Math.abs(v) > 1.1) return null;
  const i = Math.round((v + 1) * 3.5); if (Math.abs(i / 3.5 - 1 - v) > 0.08) return null;
  return i;
}
/** one pad snapshot -> { lx, ly, rx, ry, lt, rt, b[17], ax, bt, layout, mapping }. `r.rest` keeps the calibration of a non-standard pad between frames */
export function normalise(p, r) {
  const ax = Array.prototype.slice.call(p.axes || []), bt = Array.prototype.map.call(p.buttons || [], (b) => ({ pressed: !!(b && (b.pressed || b.value > 0.6)), value: (b && b.value) || 0 }));
  const std = p.mapping === 'standard', fam = std ? 'standard' : familyOf(p.id || '');
  const o = { lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0, b: new Array(17).fill(false), layout: fam, mapping: p.mapping || '' };
  const bv = (i) => (bt[i] ? bt[i].value || (bt[i].pressed ? 1 : 0) : 0);
  if (std) {
    o.lx = ax[0] || 0; o.ly = ax[1] || 0; o.rx = ax[2] || 0; o.ry = ax[3] || 0; o.lt = bv(6); o.rt = bv(7);
    for (let i = 0; i < 17; i++) o.b[i] = !!(bt[i] && bt[i].pressed);
  } else {
    const rest = r.rest, n = Math.min(ax.length, 9), off = (i) => (Math.abs(rest[i] || 0) < 0.3 ? rest[i] || 0 : 0), trigAx = [], others = [];
    for (let i = 2; i < n; i++) (rest[i] <= -0.9 ? trigAx : others).push(i);          // axes that rest at -1 are analogue triggers
    for (const i of trigAx) if (ax[i] < rest[i]) rest[i] = ax[i];
    o.lx = (ax[0] || 0) - off(0); o.ly = (ax[1] || 0) - off(1);
    const rAx = others.slice(0, 2); if (rAx.length === 2) { o.rx = ax[rAx[0]] - off(rAx[0]); o.ry = ax[rAx[1]] - off(rAx[1]); }
    const tv = (i) => clamp((ax[i] - rest[i]) / (1 - rest[i] || 1), 0, 1);
    o.lt = Math.max(bv(6), trigAx.length >= 2 ? tv(trigAx[0]) : 0); o.rt = Math.max(bv(7), trigAx.length >= 2 ? tv(trigAx[1]) : 0);
    const lk = fam === 'sony' ? 'sony' : fam === 'xbox' && bt.length >= 15 && bt.length <= 16 ? 'xbt' : 'identity', map = LAYOUTS[lk]; o.layout = lk;
    for (let j = 0; j < bt.length; j++) { const k = map[j] === undefined ? -1 : map[j]; if (k >= 0 && k < 17 && bt[j].pressed) o.b[k] = true; }
  }
  o.b[6] = o.b[6] || o.lt > TRIG_ON; o.b[7] = o.b[7] || o.rt > TRIG_ON;
  if (!std && ax.length > 9) { const h = hat(ax[9]); if (h !== null) { if (h === 0 || h === 1 || h === 7) o.b[12] = true; if (h >= 3 && h <= 5) o.b[13] = true; if (h >= 5 && h <= 7) o.b[14] = true; if (h >= 1 && h <= 3) o.b[15] = true; } }
  o.ax = ax; o.bt = bt;
  return o;
}
/** radial dead zone + response curve */
export function stick(x, y) {
  const m = Math.hypot(x, y); if (m < DEAD) return [0, 0];
  const s = Math.min(1, (m - DEAD) / (1 - DEAD)), k = s * s / m; return [x * k, y * k];
}
export const trig = (v) => (v < 0.1 ? 0 : (v - 0.1) / 0.9);

const off = new THREE.Vector3(), sph = new THREE.Spherical(), fwd = new THREE.Vector3(), right = new THREE.Vector3();
/** move the orbit camera: left stick over the ground (relative to the heading), right stick orbit / tilt, zoom -1..1. Returns true when it moved. */
export function moveCamera(controls, camera, { lx, ly, rx, ry, zoom, fast }, dt) {
  let moved = false;
  off.copy(camera.position).sub(controls.target); const dist = off.length();
  if (lx || ly) {
    camera.getWorldDirection(fwd); fwd.y = 0; if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1); fwd.normalize(); right.set(-fwd.z, 0, fwd.x);
    const sp = dist * 0.9 * fast * dt, dx = (right.x * lx - fwd.x * ly) * sp, dz = (right.z * lx - fwd.z * ly) * sp;
    camera.position.x += dx; camera.position.z += dz; controls.target.x += dx; controls.target.z += dz; moved = true;
  }
  if (rx || ry || zoom) {
    off.copy(camera.position).sub(controls.target); sph.setFromVector3(off);
    sph.theta -= rx * 1.9 * dt; sph.phi = clamp(sph.phi + ry * 1.3 * dt, 0.05, controls.maxPolarAngle || 1.45);
    sph.radius = clamp(sph.radius * Math.exp(-zoom * 0.66 * fast * dt), controls.minDistance || 1, controls.maxDistance || 1e4);
    off.setFromSpherical(sph); camera.position.copy(controls.target).add(off); moved = true;
  }
  if (moved) { camera.lookAt(controls.target); controls.update(); }
  return moved;
}

/** The pad as a whole: reads the pad every frame, moves the camera, and turns button presses into named actions for the page.
 *  Two modes (as in the tour): VIEW (camera + select + variants) and MENU (D-pad / left stick move a focus ring over the page buttons).
 *  Actions: select, back, iso, top, home, labels, next, prev, menu, help, nav:up|down|left|right, activate, say:<text>. */
export function createPad({ controls, camera, action, notify }) {
  const st = { prev: new Array(17).fill(false), menu: false, last: 0, rep: {}, seen: false, rest: {}, id: '' };
  const fire = (n) => { try { return action(n); } catch { return null; } };
  const DIRS = { 12: 'up', 13: 'down', 14: 'left', 15: 'right' };
  function update(now) {
    const list = readPadList(); if (!list.length) { if (st.seen) { st.seen = false; notify('Controller disconnected'); } return false; }
    const p = list.find((x) => x.id === st.id) || list[0]; if (p.id !== st.id) { st.id = p.id; st.rest = {}; }
    const rest = st.rest[p.id] || (st.rest[p.id] = { rest: Array.from(p.axes || []).map((v) => (Math.abs(v) < 0.3 || v < -0.9 ? v : 0)) });
    const o = normalise(p, rest);
    const dt = Math.min(0.1, st.last ? (now - st.last) / 1000 : 0.016); st.last = now;
    if (!st.seen) { st.seen = true; notify('Controller connected: ' + (p.id || '').slice(0, 40) + '. Press Start for the menu, Back for the button list.'); }
    const down = (i) => o.b[i], edge = (i) => o.b[i] && !st.prev[i];
    let moved = false;
    if (edge(BTN.Start)) { st.menu = !st.menu; fire('menu'); }
    if (edge(BTN.Back)) fire('help');
    if (st.menu) {
      // focus ring: D-pad or left stick, with key repeat
      const [sx, sy] = [o.lx, o.ly];
      const want = { 12: down(12) || sy < -0.6, 13: down(13) || sy > 0.6, 14: down(14) || sx < -0.6, 15: down(15) || sx > 0.6 };
      for (const k of [12, 13, 14, 15]) {
        if (!want[k]) { st.rep[k] = 0; continue; }
        if (!st.rep[k]) { st.rep[k] = now + 380; fire('nav:' + DIRS[k]); } else if (now >= st.rep[k]) { st.rep[k] = now + 110; fire('nav:' + DIRS[k]); }
      }
      if (edge(BTN.A)) fire('activate'); if (edge(BTN.B) && fire('back') === 'exit') st.menu = false;
    } else {
      if (edge(BTN.A)) fire('select'); if (edge(BTN.B)) fire('back'); if (edge(BTN.X)) fire('labels'); if (edge(BTN.Y)) fire('top');
      if (edge(BTN.R3)) fire('home'); if (edge(BTN.LB) || edge(BTN.Left)) fire('prev'); if (edge(BTN.RB) || edge(BTN.Right)) fire('next');
      const [lx, ly] = stick(o.lx, o.ly), [rx, ry] = stick(o.rx, o.ry);
      const zoom = trig(o.rt) - trig(o.lt) + (down(BTN.Up) ? 1 : 0) - (down(BTN.Down) ? 1 : 0);
      moved = moveCamera(controls, camera, { lx, ly, rx, ry, zoom: clamp(zoom, -1, 1), fast: down(BTN.L3) ? 3 : 1 }, dt);
    }
    st.prev = o.b.slice();
    return moved;
  }
  return { update, connected: () => st.seen, inMenu: () => st.menu, setMenu: (v) => { st.menu = !!v; } };
}
