// Opens a short Google Maps share link once, because the short text has no coordinates in it.
/** Follow a Google Maps share link to the full address that carries the coordinates. Only Google hosts are ever requested. */
export async function expandShortLink(link, fetchImpl = globalThis.fetch) {
  const google = (u) => u.protocol === 'https:' && /(^|\.)(goo\.gl|google\.com|google\.co\.in)$/i.test(u.hostname);
  let u; try { u = new URL(String(link || '')); } catch { return null; }
  if (!google(u) || !/goo\.gl$/i.test(u.hostname)) return null;
  for (let hop = 0; hop < 5; hop++) {
    const r = await fetchImpl(u.href, { redirect: 'manual' });
    const next = r.headers.get('location'); if (!next) break;
    const v = new URL(next, u); if (!google(v)) return null;
    u = v; if (/!3d-?\d|@-?\d+\.\d+,/.test(u.href)) break;
  }
  return u.href;
}
