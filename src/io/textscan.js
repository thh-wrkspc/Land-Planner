// Text clean-up (TEXT / MTEXT codes) and free-text hint scanning (road widths, plot sizes, areas).
import { M_PER_FT, SQFT_PER_M2, SQYD_PER_M2, ACRE_M2 } from './geom.js';

/** Clean TEXT-style control sequences (%%c %%d %%p, \U+XXXX). */
export function cleanText(s) {
  if (s == null) return '';
  return String(s)
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/%%[cC]/g, 'Ø')
    .replace(/%%[dD]/g, '°')
    .replace(/%%[pP]/g, '±')
    .replace(/%%[uUoOkK]/g, '')
    .replace(/%%(\d{3})/g, (m, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

/** Strip MTEXT inline codes: \P paragraphs, {\fArial|b1;...} fonts, \H \C \W \Q \A \T, \S stacking, \L \O \K, braces. */
export function cleanMText(s) {
  if (s == null) return '';
  let t = String(s);
  t = t.replace(/\\U\+([0-9A-Fa-f]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
  t = t.replace(/\\M\+[0-9A-Fa-f]{5}/g, '');
  t = t.replace(/\\\\/g, '\u0001').replace(/\\\{/g, '\u0002').replace(/\\\}/g, '\u0003');
  t = t.replace(/\\[Pp]/g, '\n');
  t = t.replace(/\\~/g, ' ');
  t = t.replace(/\\S([^;]*);/g, (m, x) => x.replace(/[\^#]/g, '/'));
  t = t.replace(/\\[fFcCHhWwTtQqAa][^;\\]*;/g, '');
  t = t.replace(/\\[LlOoKk]/g, '');
  t = t.replace(/[{}]/g, '');
  t = t.replace(/\u0001/g, '\\').replace(/\u0002/g, '{').replace(/\u0003/g, '}');
  t = cleanText(t);
  return t
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter((l, i, a) => l.length || (i > 0 && i < a.length - 1))
    .join('\n')
    .trim();
}

// ---------------------------------------------------------------- hint regexes
const LEN_UNIT = String.raw`(?:'|’|′|ft\b\.?|feet\b|foot\b|mtrs?\b\.?|mts\b\.?|mt\b\.?|meters?\b|metres?\b|m(?![a-z0-9²]))`;
const ROAD_WORD = String.raw`(?:road|rd|street|st|lane|row|r\.o\.w\.?|avenue|ave|marg)(?![a-z])`;
const NUM = String.raw`(\d{1,4}(?:\.\d+)?)`;

const ROAD_A = new RegExp(`${NUM}\\s*(${LEN_UNIT})\\s*(?:wide|width|w\\.?)?\\s*[-:]?\\s*${ROAD_WORD}`, 'gi');
const ROAD_B = new RegExp(`${ROAD_WORD}\\s*(?:width|wide|w\\b\\.?)?[\\s:=\\-\\u2013(]*(?:of\\s+)?${NUM}\\s*(${LEN_UNIT})`, 'gi');

const DIM_RE = new RegExp(
  String.raw`(?<![\d.])(\d{1,3}(?:\.\d+)?)\s*(${LEN_UNIT})?(?:\s*-?\s*\d{1,2}(?:\.\d+)?\s*(?:"|”|in\b))?\s*(?:x|×|\*|by)\s*(\d{1,3}(?:\.\d+)?)\s*(${LEN_UNIT})?`,
  'gi'
);

const AREA_RE = new RegExp(
  String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(acres?\b|ac\b\.?|hectares?\b|ha\b|sq\.?\s*m(?:tr?s?|eters?|etres?)?(?![a-z])\.?|sqm\b|m2\b|m²|sq\.?\s*ft\b\.?|sq\.?\s*feet\b|sqft\b|sft\b|sq\.?\s*y(?:ar)?ds?\b\.?|sqyds?\b|guntha\b|gunta\b|bigha\b|cents?\b)`,
  'gi'
);

const isFeetUnit = (u) => !!u && /^('|’|′|ft|feet|foot)/i.test(u);
const isMetreUnit = (u) => !!u && /^(m|mt|mts|mtr|mtrs|meter|meters|metre|metres)\.?$/i.test(u);

function areaUnit(u) {
  const k = u.toLowerCase().replace(/[.\s]/g, '');
  if (/^(acres?|ac)$/.test(k)) return 'acre';
  if (/^(hectares?|ha)$/.test(k)) return 'ha';
  if (/^(sqm|sqmt|sqmtr|sqmtrs|sqmts|sqmeters?|sqmetres?|m2|m²)$/.test(k)) return 'sqm';
  if (/^(sqft|sqfeet|sft)$/.test(k)) return 'sqft';
  if (/^(sqyds?|sqyards?|sqyd)$/.test(k)) return 'sqyd';
  if (/^(guntha|gunta)$/.test(k)) return 'guntha';
  if (/^bigha$/.test(k)) return 'bigha';
  if (/^cents?$/.test(k)) return 'cent';
  return k;
}

/** Convert an {value, unit} area to m2 (null if unknown unit). */
export function areaToM2(value, unit) {
  switch (unit) {
    case 'acre': return value * ACRE_M2;
    case 'ha': return value * 10000;
    case 'sqm': return value;
    case 'sqft': return value / SQFT_PER_M2;
    case 'sqyd': return value / SQYD_PER_M2;
    case 'guntha': return value * 101.17141056;
    case 'cent': return value * 40.468564224;
    default: return null;
  }
}

/** Scan one string. Returns {roadWidthsM:number[], plotSizes:[{w,d,unit,guessed?}], areas:[{value,unit}]} */
export function scanString(str) {
  const s = String(str || '').replace(/\s+/g, ' ');
  const out = { roadWidthsM: [], plotSizes: [], areas: [] };
  if (!s) return out;
  let m;

  ROAD_A.lastIndex = 0;
  while ((m = ROAD_A.exec(s))) pushRoad(out, parseFloat(m[1]), m[2]);
  ROAD_B.lastIndex = 0;
  while ((m = ROAD_B.exec(s))) pushRoad(out, parseFloat(m[1]), m[2]);

  AREA_RE.lastIndex = 0;
  const areaSpans = [];
  while ((m = AREA_RE.exec(s))) {
    const v = parseFloat(m[1].replace(/,/g, ''));
    if (v > 0) out.areas.push({ value: v, unit: areaUnit(m[2]) });
    areaSpans.push([m.index, m.index + m[0].length]);
  }

  DIM_RE.lastIndex = 0;
  while ((m = DIM_RE.exec(s))) {
    const a = parseFloat(m[1]), b = parseFloat(m[3]);
    if (!(a >= 3 && b >= 3)) continue;
    if (areaSpans.some(([x, y]) => m.index >= x && m.index < y)) continue;
    // reject 3-D style  AxBxC
    if (/^\s*(?:x|×|\*)\s*\d/i.test(s.slice(m.index + m[0].length))) continue;
    let unit = null, guessed = false;
    if (isFeetUnit(m[2]) || isFeetUnit(m[4])) unit = 'ft';
    else if (isMetreUnit(m[2]) || isMetreUnit(m[4])) unit = 'm';
    else {
      guessed = true;
      const intA = Number.isInteger(a), intB = Number.isInteger(b);
      if (!intA || !intB) unit = Math.max(a, b) <= 60 ? 'm' : 'ft';
      else unit = a >= 20 && b >= 20 ? 'ft' : 'm';
    }
    if ((unit === 'm' && Math.max(a, b) > 60) || (unit === 'ft' && Math.max(a, b) > 250)) continue; // site-sized, not a plot
    const o = { w: a, d: b, unit, text: m[0].trim() };
    if (guessed) o.guessed = true;
    out.plotSizes.push(o);
  }
  return out;
}

function pushRoad(out, v, unit) {
  if (!(v > 0)) return;
  const w = isFeetUnit(unit) ? v * M_PER_FT : v;
  if (w < 2 || w > 80) return;
  out.roadWidthsM.push(Math.round(w * 100) / 100);
}

export const GATE_RE = /\b(main\s+)?(entry|entrance|gate|ingress|access\s+road)\b/i;
export const NORTH_RE = /^\s*(n|north|north\s*arrow|n\s*↑)\s*$/i;
