// North from the site's location: the saved Google Maps link / pin is matched to the real roads around it (OpenStreetMap, one request),
// and a clear match is applied AND confirmed without any button, so plot facing, gate directions and the Vastu counts use the real north.
import { S, emit, persist } from './state.js';
import { northFromLink } from '../io/osmnorth.js';

const roadsOf = () => ((S.brief.context && S.brief.context.roads) || []).map((r) => r.path || r).filter((p) => p && p.length > 1);

/** Fit north for a link. A 'good' match is applied and confirmed; anything weaker is only returned for the user to judge. */
export async function fitAndApplyNorth(link) {
  const r = await northFromLink(link, roadsOf(), undefined, S.brief.site.outer);
  S.brief.mapLink = String(link).trim();
  if (r.confidence === 'good') {
    S.brief.northDeg = ((r.northDeg % 360) + 360) % 360; S.brief.northConfirmed = true; r.applied = true;
    persist(); emit('brief');
  } else persist();
  return r;
}

/** On load: a site with a saved map link and no confirmed north gets its north fitted first. Resolves when done or after `ms` (the network may be slow or offline). */
export function autoNorthOnLoad(ms = 7000) {
  const link = S.brief.mapLink;
  if (!link || S.brief.northConfirmed || !roadsOf().length) return Promise.resolve(false);
  return Promise.race([fitAndApplyNorth(link).then((r) => !!r.applied, () => false), new Promise((res) => setTimeout(() => res(false), ms))]);
}
