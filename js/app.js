import { h, icon, api, get, state, applyTheme, empty } from './lib.js';
import { searchView, browseView } from './find.js';
import { titleView } from './title.js';
import { libraryView, historyView, updatesView, settingsView } from './shelves.js';
import { readerView } from './reader.js';

const main = document.getElementById('main'), nav = document.getElementById('nav'), reader = document.getElementById('reader');
const LINKS = [['library', 'Library'], ['updates', 'Updates'], ['history', 'History'], ['browse', 'Browse'], ['search', 'Search'], ['settings', 'Settings']];
const VIEWS = { library: libraryView, updates: updatesView, history: historyView, browse: browseView, search: searchView, manga: titleView, settings: (m) => settingsView(m, { signOut }) };
const GUEST_VIEWS = new Set(['browse', 'search', 'manga', 'read']);
let dispose = null, run = 0;

const brand = h('a', { class: 'brand', href: '#/library', 'aria-label': 'Okuma' }, h('img', { src: 'img/icon-small.webp', alt: '' }));
const signin = h('a', { href: '#/signin', 'data-k': 'signin', hidden: true, onclick: (e) => { e.preventDefault(); leaveGuest(); } }, icon('login'), 'Sign in');
nav.append(brand, ...LINKS.map(([k, t]) => h('a', { href: `#/${k}`, 'data-k': k }, icon(k), t)), signin);

const storedGuest = () => { try { return sessionStorage.getItem('okuma:guest') === '1'; } catch { return false; } };
const storedGuestSettings = () => { try { return JSON.parse(sessionStorage.getItem('okuma:guest-settings') || '{}'); } catch { return {}; } };
function applyNav() {
  brand.href = state.guest ? '#/browse' : '#/library';
  nav.querySelectorAll('[data-k]').forEach((a) => {
    if (a.dataset.k === 'signin') a.hidden = !state.guest;
    else a.hidden = state.guest && !GUEST_VIEWS.has(a.dataset.k);
  });
}

async function route() {
  if (!state.user && !state.guest) return login();
  applyNav();
  const [path, qs] = (location.hash.slice(2) || (state.guest ? 'browse' : 'library')).split('?');
  const [view, arg] = path.split('/');
  if (state.guest && !GUEST_VIEWS.has(view)) { location.hash = '#/browse'; return; }
  const my = ++run;
  dispose?.(); dispose = null;
  nav.hidden = false;
  nav.querySelectorAll('[data-k]').forEach((a) => (a.dataset.k === view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const read = view === 'read' && /^\d+$/.test(arg || '');
  const label = LINKS.find((l) => l[0] === view)?.[1];
  document.title = label ? `${label} · Okuma` : 'Okuma';
  if (!read) scrollTo(0, 0);
  // Each page draws into its own box, so a slow answer for the previous page cannot overwrite this one.
  const box = h('div'); main.replaceChildren(box);
  try {
    const d = read ? await readerView(reader, arg, () => { location.hash = state.guest ? '#/browse' : '#/library'; }, (fn) => { dispose = fn; }) : await (VIEWS[view] || libraryView)(box, arg, new URLSearchParams(qs));
    if (d) { if (my === run) dispose = d; else d(); }
  } catch (e) {
    if (my !== run || e.status === 401) return;
    box.replaceChildren(empty('This page did not load', e.message, h('button', { class: 'btn', onclick: route }, 'Try again')));
  }
}

function enterGuest(resume = false) {
  dispose?.(); dispose = null; run++;
  state.user = null; state.guest = true; state.sources = null;
  state.settings = resume ? storedGuestSettings() : {};
  try {
    sessionStorage.setItem('okuma:guest', '1');
    if (!resume) sessionStorage.removeItem('okuma:guest-settings');
  } catch { /* ignore */ }
  applyTheme();
  if (resume) return;
  if (location.hash === '#/browse') route(); else location.hash = '#/browse';
}

function leaveGuest() {
  dispose?.(); dispose = null; run++;
  state.guest = false; state.user = null; state.settings = {};
  try { sessionStorage.removeItem('okuma:guest'); } catch { /* ignore */ }
  applyTheme();
  login();
}

function login(mode = 'signin') {
  dispose?.(); dispose = null; run++;
  state.guest = false;
  try { sessionStorage.removeItem('okuma:guest'); } catch { /* ignore */ }
  nav.hidden = true;
  const register = mode === 'register';
  document.title = `${register ? 'Create account' : 'Sign in'} · Okuma`;
  const err = h('p', { class: 'err', role: 'alert' });
  const btn = h('button', { class: 'btn main' }, register ? 'Create account' : 'Sign in');
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault(); btn.disabled = true; err.textContent = '';
    const raw = Object.fromEntries(new FormData(form));
    if (register && raw.password !== raw.confirm) { err.textContent = 'Passwords do not match.'; btn.disabled = false; return; }
    try {
      const payload = register ? { username: raw.username, password: raw.password } : raw;
      signedIn(await api('POST', register ? '/register' : '/login', payload)); route();
    } catch (x) { err.textContent = x.message; btn.disabled = false; }
  } }, h('img', { src: 'img/icon.webp', alt: '' }), h('h1', {}, register ? 'Create account' : 'Okuma'),
  h('label', { class: 'field' }, h('span', {}, 'Username'), h('input', { name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', placeholder: register ? '3–32 letters, digits, . _ -' : null, minlength: register ? 3 : null, maxlength: register ? 32 : null, required: true })),
  h('label', { class: 'field' }, h('span', {}, 'Password'), h('input', { type: 'password', name: 'password', autocomplete: register ? 'new-password' : 'current-password', minlength: register ? 10 : null, required: true })),
  register && h('label', { class: 'field' }, h('span', {}, 'Confirm password'), h('input', { type: 'password', name: 'confirm', autocomplete: 'new-password', minlength: 10, required: true })),
  err, btn,
  h('button', { type: 'button', class: 'btn quiet guest', onclick: () => enterGuest() }, 'Browse as guest'),
  h('p', { class: 'small soft auth-switch' }, register ? 'Already have an account? ' : 'New here? ',
    h('button', { type: 'button', class: 'more', onclick: () => login(register ? 'signin' : 'register') }, register ? 'Sign in' : 'Create account')));
  main.replaceChildren(h('div', { class: 'login' }, form));
  form.elements.username.focus();
}
const signedIn = (u) => { state.user = u; state.guest = false; state.settings = u.settings || {}; try { sessionStorage.removeItem('okuma:guest'); } catch { /* ignore */ } applyTheme(); };
async function signOut() { await api('POST', '/logout'); state.user = null; state.guest = false; state.sources = null; login(); }

addEventListener('okuma:signedout', () => { if (state.user) { state.user = null; login(); } });
addEventListener('hashchange', route);
get('/me').then(signedIn).catch(() => { if (storedGuest()) enterGuest(true); }).finally(route);
