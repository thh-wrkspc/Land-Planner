import { toast } from './toast.js';
// Game controller on the page: a centre cross-hair (what A would select), a focus ring that D-pad / left stick move over every visible
// button (top bar, variant chips, panels, view buttons), A presses it, B goes back / closes.
const CAND = 'button, select, input:not([type=hidden]), a[href], [role=tab], .vchip, .tbtn';
let cur = null, on = false, help = null, cross = null;
const vis = (e) => { if (!e.isConnected || e.disabled || e.closest('[hidden]')) return false; const r = e.getBoundingClientRect(); if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return false; const cs = getComputedStyle(e); return cs.visibility !== 'hidden' && cs.display !== 'none'; };
const cands = () => [...document.querySelectorAll(CAND)].filter(vis);
const mid = (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
function setFocus(e) { cur?.classList.remove('pad-focus'); cur = e; if (e) { e.classList.add('pad-focus'); try { e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch { /* ignore */ } } }
function move(dir) {
  const list = cands(); if (!list.length) return;
  if (!cur || !list.includes(cur)) { setFocus(list.find((e) => e.closest('#strip, .strip, .vstrip')) || list[0]); return; }
  const [cx, cy] = mid(cur); let best = null, bs = 1e9;
  for (const e of list) {
    if (e === cur) continue; const [x, y] = mid(e), dx = x - cx, dy = y - cy;
    const fwd = dir === 'up' ? -dy : dir === 'down' ? dy : dir === 'left' ? -dx : dx, side = dir === 'up' || dir === 'down' ? Math.abs(dx) : Math.abs(dy);
    if (fwd < 4) continue; const s = fwd + side * 2.2; if (s < bs) { bs = s; best = e; }
  }
  if (best) setFocus(best);
}
function ensureDom() {
  if (cross) return;
  cross = document.createElement('div'); cross.id = 'pad-cross'; cross.hidden = true; cross.innerHTML = '<i></i>'; document.body.append(cross);
  help = document.createElement('div'); help.id = 'pad-help'; help.hidden = true;
  help.innerHTML = '<b>Controller</b><div><kbd>Left stick</kbd> move over the site</div><div><kbd>Right stick</kbd> turn / tilt</div><div><kbd>RT / LT</kbd> or <kbd>D-pad \u2191\u2193</kbd> zoom in / out</div><div><kbd>A</kbd> select the plot or garden under the + </div><div><kbd>B</kbd> close card / back</div><div><kbd>LB RB</kbd> or <kbd>D-pad \u2190\u2192</kbd> previous / next variant</div><div><kbd>Y</kbd> top view &nbsp; <kbd>R3</kbd> full view &nbsp; <kbd>X</kbd> labels</div><div><kbd>L3</kbd> hold: move faster</div><div><kbd>Start</kbd> menu: D-pad moves a ring over the buttons, A presses, B back</div><div><kbd>Back</kbd> this list</div>';
  document.body.append(help);
  const st = document.createElement('style'); st.textContent = '#pad-cross{position:fixed;left:50%;top:50%;width:26px;height:26px;margin:-13px 0 0 -13px;pointer-events:none;z-index:40}#pad-cross i{position:absolute;inset:0;background:linear-gradient(#fff,#fff) center/2px 100% no-repeat,linear-gradient(#fff,#fff) center/100% 2px no-repeat;filter:drop-shadow(0 0 2px #000);opacity:.85}#pad-help{position:fixed;right:16px;bottom:70px;z-index:60;background:rgba(20,20,22,.92);color:#fff;border-radius:12px;padding:12px 14px;font:12.5px/1.7 system-ui;max-width:340px}#pad-help kbd{background:#444;border-radius:5px;padding:1px 6px;margin-right:4px;font:inherit;font-weight:600}.pad-focus{outline:3px solid #2f9e6b!important;outline-offset:2px!important;box-shadow:0 0 0 5px rgba(47,158,107,.3)!important}'; document.head.append(st);
}
/** viewer: the 3D viewer (needs clickCentre); returns the handler for pad actions it did not handle itself */
export function createPadUi(viewer) {
  return (n) => {
    ensureDom(); cross.hidden = on;
    if (n === 'menu') { on = !on; toast(on ? 'Menu mode: D-pad moves the green ring, A presses, B back, Start to leave' : 'View mode: A selects what is under the +', 'info', 3000); cross.hidden = on; if (on) { const l = cands(); setFocus(l.find((e) => e.classList.contains('on') && e.closest('.mv-look, #strip, .strip')) || l[0]); } else setFocus(null); return true; }
    if (n === 'help') { help.hidden = !help.hidden; return true; }
    if (on) {
      if (n.startsWith('nav:')) { move(n.slice(4)); return true; }
      if (n === 'activate') { cur?.click(); setTimeout(() => { if (cur && !cur.isConnected) setFocus(null); }, 60); return true; }
      if (n === 'back') { if (!help.hidden) help.hidden = true; else { on = false; cross.hidden = false; setFocus(null); return 'exit'; } return true; }
      return true;
    }
    if (n === 'select') { if (viewer.clickCentre?.() === false) toast('Nothing under the + : move the + over a plot, garden or road, then press A', 'info', 3500); return true; }
    if (n === 'back') { if (!help.hidden) help.hidden = true; else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; }
    return false;
  };
}
