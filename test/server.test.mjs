// The app's server against the real local MongoDB (a throwaway database) and a stand-in for Cloudinary.
import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { createApp } from '../server/index.mjs';
import { allowedHost } from '../server/env.mjs';
import { createStore } from '../server/store.mjs';
import { createFiles, credentials, rootFolder } from '../server/files.mjs';

const settings = { MONGODB_DB: 'land_planner_test_' + process.pid, CLOUDINARY_URL: 'cloudinary://111:secretvalue@demo-cloud' };
const getEnv = (name) => settings[name] || '';
const stored = new Map();
const fakeSdk = {
  uploader: {
    upload_stream: (options, done) => ({ end: (buffer) => { assert.equal(options.type, 'authenticated'); assert.ok(options.public_id.startsWith(options.asset_folder + '/') && options.asset_folder.startsWith('land-planner/'), options.public_id); stored.set(options.public_id, buffer); done(null, { public_id: options.public_id, bytes: buffer.length }); } }),
    destroy: async (id) => ({ result: stored.delete(id) ? 'ok' : 'not found' }),
  },
  utils: { private_download_url: (id) => 'https://example.invalid/signed/' + id },
};

const store = createStore(getEnv);
const mongo = await store.ping().then(() => true, () => false);

test('Cloudinary keys: the URL form, the placeholder and nothing', () => {
  assert.deepEqual(credentials(getEnv), { api_key: '111', api_secret: 'secretvalue', cloud_name: 'demo-cloud' });
  assert.equal(credentials(() => ''), null);
  assert.equal(credentials((n) => (n === 'CLOUDINARY_URL' ? 'cloudinary://API_KEY:API_SECRET@CLOUD_NAME' : '')), null);
});

test('everything goes into one folder of its own', () => {
  assert.equal(rootFolder(() => ''), 'land-planner');
  assert.equal(rootFolder(() => '/Team Files/planner/'), 'Team Files/planner');
  assert.equal(rootFolder(() => '../..'), 'land-planner');
  const shared = (root) => rootFolder((n) => (n === 'Cloudinary_Root' ? root : ''));
  assert.equal(shared('their-app/'), 'their-app/land-planner');
  assert.equal(shared('land-planner'), 'land-planner');
});

test('projects and files round trip', { skip: mongo ? false : 'MongoDB is not running' }, async (t) => {
  const app = createApp({ store, files: createFiles(getEnv, fakeSdk) });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${app.address().port}`;
  t.after(async () => {
    app.close();
    const { MongoClient } = await import('mongodb');
    const c = new MongoClient('mongodb://127.0.0.1:27017'); await c.connect(); await c.db(settings.MONGODB_DB).dropDatabase(); await c.close();
    await store.close();
  });
  const call = async (path, init) => { const res = await fetch(at + path, { redirect: 'manual', ...init }); return { res, body: await res.json().catch(() => null) }; };
  const json = (method, body) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  assert.equal((await call('/api/status')).body.mongo.ok, true);
  assert.equal((await call('/api/projects', json('POST', { kind: 'tower', name: 'x', data: {} }))).res.status, 400);
  const { body: made, res } = await call('/api/projects', json('POST', { kind: 'colony', name: 'Plot one', data: { brief: { a: 1 } } }));
  assert.equal(res.status, 201);

  const listed = (await call('/api/projects')).body.projects;
  assert.equal(listed[0].name, 'Plot one');
  assert.equal(listed[0].data, undefined, 'the list must not carry the designs');
  assert.equal((await call('/api/projects/' + made.id, json('PUT', { data: { brief: { a: 2 } } }))).res.status, 200);
  const opened = (await call('/api/projects/' + made.id)).body.project;
  assert.deepEqual([opened.name, opened.data.brief.a], ['Plot one', 2]);

  // auto-save: a save changes only the keys it sends, and a checkpoint keeps the state it replaces
  const put = (body) => call('/api/projects/' + made.id, json('PUT', body));
  await put({ data: { result: { stamp: 1 } } });
  assert.deepEqual((await call('/api/projects/' + made.id)).body.project.data, { brief: { a: 2 }, result: { stamp: 1 } });
  await put({ data: { brief: { a: 3 } }, checkpoint: true });
  const [version] = (await call(`/api/projects/${made.id}/versions`)).body.versions;
  assert.ok(version.id && version.savedAt);
  assert.equal((await call(`/api/projects/${made.id}/restore`, json('POST', { versionId: version.id }))).res.status, 200);
  assert.equal((await call('/api/projects/' + made.id)).body.project.data.brief.a, 2);

  // the output files of a new generation replace the previous ones of the same name
  const auto = () => call(`/api/projects/${made.id}/files?auto=1&name=plan.csv`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: 'a,b' });
  await auto(); await auto();
  assert.equal((await call(`/api/projects/${made.id}/files`)).body.files.length, 1);

  const up = await call(`/api/projects/${made.id}/files?name=${encodeURIComponent('../plan one.dxf')}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: 'DXF' });
  assert.equal(up.res.status, 201);
  const [file] = (await call(`/api/projects/${made.id}/files`)).body.files;
  assert.deepEqual([file.name, file.bytes], ['../plan one.dxf', 3]);
  assert.ok(!file.publicId.includes('..') && !file.publicId.includes(' '), file.publicId);
  const down = await call(`/api/files/${file.id}/download`);
  assert.equal(down.res.status, 302);
  assert.match(down.res.headers.get('location'), /signed/);

  assert.equal((await call('/api/projects/' + made.id, { method: 'DELETE' })).res.status, 200);
  assert.equal(stored.size, 0, 'deleting a project deletes its files');
  assert.equal((await call('/api/projects/' + made.id)).res.status, 404);
  assert.equal((await call('/api/projects/not-an-id')).res.status, 404);
});

test('other websites and other host names are refused; folders cannot be climbed out of', async (t) => {
  const app = createApp({ store, files: createFiles(() => '') });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const port = app.address().port;
  const status = (path, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path, method, headers: { host: `localhost:${port}`, ...headers } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject).end();
  });
  assert.equal(await status('/'), 200);
  assert.equal(await status('/', { host: 'evil.example' }), 403);
  assert.equal(await status('/api/projects', { origin: 'https://evil.example' }, 'POST'), 403);
  assert.equal(await status('/dist/%2e%2e/%2e%2e/.env'), 404);
  assert.equal(await status('/dist/..%2f..%2f.env'), 403);
  assert.equal(await status('/.env'), 404);
});

test('the planner opens at the root and only colony projects are served', async (t) => {
  const fakeStore = { listProjects: async () => [{ id: 'a', kind: 'colony' }, { id: 'b', kind: 'other' }], getProject: async (id) => ({ id, kind: id === 'a' ? 'colony' : 'other', name: id, data: {} }), listFiles: async () => [], getFile: async () => ({ id: 'f', projectId: 'b', publicId: 'x' }) };
  const app = createApp({ store: fakeStore, files: createFiles(() => '') });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const at = `http://127.0.0.1:${app.address().port}`, get = (p, init) => fetch(at + p, { redirect: 'manual', ...init });
  assert.match(await (await get('/')).text(), /<title>Land Planner<\/title>/);
  for (const p of ['/samples/sample_site.json', '/package.json', '/api/outputs', '/api/projects/b', '/api/projects/b/files', '/api/projects/b/versions', '/api/files/f/download']) assert.equal((await get(p)).status, 404, p);
  assert.deepEqual((await (await get('/api/projects')).json()).projects.map((p) => p.id), ['a']);
  const made = await get('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'other', name: 'x', data: {} }) });
  assert.equal(made.status, 400);
});

test('on a server only the listed domain names are answered', () => {
  const get = (n) => (n === 'ALLOWED_HOSTS' ? 'planner.example.com, Other.example.com' : '');
  for (const h of ['localhost:5173', '127.0.0.1', '[::1]:5173', 'planner.example.com', 'other.example.com:443']) assert.ok(allowedHost(h, get), h);
  for (const h of ['evil.example.com', 'planner.example.com.evil.net', '', undefined]) assert.ok(!allowedHost(h, get), String(h));
  assert.ok(!allowedHost('planner.example.com', () => ''));
});

