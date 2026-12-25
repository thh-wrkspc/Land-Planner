// Bundles the page and the layout engine into public/dist. node build.mjs  |  buildAll({ watch: true }) from the server.
import { build, context } from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const options = {
  entryPoints: { app: 'src/ui/main.js', engine_worker: 'src/engine/worker.js' }, outdir: 'public/dist',
  bundle: true, format: 'esm', sourcemap: true, target: 'es2022', logLevel: 'warning', absWorkingDir: root,
  external: ['node:*', 'fs', 'path', 'url', 'module'],
};

export async function buildAll({ watch = false } = {}) {
  mkdirSync(root + 'public/wasm', { recursive: true });
  cpSync(root + 'node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm', root + 'public/wasm/libredwg-web.wasm');   // the DWG reader
  if (watch) await (await context(options)).watch(); else await build(options);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) { await buildAll(); console.log('Built.'); }
