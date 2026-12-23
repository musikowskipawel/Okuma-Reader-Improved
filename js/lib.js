// Small helpers shared by every view.
export const state = { user: null, guest: false, settings: {}, sources: null };

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value' || k === 'checked' || k === 'htmlFor') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((x) => x != null && x !== false));
  return el;
}
const ICONS = {
  library: 'M4 4h4v16H4zM10 4h4v16h-4zM16.2 4.6l3.8-.9 3 15.5-3.8.8z', updates: 'M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5',
  history: 'M12 7v5l3.5 2M12 3a9 9 0 1 1-8.5 6M3.2 4v5h5', browse: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15.5 8.5l-2 5-5 2 2-5z',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L21 21', settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4',
  upto: 'M12 4v11M7 10.5l5 5 5-5M5 20h14', close: 'M5 5l14 14M19 5L5 19', star: 'M12 3.5l2.6 5.5 6 .8-4.4 4.1 1.1 6L12 17l-5.3 2.9 1.1-6L3.400 9.800l6-.8z', check: 'M4 12.500l5.500 5.500L20 6.500',
  heart: 'M12 20S3.500 15 3.500 8.800A4.600 4.600 0 0 1 12 6.300a4.600 4.600 0 0 1 8.500 2.500C20.500 15 12 20 12 20z', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', back: 'M14 5l-7 7 7 7',
  login: 'M9 4H5v16h4M13 8l4 4-4 4M17 12H9',
};
export function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', ICONS[name]); s.append(p);
  return s;
}

export class ApiError extends Error { constructor(status, m) { super(m); this.status = status; } }
export async function api(method, path, body, opts = {}) {
  let r;
  try {
    r = await fetch('api' + path, { method, headers: { 'x-okuma': '1', ...(method === 'POST' || method === 'PUT' ? { 'content-type': 'application/json' } : {}) }, body: method === 'POST' || method === 'PUT' ? JSON.stringify(body || {}) : undefined, ...opts });
  } catch (e) { if (e.name === 'AbortError') throw e; throw new ApiError(0, 'No connection to the server.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && path !== '/login') dispatchEvent(new Event('okuma:signedout'));
    throw new ApiError(r.status, data.error || 'The server did not answer properly.');
  }
  return data;
}
export const get = (p, opts) => api('GET', p, null, opts);

let toastTimer;
export function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3200);
}
/** Run an action from a click and show the reason when it fails. */
export const act = (fn) => async (e) => {
  const b = e?.currentTarget;
  if (b?.tagName === 'BUTTON') b.disabled = true;
  try { await fn(e); } catch (err) { toast(err.message); } finally { if (b?.tagName === 'BUTTON') b.disabled = false; }
};

export const cover = (id, badge) => h('span', { class: 'cover' },
  h('img', { src: `api/img/cover/${id}`, alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => e.target.classList.add('broken') }), badge);
export const busy = () => h('div', { class: 'busy', role: 'status', 'aria-label': 'Loading' });
export const empty = (title, text, ...more) => h('div', { class: 'empty' }, h('h2', {}, title), text && h('p', { class: 'soft' }, text), more);
export const opts = (list, cur) => list.map(([v, t]) => { const o = h('option', { value: v }, t); o.selected = String(v) === String(cur); return o; });

export const day = (t) => {
  const d = new Date(t), n = new Date(), a = new Date(n.getFullYear(), n.getMonth(), n.getDate());
  const diff = Math.round((a - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
};
export const time = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

let saveTimer;
export function saveSettings(patch) {
  Object.assign(state.settings, patch);
  if (state.guest) {
    try { sessionStorage.setItem('okuma:guest-settings', JSON.stringify(state.settings)); } catch { /* ignore */ }
    return;
  }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => api('PUT', '/me/settings', state.settings).catch((e) => toast(e.message)), 400);
}
export async function loadSources() {
  if (!state.sources?.length) state.sources = await get('/sources');
  return state.sources;
}
export const activeSources = () => (state.sources || []).filter((s) => !(state.settings.hidden || []).includes(s.id));
export const applyTheme = () => { document.body.classList.toggle('lightTheme', state.settings.theme === 'light'); document.body.classList.toggle('darkTheme', state.settings.theme !== 'light'); };
