import { h, ic } from './dom.js';
let host;
/** `act` = [text, what it does]: one button in the message, such as Undo */
export function toast(msg, kind = 'info', ms = 4200, act = null) {
  host ||= document.body.appendChild(h('div.toasts', { role: 'status', 'aria-live': 'polite' }));
  const t = h('div.toast.' + kind, h('span', { html: ic(kind === 'error' ? 'alert' : kind === 'ok' ? 'check' : 'info', 16) }), h('span', msg));
  if (act) { const b = h('button', act[0]); b.onclick = () => { t.remove(); act[1](); }; t.append(b); }
  const go = () => { t.classList.add('out'); setTimeout(() => t.remove(), 250); };
  host.append(t); setTimeout(go, ms); return go;
}
