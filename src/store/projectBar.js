// Opening a saved project from its address (?project=<id>).
import { api } from './api.js';

export const requestedProject = () => new URLSearchParams(location.search).get('project');
export const fetchProject = async (id) => (await api('projects/' + id)).project;
/** after loading, so a page reload keeps the user's later work instead of the saved copy */
export const forgetRequest = () => history.replaceState(null, '', location.pathname);
