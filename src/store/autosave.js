// Everything is saved to MongoDB by itself: a check every 1.5 s, and again when the page is left. No Save button.
import { api, saveProject } from './api.js';

const EVERY = 1500;
const VOLATILE = new Set(['storeId', 'savedAt', 'editedAt']);
/** what counts as a change: a layout result is known by its stamp, so megabytes are not compared every time */
const signature = (data) => JSON.stringify(data, (k, v) => (VOLATILE.has(k) ? undefined : k === 'result' && v ? v.stamp || 1 : v));
const syncKey = (id) => 'colony:synced:' + id;

/** remember which saved version this browser is up to date with */
export const markSynced = (id, updatedAt) => { try { localStorage.setItem(syncKey(id), updatedAt); } catch { /* storage full */ } };
/** true when the project was changed elsewhere (history restore, another tab or browser) since this one last saved it */
export const changedElsewhere = (project) => {
  let seen = null; try { seen = localStorage.getItem(syncKey(project.id)); } catch { /* blocked */ }
  return !!seen && project.updatedAt > seen;
};

/**
 * @param {{
 *   kind: 'colony',
 *   snapshot: () => ({name:string, data:object}|null),
 *   getId: () => string|undefined, setId: (id:string) => void,
 *   status: (text:string, bad?:boolean) => void,
 *   busy?: () => boolean,
 *   outputs?: () => ({name:string, text:string}[]),
 *   source?: () => File|null          the drawing the user gave for what is on screen; it is kept with the project's files
 * }} tool
 */
export function autosave(tool) {
  let last = null, stamp, running = null, timer = null, checkpoint = false, held = false;
  let given = null, uploading = false;                       // the drawing already sent, and the project it went to

  async function write() {
    if (held) return;                  // the project is being deleted or put back to an earlier version
    const snap = tool.snapshot();
    if (!snap) return;
    const mark = signature(snap.data), newStamp = snap.data.result?.stamp ?? null;
    const regenerated = stamp !== undefined && newStamp !== stamp;
    const newDrawing = tool.source?.() && !tool.getId();     // the same drawing given again starts a project of its own
    if (mark === last && !checkpoint && !newDrawing) return;
    tool.status('Saving ...');
    try {
      const saved = await saveProject({ id: tool.getId(), kind: tool.kind, name: snap.name, data: snap.data, checkpoint: checkpoint || regenerated });
      if (saved.id !== tool.getId()) tool.setId(saved.id);
      markSynced(saved.id, saved.updatedAt);
      const fresh = checkpoint || (newStamp && newStamp !== stamp);
      last = mark; stamp = newStamp; checkpoint = false;
      if (given?.failed) given = null;                       // the next save tries the drawing again
      tool.status('Saved ✓');
      if (fresh) keepOutputs(saved.id).catch((e) => tool.status('Design saved; files not uploaded: ' + e.message, true));
    } catch (e) { tool.status('Not saved: ' + e.message, true); }
  }
  const flush = () => (running ||= write().then(keepSource).finally(() => { running = null; }));

  /** the drawing the project was made from, sent once for each project */
  async function keepSource() {
    const file = tool.source?.(), id = tool.getId();
    if (!file || !id || held || (given?.file === file && given.id === id)) return;
    given = { file, id }; uploading = true;
    try {
      if (!(await api('status')).cloudinary.configured) return;
      tool.status(`Uploading ${file.name} ...`);
      await api(`projects/${id}/files?auto=1&name=${encodeURIComponent(file.name)}`, { method: 'POST', file });
      tool.status('Saved ✓ with your drawing');
    } catch (e) { given.failed = true; tool.status('Design saved; drawing not uploaded: ' + e.message, true); }
    finally { uploading = false; }
  }

  /** the generated drawings and schedules go to Cloudinary too, replacing the previous set */
  async function keepOutputs(id) {
    const files = tool.outputs?.() || [];
    if (!files.length || !(await api('status')).cloudinary.configured) return;
    tool.status('Uploading outputs ...');
    for (const f of files) await api(`projects/${id}/files?auto=1&name=${encodeURIComponent(f.name)}`, { method: 'POST', file: f.text });
    tool.status('Saved ✓ with output files');
  }

  const unsaved = () => { if (!timer || held) return false; const snap = tool.snapshot(); return !!snap && signature(snap.data) !== last; };
  const leaving = () => { document.activeElement?.blur?.(); return flush(); };   // blur: a half-typed field fires its change first
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') leaving(); });
  window.addEventListener('pagehide', leaving);
  // ask before leaving while a generation runs or an edit is not saved yet (a large save cannot finish after the tab is gone)
  window.addEventListener('beforeunload', (e) => { if (tool.busy?.() || uploading) return e.preventDefault(); if (unsaved()) { flush(); e.preventDefault(); } });

  return {
    /**
     * Start watching, once the page has loaded its state. `changed` = false means what is on screen is an untouched
     * example: it becomes a saved project only when the user changes something.
     */
    start(changed = true) {
      const snap = tool.snapshot();
      if (snap && (tool.getId() || !changed)) { stamp = snap.data.result?.stamp ?? null; if (!changed) last = signature(snap.data); }
      else stamp = null;
      timer ||= setInterval(flush, EVERY);
    },
    /** call right after a generation: the previous design goes to History and the new files are uploaded */
    checkpoint() { checkpoint = true; },
    async flush() { if (!timer) return; await running; await flush(); },
    hold(on) { held = on; },
  };
}
