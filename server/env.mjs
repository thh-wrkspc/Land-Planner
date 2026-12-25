// Settings come from the process environment first, then from the .env file at the repo root (never committed).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

export function readDotEnv(file = fileURLToPath(new URL('../.env', import.meta.url))) {
  const out = {};
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { return out; }
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(raw);
    if (!m) continue;
    // quoted values are taken whole; an unquoted one ends where a comment starts
    out[m[1]] = /^(["']).*\1$/.test(m[2]) ? m[2].slice(1, -1) : m[2].replace(/\s+#.*$/, '');
  }
  return out;
}

/** read on every call, so keys added to .env work without restarting the server */
export const getEnv = (name) => process.env[name] || readDotEnv()[name] || '';

const LOCAL = ['localhost', '127.0.0.1', '[::1]', '::1'];
/** this computer, plus the domain names in ALLOWED_HOSTS (a server behind a proxy that asks for a password) */
export function allowedHost(host, get = getEnv) {
  const name = String(host || '').replace(/:\d+$/, '').toLowerCase();
  return LOCAL.includes(name) || String(get('ALLOWED_HOSTS') || '').toLowerCase().split(/[\s,]+/).filter(Boolean).includes(name);
}
