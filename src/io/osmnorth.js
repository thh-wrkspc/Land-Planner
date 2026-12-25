// North angle from a pasted Google Maps link (docs/north.md). No Google API and no Google key: the link text only gives the place;
// the roads come from ONE OpenStreetMap API request (CORS is open), and the fit itself (src/io/northfit.js) runs locally.
import { fitNorth, toLocal } from './northfit.js';

/** Read lat/lng out of the text of a Google Maps link or a plain "lat, lng" pair. Returns { lat, lng } or null. Short links (maps.app.goo.gl) carry no coordinates. */
export function parseMapsLink(text) {
  const s = decodeURIComponent(String(text || '').trim());
  const pats = [/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/, /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/, /[?&](?:q|ll|query|center)=(-?\d+(?:\.\d+)?)[, ](-?\d+(?:\.\d+)?)/, /^(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/];
  for (const re of pats) { const m = s.match(re); if (m) { const lat = +m[1], lng = +m[2]; if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng }; } }
  return null;
}

/** OSM API response (XML text) -> road polylines in local metres around the pin. */
export function osmRoadsFromXml(xml, pin) {
  const nodes = new Map(); for (const m of xml.matchAll(/<node id="(\d+)"[^>]*?lat="([\d.\-]+)"[^>]*?lon="([\d.\-]+)"/g)) nodes.set(m[1], [+m[2], +m[3]]);
  const out = [];
  for (const w of xml.matchAll(/<way [^>]*>([\s\S]*?)<\/way>/g)) {
    if (!/k="highway"/.test(w[1]) || /v="(footway|path|steps|cycleway|service|pedestrian|track)"/.test(w[1])) continue;
    const pts = [...w[1].matchAll(/<nd ref="(\d+)"/g)].map(m => nodes.get(m[1])).filter(Boolean).map(([la, ln]) => toLocal(la, ln, pin));
    if (pts.length > 1) out.push(pts);
  }
  return out;
}

/** Roads around the pin (about 2 km box): the OpenStreetMap API, and the Overpass servers when it refuses (rate limit) or is down. fetchFn is injectable for tests. */
export async function fetchOsmRoads(pin, fetchFn = fetch) {
  const d = 0.01, w = pin.lng - d, s = pin.lat - d * 0.9, e = pin.lng + d, n = pin.lat + d * 0.9;
  const q = encodeURIComponent(`[out:xml][timeout:25];way["highway"](${s},${w},${n},${e});(._;>;);out;`);
  const urls = [`https://api.openstreetmap.org/api/0.6/map?bbox=${w},${s},${e},${n}`, `https://overpass-api.de/api/interpreter?data=${q}`, `https://overpass.kumi.systems/api/interpreter?data=${q}`];
  let why = '';
  for (const url of urls) {
    try { const r = await fetchFn(url); if (r.ok) return osmRoadsFromXml(await r.text(), pin); why = 'it answered ' + r.status; }
    catch (err) { why = String(err.message || err); }
  }
  throw new Error('Could not fetch the roads from OpenStreetMap (' + why + '). Try again in a minute.');
}

/** A short share link (maps.app.goo.gl) has no coordinates in its text: the local server opens it once and returns the full address. */
export async function expandMapsLink(link, fetchFn = fetch) {
  if (parseMapsLink(link) || !/^https:\/\/(maps\.app\.goo\.gl|goo\.gl)\//i.test(String(link).trim())) return link;
  const r = await fetchFn('/api/maplink?u=' + encodeURIComponent(String(link).trim())).catch(() => null);
  const j = r && r.ok ? await r.json().catch(() => null) : null;
  return j?.url || link;
}

/** Link + drawing roads -> { pin, northDeg, meanErr, confidence, runnerUp, roadsFound }. Throws a readable Error when it cannot. */
export async function northFromLink(link, drawingRoads, fetchFn, land = null) {
  const pin = parseMapsLink(await expandMapsLink(link, fetchFn)); if (!pin) throw new Error('No coordinates in that text. Paste the full Google Maps link (a short maps.app.goo.gl link has to be opened once first), or "lat, lng".');
  if (!drawingRoads || !drawingRoads.length) throw new Error('This drawing has no road lines around the site, so there is nothing to match. Use the two-point method below.');
  const osm = await fetchOsmRoads(pin, fetchFn); if (!osm.length) throw new Error('OpenStreetMap has no roads near that point.');
  const r = fitNorth(drawingRoads, osm, { land });
  return { pin, northDeg: Math.round(r.northDeg * 10) / 10, meanErr: r.meanErr, confidence: r.confidence, runnerUp: r.runnerUp, roadsFound: osm.length };
}
