// Small 3D pictures of layouts (plan choice, first page), drawn one after another in a hidden viewer so the page stays usable.
import { mountViewer } from './adapters.js';
import { theme } from './words.js';

export const PAPER = { day: '#f6f5f3', night: '#131215' };
const kept = new WeakMap();                // layout -> { day, night }
const W = 480, H = 360;
let queue = Promise.resolve(), box = null, viewer = null, idle = null;
const rest = (ms) => new Promise((r) => setTimeout(r, ms));

export const pictureOf = (l) => kept.get(l)?.[theme()] || null;

async function draw(l) {
  const t = theme();
  if (!viewer) {
    box = document.createElement('div'); box.style.cssText = `position:fixed;left:-9999px;top:0;width:${W}px;height:${H}px`; box.setAttribute('aria-hidden', 'true'); document.body.append(box);
    viewer = await mountViewer(box, { theme: t, labels: false, northArrow: false, shadowSize: 2048, paper: PAPER });
  }
  viewer.setTheme(t);
  const near = -0.15 * H; viewer.setInsets({ left: near, right: near, top: near, bottom: near });
  viewer.setLayout(l); viewer.resize(); viewer.setView('iso', true); await rest(60);
  const img = new Image(); img.src = viewer.screenshot(); await img.decode();
  const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').drawImage(img, 0, 0, W, H);
  kept.set(l, { ...kept.get(l), [t]: c.toDataURL('image/jpeg', 0.86) });
}
/** draws what is missing; `ready(layout, picture)` after each one, `wanted()` false stops the rest */
export function pictures(layouts, ready, wanted = () => true) {
  clearTimeout(idle);
  return (queue = queue.then(async () => {
    for (const l of layouts) {
      if (!wanted()) break;
      if (!pictureOf(l)) { await rest(30); await draw(l); }
      ready(l, pictureOf(l));
    }
  }).catch((e) => console.warn('picture', e)).finally(() => {
    clearTimeout(idle); idle = setTimeout(() => { queue = queue.then(() => { viewer?.dispose(); box?.remove(); viewer = box = null; }); }, 4000);   // the graphics memory goes back
  }));
}
