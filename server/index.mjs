// Copyright (C) 2026 The Hustle House. SPDX-License-Identifier: GPL-3.0-only
// One local server: the page and its API. node server/index.mjs [--dev rebuilds on every change]
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, getEnv, allowedHost } from './env.mjs';
import { createStore } from './store.mjs';
import { createFiles } from './files.mjs';
import { createApi, send } from './api.mjs';
import { serveStatic } from './static.mjs';

/** This computer (and ALLOWED_HOSTS): a foreign Host header (DNS rebinding) or a request made by another website is refused. */
export function isLocalRequest(req) {
  if (!allowedHost(req.headers.host)) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

export function createApp({ store = createStore(), files = createFiles() } = {}) {
  const pages = serveStatic([['/', join(ROOT, 'public')]]), api = createApi({ store, files });
  return createServer((req, res) => {
    if (!isLocalRequest(req)) return send(res, 403, { error: 'Local access only.' });
    return req.url.startsWith('/api/') ? api(req, res) : pages(req, res);
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  process.on('unhandledRejection', (e) => console.error('Request failed:', e));   // one bad request must not stop the server
  if (process.argv.includes('--dev')) await (await import('../build.mjs')).buildAll({ watch: true });
  const port = +(getEnv('PORT') || 5173), store = createStore(), app = createApp({ store });
  app.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is busy. Stop the other server or set PORT in .env.` : e.message); process.exit(1); });
  app.listen(port, '127.0.0.1', () => console.log(`Land Planner: http://localhost:${port}`));
  store.ping().then((db) => console.log(`MongoDB connected (${db})`), (e) => console.warn('MongoDB not reachable, so projects are not saved on the server:', e.message));
}
