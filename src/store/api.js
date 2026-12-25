// Calls to this app's own server.
export async function api(path, { method = 'GET', json, file } = {}) {
  const init = { method };
  if (json !== undefined) {
    const body = JSON.stringify(json);
    // a small save still goes through when the tab is closed right after it (browsers allow 64 KB for that)
    Object.assign(init, { body, headers: { 'content-type': 'application/json' }, keepalive: method === 'PUT' && body.length < 20000 });
  }
  if (file !== undefined) Object.assign(init, { body: file, headers: { 'content-type': 'application/octet-stream' } });
  let res;
  try { res = await fetch('/api/' + path, init); }
  catch { throw new Error('The local server is not running.'); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || `Request failed (${res.status})`), { status: res.status });
  return body;
}

/** update the saved project, or create it (also when the saved one was deleted meanwhile); returns {id, updatedAt} */
export async function saveProject({ id, kind, name, data, checkpoint }) {
  if (id) {
    try { return await api('projects/' + id, { method: 'PUT', json: { data, checkpoint } }); }   // the saved name stays
    catch (e) { if (e.status !== 404) throw e; }
  }
  return api('projects', { method: 'POST', json: { kind, name, data } });
}

export const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

/** DOM builder: el('div.cls', {onclick}, child, 'text') . Text is always added as text, never as HTML. */
export function el(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.');
  const node = document.createElement(name || 'div');
  if (cls.length) node.className = cls.join(' ');
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.flat().filter((c) => c != null && c !== false));
  return node;
}
