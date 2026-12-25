// Files of one saved project (stored on Cloudinary): upload, download, delete.
import { api, el, kb } from './api.js';

export async function openFiles(projectId, projectName) {
  const list = el('ul.cp-files');
  const note = el('p.cp-note');
  const input = el('input', { type: 'file', multiple: true, 'aria-label': 'Upload files' });
  const dlg = el('dialog.cp-dlg', {},
    el('h2', {}, 'Files: ' + projectName), note, list, input,
    el('div.cp-row', {}, el('button', { type: 'button', onclick: () => dlg.close() }, 'Close')));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();

  async function refresh() {
    try {
      const [{ files }, status] = await Promise.all([api(`projects/${projectId}/files`), api('status')]);
      input.disabled = !status.cloudinary.configured;
      note.textContent = status.cloudinary.configured ? '' : 'Cloudinary is not set up yet. Add CLOUDINARY_URL to the .env file, then open this again.';
      list.replaceChildren(...(files.length ? files.map((f) => el('li', {},
        el('a', { href: `/api/files/${f.id}/download` }, f.name), el('span', {}, kb(f.bytes)),
        el('button', { type: 'button', onclick: async () => {
          if (!confirm(`Delete "${f.name}" from Cloudinary? This cannot be undone.`)) return;
          try { await api('files/' + f.id, { method: 'DELETE' }); await refresh(); } catch (e) { note.textContent = e.message; }
        } }, 'Delete'))) : [el('li', {}, 'No files yet.')]));
    } catch (e) { note.textContent = e.message; }
  }
  input.addEventListener('change', async () => {
    input.disabled = true;
    try {
      for (const file of input.files) {
        note.textContent = `Uploading ${file.name} ...`;
        await api(`projects/${projectId}/files?name=${encodeURIComponent(file.name)}`, { method: 'POST', file });
      }
      input.value = '';
      await refresh();
    } catch (e) { note.textContent = e.message; input.disabled = false; }
  });
  await refresh();
}

/** used by the dialog and the project buttons inside the two tools, which have their own style sheets */
export function injectStyles() {
  if (document.getElementById('cp-styles')) return;
  document.head.append(el('style', { id: 'cp-styles' }, `
.cp-home,.cp-btn,.cp-dlg button{font:600 13px/1 Inter,"Segoe UI",system-ui,sans-serif;height:32px;padding:0 16px;display:inline-flex;align-items:center;border-radius:999px;cursor:pointer;text-decoration:none;
  border:1px solid var(--line,#e4e4df);background:var(--surface,var(--card,#fff));color:var(--text,var(--ink,#17191b))}
.cp-dlg button{border-color:var(--edge,#d6d0ca);background:var(--btn,var(--surface,var(--card,#fff)))}.cp-dlg input[type=file]{height:auto;padding:8px;max-width:100%}
.cp-home,.cp-btn{gap:8px;border-color:transparent;background:transparent}
.cp-home svg{color:var(--accent,var(--acc,#7b1e3a))}
.cp-home:hover,.cp-btn:hover,.cp-dlg button:hover{border-color:var(--accent,var(--acc,#7b1e3a))}
.cp-dlg{width:min(520px,92vw);border:1px solid var(--line,#e4e4df);border-radius:16px;padding:24px;background:var(--surface,var(--card,#fff));color:var(--text,var(--ink,#17191b));font:14px/1.5 Inter,"Segoe UI",system-ui,sans-serif}
.cp-dlg::backdrop{background:#0006}
.cp-dlg h2{margin:0 0 16px;font-size:18px;letter-spacing:-.02em}
.cp-files{list-style:none;margin:0 0 16px;padding:0;max-height:40vh;overflow:auto}
.cp-files li{display:flex;gap:16px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line,#e4e4df)}
.cp-files a{flex:1;color:var(--accent,var(--acc,#7b1e3a));overflow-wrap:anywhere}
.cp-note:empty{display:none}
.cp-state{font:12px/1.3 Inter,"Segoe UI",system-ui,sans-serif;color:var(--text-3,var(--mut,#6c7178));max-width:200px;padding:0 8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cp-state:empty{display:none}
.cp-state.bad{color:var(--bad,#b4302a)}
.cp-row{display:flex;justify-content:flex-end;margin-top:16px}
.cp-dlg.wide{width:min(720px,94vw);max-height:86vh}
.cp-dlg h3{margin:8px 0;font-size:13px;letter-spacing:0;color:var(--text-2,var(--mut,#6c7178))}
.cp-dlg details summary{cursor:pointer;padding:8px 0;font-weight:600}
.cp-files li.cp-project{flex-wrap:wrap;gap:8px}
.cp-project .grow{flex:1 1 200px;min-width:0;display:flex;flex-direction:column}
.cp-project strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cp-project small{color:var(--text-3,var(--mut,#6c7178))}
.cp-files .grow{flex:1;min-width:0}
@media (max-width:600px){.cp-project .grow{flex-basis:100%}.cp-dlg.wide{padding:16px}}
`));
}
