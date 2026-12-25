// Small static file server: mounts are [urlPrefix, folder], longest prefix first.
import { createReadStream, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.map': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.wasm': 'application/wasm',
  '.pdf': 'application/pdf', '.dxf': 'application/dxf', '.csv': 'text/csv; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.geojson': 'application/geo+json',
  '.gz': 'application/gzip',
};

export function serveStatic(mounts) {
  const sorted = [...mounts].sort((a, b) => b[0].length - a[0].length);
  return (req, res) => {
    let path;
    try { path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400); return res.end(); }
    for (const [prefix, folder] of sorted) {
      if (path === prefix.slice(0, -1) && prefix !== '/') { res.writeHead(302, { location: prefix }); return res.end(); }
      if (!path.startsWith(prefix)) continue;
      const root = resolve(folder);
      let file = resolve(join(root, path.slice(prefix.length)));
      if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403); return res.end(); }
      let info;
      try { info = statSync(file); if (info.isDirectory()) { file = join(file, 'index.html'); info = statSync(file); } } catch { break; }
      res.writeHead(200, { 'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream', 'content-length': info.size, 'cache-control': 'no-store' });
      return createReadStream(file).pipe(res);
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  };
}
