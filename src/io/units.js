// DXF $INSUNITS table, unit resolution and unit guessing.
import { scanString, areaToM2 } from './textscan.js';

export const UNIT_TABLE = {
  0: { code: 0, name: 'unitless', toMetres: 1 },
  1: { code: 1, name: 'inches', toMetres: 0.0254 },
  2: { code: 2, name: 'feet', toMetres: 0.3048 },
  3: { code: 3, name: 'miles', toMetres: 1609.344 },
  4: { code: 4, name: 'millimetres', toMetres: 0.001 },
  5: { code: 5, name: 'centimetres', toMetres: 0.01 },
  6: { code: 6, name: 'metres', toMetres: 1 },
  7: { code: 7, name: 'kilometres', toMetres: 1000 },
  8: { code: 8, name: 'microinches', toMetres: 2.54e-8 },
  9: { code: 9, name: 'mils', toMetres: 2.54e-5 },
  10: { code: 10, name: 'yards', toMetres: 0.9144 },
  11: { code: 11, name: 'angstroms', toMetres: 1e-10 },
  12: { code: 12, name: 'nanometres', toMetres: 1e-9 },
  13: { code: 13, name: 'micrometres', toMetres: 1e-6 },
  14: { code: 14, name: 'decimetres', toMetres: 0.1 },
  15: { code: 15, name: 'decametres', toMetres: 10 },
  16: { code: 16, name: 'hectometres', toMetres: 100 },
  17: { code: 17, name: 'gigametres', toMetres: 1e9 },
  18: { code: 18, name: 'astronomical units', toMetres: 1.495978707e11 },
  19: { code: 19, name: 'light years', toMetres: 9.4607304725808e15 },
  20: { code: 20, name: 'parsecs', toMetres: 3.0856775814914e16 },
};

export const UNIT_ALIASES = {
  m: 6, mtr: 6, mtrs: 6, metre: 6, metres: 6, meter: 6, meters: 6,
  ft: 2, foot: 2, feet: 2,
  in: 1, inch: 1, inches: 1,
  mm: 4, millimetre: 4, millimetres: 4, millimeter: 4, millimeters: 4,
  cm: 5, centimetre: 5, centimetres: 5, centimeter: 5, centimeters: 5,
  km: 7, yd: 10, yard: 10, yards: 10, dm: 14, mi: 3, mile: 3, miles: 3,
};

/** Resolve a unit spec (INSUNITS code | alias string | {toMetres}) to {code,name,toMetres}. null if unknown. */
export function resolveUnits(u) {
  if (u == null) return null;
  if (typeof u === 'number') return UNIT_TABLE[u] ? { ...UNIT_TABLE[u] } : null;
  if (typeof u === 'string') {
    const k = u.trim().toLowerCase();
    if (/^\d+$/.test(k)) return resolveUnits(parseInt(k, 10));
    const code = UNIT_ALIASES[k];
    return code != null ? { ...UNIT_TABLE[code] } : null;
  }
  if (typeof u === 'object' && typeof u.toMetres === 'number') {
    return { code: u.code ?? -1, name: u.name || 'custom', toMetres: u.toMetres };
  }
  return null;
}

/**
 * Guess drawing units for a drawing that has no (or 0) $INSUNITS.
 * Accepts a parsed DXF ({bbox, polygons, texts}) or a bare bbox {w,h}.
 * Order of evidence: (1) text area hints ("4.5 ACRES") vs polygon areas, (2) feet/metre words in texts,
 * (3) extents: span < 2000 -> metres, otherwise millimetres (feet if text says so).
 * Returns {code,name,toMetres,guessed:true,reason,confidence}.
 */
export function guessUnits(parsedOrBBox) {
  const p = parsedOrBBox || {};
  const bb = p.bbox && typeof p.bbox === 'object' ? p.bbox : p.w != null ? p : null;
  const span = bb ? Math.max(bb.w || 0, bb.h || 0) : 0;
  const mk = (code, reason, confidence) => ({ ...UNIT_TABLE[code], guessed: true, reason, confidence });

  const texts = Array.isArray(p.texts) ? p.texts : [];
  const polys = Array.isArray(p.polygons) ? p.polygons.filter((q) => q.closed !== false && q.area > 0) : [];

  // (1) area hints vs polygon areas
  const hintM2 = [];
  let ftHits = 0, mHits = 0;
  for (const t of texts) {
    const s = scanString(t.text);
    for (const a of s.areas) {
      const m2 = areaToM2(a.value, a.unit);
      if (m2) hintM2.push(m2);
    }
    for (const d of s.plotSizes) { if (!d.guessed) (d.unit === 'ft' ? ftHits++ : mHits++); }
    if (/\d\s*(?:'|’|ft\b|feet\b|sq\.?\s*ft|sqft)/i.test(t.text)) ftHits++;
    if (/\d\s*(?:m|mtr|mtrs|metres?|meters?|sq\.?\s*m|sqm)\b/i.test(t.text)) mHits++;
  }
  if (hintM2.length && polys.length) {
    const cands = [[6, 1], [2, 0.3048], [4, 0.001], [5, 0.01], [1, 0.0254]];
    const top = polys.slice().sort((a, b) => b.area - a.area).slice(0, 6);
    let best = null;
    for (const [code, k] of cands) {
      for (const q of top) {
        for (const h of hintM2) {
          const err = Math.abs(Math.log((q.area * k * k) / h));
          if (!best || err < best.err) best = { code, err };
        }
      }
    }
    if (best && best.err < Math.log(1.4)) return mk(best.code, 'polygon area matches an area written in the drawing', 0.9);
  }

  // (2)+(3)
  if (!(span > 0)) return mk(6, 'empty drawing, assuming metres', 0.2);
  if (span < 2000) {
    if (ftHits > mHits) return mk(2, 'text mentions feet; span < 2000', 0.6);
    return mk(6, 'span < 2000 -> assuming metres', 0.5);
  }
  if (ftHits > mHits && span < 30000) return mk(2, 'text mentions feet', 0.5);
  if (span < 2e6) return mk(4, 'span >= 2000 -> assuming millimetres', 0.5);
  return mk(6, 'huge extents (projected coordinates?) -> assuming metres', 0.3);
}
