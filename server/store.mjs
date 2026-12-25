// Local MongoDB: saved projects and the list of files attached to them.
import { MongoClient, ObjectId } from 'mongodb';
import { getEnv as env } from './env.mjs';

export const KINDS = ['colony'];
const HISTORY = 10;                 // older versions kept per project
const oid = (id) => (/^[a-f0-9]{24}$/i.test(String(id)) ? new ObjectId(String(id)) : null);
const out = (d) => { if (!d) return null; const { _id, ...rest } = d; return { id: String(_id), ...rest }; };

export function createStore(getEnv = env) {
  let connecting = null;
  const db = () => (connecting ||= (async () => {
    const client = new MongoClient(getEnv('MONGODB_URI') || 'mongodb://127.0.0.1:27017', { serverSelectionTimeoutMS: 2500 });
    try {
      await client.connect();
      const d = client.db(getEnv('MONGODB_DB') || 'land_planner');
      await d.collection('files').createIndex({ projectId: 1 });
      await d.collection('versions').createIndex({ projectId: 1, savedAt: -1 });
      return Object.assign(d, { client });
    } catch (e) { await client.close().catch(() => {}); throw e; }
  })().catch((e) => { connecting = null; throw e; }));
  const projects = async () => (await db()).collection('projects');
  const files = async () => (await db()).collection('files');
  const versions = async () => (await db()).collection('versions');

  /** what is told about a version without sending its megabytes: `stamp` names the set of plans it holds */
  const ABOUT = { stamp: '$data.result.stamp', plots: { $map: { input: { $ifNull: ['$data.result.variants', []] }, in: { $size: { $ifNull: ['$$this.plots', []] } } } } };
  const about = async (projectId) => (await versions()).aggregate([{ $match: { projectId } }, { $project: { projectId: 1, savedAt: 1, keptAt: 1, ...ABOUT } }, { $sort: { keptAt: -1 } }]).toArray();

  /** keep the project as it is now in its history: always before a new generation. Smaller edits are not kept: a colony is known by its plans */
  async function keepVersion(doc, always) {
    const v = await versions(), projectId = String(doc._id);
    if (!always) return;
    await v.insertOne({ projectId, savedAt: doc.updatedAt, keptAt: new Date(), data: doc.data });
    const all = await about(projectId), over = all.length - HISTORY; if (over <= 0) return;
    const again = all.filter((o, i) => o.stamp && all.slice(0, i).some((n) => n.stamp === o.stamp)), rest = all.filter((o) => !again.includes(o));   // the same plans kept twice go before plans that are kept once
    await v.deleteMany({ _id: { $in: [...rest, ...again].slice(-over).map((o) => o._id) } });
  }

  return {
    async ping() { const d = await db(); await d.command({ ping: 1 }); return d.databaseName; },
    async listProjects() {
      return (await (await projects()).find({}, { projection: { data: 0 } }).sort({ updatedAt: -1 }).toArray()).map(out);
    },
    async getProject(id) { const _id = oid(id); return _id ? out(await (await projects()).findOne({ _id })) : null; },
    async createProject({ kind, name, data }) {
      const now = new Date(), doc = { kind, name, data, createdAt: now, updatedAt: now };
      const r = await (await projects()).insertOne(doc);
      return { id: String(r.insertedId), updatedAt: now };
    },
    /** `data` is merged key by key, so a save that has no layout result does not wipe the stored one */
    async updateProject(id, { name, data, checkpoint }) {
      const _id = oid(id); if (!_id) return null;
      const before = await (await projects()).findOne({ _id });
      if (!before) return null;
      const set = { updatedAt: new Date() };
      if (name) set.name = name;
      if (data) {
        await keepVersion(before, checkpoint);
        for (const [k, v] of Object.entries(data)) if (/^[A-Za-z0-9_]+$/.test(k)) set['data.' + k] = v;
      }
      await (await projects()).updateOne({ _id }, { $set: set });
      return { id, updatedAt: set.updatedAt };
    },
    async listVersions(id) {
      return (await about(String(id))).map(out);
    },
    async restoreVersion(id, versionId) {
      const _id = oid(id), vid = oid(versionId);
      const doc = _id && await (await projects()).findOne({ _id });
      const old = vid && await (await versions()).findOne({ _id: vid, projectId: String(id) });
      if (!doc || !old) return false;
      await keepVersion(doc, true);                       // restoring can be undone
      await (await projects()).updateOne({ _id }, { $set: { data: old.data, updatedAt: new Date() } });
      return true;
    },
    async deleteProject(id) {
      const _id = oid(id); if (!_id) return false;
      await (await versions()).deleteMany({ projectId: String(id) });
      return (await (await projects()).deleteOne({ _id })).deletedCount > 0;
    },
    async listFiles(projectId) { return (await (await files()).find({ projectId: String(projectId) }).sort({ createdAt: -1 }).toArray()).map(out); },
    async addFile(doc) { const r = await (await files()).insertOne({ ...doc, createdAt: new Date() }); return String(r.insertedId); },
    async getFile(id) { const _id = oid(id); return _id ? out(await (await files()).findOne({ _id })) : null; },
    async removeFile(id) { const _id = oid(id); if (_id) await (await files()).deleteOne({ _id }); },
    async close() { if (!connecting) return; const d = await connecting.catch(() => null); connecting = null; await d?.client.close(); },
  };
}
