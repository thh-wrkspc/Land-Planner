// /api/status, /api/projects, /api/files and /api/maplink.
import { KINDS } from './store.mjs';
import { expandShortLink } from './maplink.mjs';

const MAX_PROJECT = 15 * 1024 * 1024;   // MongoDB's own limit for one document is 16 MB
const MAX_FILE = 25 * 1024 * 1024;

export function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail(413, `Too large (limit ${Math.round(limit / 1048576)} MB).`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function readJson(req, limit) {
  if (!/application\/json/i.test(req.headers['content-type'] || '')) fail(415, 'Send application/json.');
  try { return JSON.parse((await readBody(req, limit)).toString('utf8')); }
  catch (e) { if (e.status) throw e; return fail(400, 'Body is not valid JSON.'); }
}
const cleanName = (n) => String(n || '').trim().slice(0, 120);

export function createApi({ store, files, kinds = KINDS }) {
  const project = async (id) => { const p = await store.getProject(id); return p && kinds.includes(p.kind) ? p : null; };
  return async function api(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const [, , top, id, sub] = url.pathname.split('/');   // '', 'api', top, id, sub
    const m = req.method;
    try {
      if (top === 'status' && m === 'GET') {
        let mongo;
        try { mongo = { ok: true, db: await store.ping() }; } catch (e) { mongo = { ok: false, error: e.message }; }
        return send(res, 200, { mongo, cloudinary: files.info() });
      }

      if (top === 'maplink' && m === 'GET') { const full = await expandShortLink(url.searchParams.get('u')).catch(() => null); return full ? send(res, 200, { url: full }) : fail(404, 'Not a Google Maps link that can be opened.'); }
      if (top === 'projects' && !id) {
        if (m === 'GET') return send(res, 200, { projects: (await store.listProjects()).filter((p) => kinds.includes(p.kind)) });
        if (m === 'POST') {
          const b = await readJson(req, MAX_PROJECT);
          if (!kinds.includes(b.kind)) fail(400, `kind must be ${kinds.join(' or ')}.`);
          if (!cleanName(b.name)) fail(400, 'Give the project a name.');
          if (!b.data || typeof b.data !== 'object') fail(400, 'data is missing.');
          return send(res, 201, await store.createProject({ kind: b.kind, name: cleanName(b.name), data: b.data }));
        }
      }
      if (top === 'projects' && id && !sub) {
        if (m === 'GET') { const p = await project(id); return p ? send(res, 200, { project: p }) : fail(404, 'No such project.'); }
        if (m === 'PUT') {
          const b = await readJson(req, MAX_PROJECT); if (!(await project(id))) fail(404, 'No such project.');
          const saved = await store.updateProject(id, { name: cleanName(b.name), data: b.data, checkpoint: !!b.checkpoint });
          return saved ? send(res, 200, saved) : fail(404, 'No such project.');
        }
        if (m === 'DELETE') {
          if (!(await project(id))) fail(404, 'No such project.');
          // files go first: if Cloudinary refuses, the project stays and nothing is orphaned
          for (const f of await store.listFiles(id)) { await files.remove(f.publicId); await store.removeFile(f.id); }
          await store.deleteProject(id);
          return send(res, 200, { ok: true });
        }
      }
      if (top === 'projects' && ['versions', 'restore'].includes(sub) && !(await project(id))) fail(404, 'No such project.');
      if (top === 'projects' && sub === 'versions' && m === 'GET') return send(res, 200, { versions: await store.listVersions(id) });
      if (top === 'projects' && sub === 'restore' && m === 'POST') {
        const b = await readJson(req, 1024);
        return (await store.restoreVersion(id, b.versionId)) ? send(res, 200, { ok: true }) : fail(404, 'No such version.');
      }
      if (top === 'projects' && sub === 'files') {
        if (!(await project(id))) fail(404, 'No such project.');
        if (m === 'GET') return send(res, 200, { files: await store.listFiles(id) });
        if (m === 'POST') {
          const name = cleanName(url.searchParams.get('name'));
          if (!name) fail(400, 'File name is missing.');
          if (!files.info().configured) fail(503, 'Cloudinary is not set up. Add CLOUDINARY_URL to the .env file.');
          // only this content type, so another website cannot post a form here (it would need a preflight)
          if (req.headers['content-type'] !== 'application/octet-stream') fail(415, 'Send application/octet-stream.');
          const body = await readBody(req, MAX_FILE);
          if (!body.length) fail(400, 'The file is empty.');
          const auto = url.searchParams.get('auto') === '1';
          // generated outputs replace the earlier generated file of the same name; the user's own uploads are never touched
          const older = auto ? (await store.listFiles(id)).filter((f) => f.auto && f.name === name) : [];
          const up = await files.upload(body, { projectId: id, name });
          const made = await store.addFile({ projectId: id, name, auto, ...up });
          for (const f of older) { await files.remove(f.publicId); await store.removeFile(f.id); }
          return send(res, 201, { id: made });
        }
      }
      if (top === 'files' && id) {
        const f = await store.getFile(id);
        if (!f || !(await project(f.projectId))) fail(404, 'No such file.');
        if (sub === 'download' && m === 'GET') { res.writeHead(302, { location: files.downloadUrl(f.publicId), 'cache-control': 'no-store' }); return res.end(); }
        if (!sub && m === 'DELETE') { await files.remove(f.publicId); await store.removeFile(f.id); return send(res, 200, { ok: true }); }
      }
      return send(res, 404, { error: 'Unknown API route.' });
    } catch (e) {
      const mongoDown = e.name === 'MongoServerSelectionError' || e.name === 'MongoNetworkError';
      send(res, mongoDown ? 503 : e.status || 500, { error: mongoDown ? 'MongoDB is not running on this computer (start the MongoDB service).' : e.message });
    }
  };
}
