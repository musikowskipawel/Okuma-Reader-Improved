// Library, updates, history and settings.
import { h, icon, api, get, act, toast, busy, empty, cover, opts, day, time, state, saveSettings, loadSources, applyTheme } from './lib.js';

const SORTS = { title: ['Title', (a, b) => a.title.localeCompare(b.title)], read: ['Last read', (a, b) => (b.lastRead || 0) - (a.lastRead || 0)], unread: ['Most unread', (a, b) => b.unread - a.unread], latest: ['Latest chapter', (a, b) => (b.latest || 0) - (a.latest || 0)], added: ['Date added', (a, b) => b.added - a.added] };

export async function libraryView(main) {
  main.replaceChildren(busy());
  await loadSources().catch(() => {});
  const lib = await get('/library');
  if (!lib.items.length && !lib.categories.length) {
    return void main.replaceChildren(h('div', { class: 'head' }, h('h1', {}, 'Library')), empty('Your library is empty', 'Titles you add show up here with their unread chapters.', h('a', { class: 'btn main', href: '#/search' }, icon('search'), 'Find something to read'), h('a', { class: 'btn quiet', href: '#/browse' }, 'Browse popular titles')));
  }
  const s = state.settings;
  let q = '', cat = lib.categories.some((c) => c.id === s.cat) ? s.cat : 0, show = s.libShow || 'all';
  const grid = h('div', { class: 'grid' }), tabs = h('div', { class: 'chips' }), note = h('div');
  const draw = () => {
    tabs.replaceChildren(...(lib.categories.length ? [{ id: 0, name: 'All' }, ...lib.categories] : []).map((c) => h('button', { class: 'chip', 'aria-pressed': String(cat === c.id), onclick: () => { cat = c.id; saveSettings({ cat }); draw(); } }, c.name, h('b', {}, String(lib.items.filter((i) => !c.id || i.categoryId === c.id).length)))),
      h('button', { class: 'chip', onclick: act(async () => { const name = prompt('Name of the new category'); if (!name?.trim()) return; const { id } = await api('POST', '/categories', { name }); lib.categories.push({ id, name: name.trim() }); cat = id; draw(); }) }, '+ Category'),
      cat ? h('button', { class: 'chip', onclick: act(async () => { const c = lib.categories.find((x) => x.id === cat); const name = prompt('Rename category', c.name); if (!name?.trim()) return; await api('PUT', `/categories/${cat}`, { name }); c.name = name.trim(); draw(); }) }, 'Rename') : '',
      cat ? h('button', { class: 'chip', onclick: act(async () => { if (!confirm('Delete this category? Its titles stay in your library.')) return; await api('DELETE', `/categories/${cat}`); lib.categories = lib.categories.filter((c) => c.id !== cat); lib.items.forEach((i) => { if (i.categoryId === cat) i.categoryId = null; }); cat = 0; draw(); }) }, 'Delete') : '');
    const xs = lib.items.filter((i) => (!cat || i.categoryId === cat) && (show !== 'unread' || i.unread) && (show !== 'started' || i.started) && (show !== 'new' || !i.started) && (show !== 'marked' || i.bookmarks) && (!q || (i.title + ' ' + (i.author || '') + ' ' + i.genres.join(' ')).toLowerCase().includes(q))).sort((SORTS[s.libSort] || SORTS.title)[1]);
    grid.replaceChildren(...xs.map((i) => h('a', { class: 'vol', href: `#/manga/${i.id}` }, cover(i.id, i.unread > 0 && h('span', { class: 'badge', title: `${i.unread} unread` }, String(i.unread))), h('span', { class: 'name' }, i.title), h('span', { class: 'sub' }, i.source))));
    note.replaceChildren(xs.length ? '' : empty('No titles match', cat ? 'Open a title from your library and set its category there.' : 'Change the filter to see more.'));
  };
  main.replaceChildren(h('div', { class: 'head' }, h('h1', {}, 'Library'),
    h('input', { type: 'search', placeholder: 'Filter', 'aria-label': 'Filter library', oninput: (e) => { q = e.target.value.trim().toLowerCase(); draw(); } }),
    h('select', { 'aria-label': 'Show', onchange: (e) => { show = e.target.value; saveSettings({ libShow: show }); draw(); } }, opts([['all', 'Everything'], ['unread', 'Unread'], ['started', 'Started'], ['new', 'Not started'], ['marked', 'Bookmarked']], show)),
    h('select', { 'aria-label': 'Sort by', onchange: (e) => { saveSettings({ libSort: e.target.value }); draw(); } }, opts(Object.entries(SORTS).map(([k, v]) => [k, v[0]]), s.libSort || 'title'))), tabs, h('br'), grid, note);
  draw();
}

const grouped = (items, at, line) => { let prev; return items.flatMap((i) => { const d = day(i[at]); const out = d === prev ? [line(i)] : [h('h2', { class: 'day' }, d), line(i)]; prev = d; return out; }); };

export async function historyView(main) {
  main.replaceChildren(busy());
  await loadSources().catch(() => {});
  const list = h('div'), foot = h('div');
  let items = await get('/history');
  const line = (i) => { const el = h('div', { class: 'line' }, h('a', { href: `#/manga/${i.id}`, 'aria-label': i.title }, cover(i.id)),
    h('a', { class: 't', href: `#/read/${i.chapterId}` }, h('b', {}, i.title), h('span', { class: 'soft small' }, `${i.chapter} · ${i.read ? 'Finished' : `Page ${i.page + 1} of ${i.pages}`} · ${time(i.readAt)}`)),
    h('button', { class: 'btn quiet icon', 'aria-label': `Remove ${i.title} from history`, onclick: act(async () => { await api('DELETE', `/history/${i.id}`); items = items.filter((x) => x.id !== i.id); draw(); }) }, icon('trash'))); return el; };
  const draw = () => {
    list.replaceChildren(...(items.length ? grouped(items, 'readAt', line) : [empty('Nothing read yet', state.settings.incognito ? 'Incognito mode is on, so chapters you open are not recorded.' : 'Chapters you open are listed here so you can pick up where you stopped.')]));
    foot.replaceChildren(items.length && items.length % 60 === 0 ? h('button', { class: 'btn', onclick: act(async () => { items = items.concat(await get(`/history?before=${items.at(-1).readAt}`)); draw(); }) }, 'Load older') : '');
  };
  main.replaceChildren(h('div', { class: 'head' }, h('h1', {}, 'History'), items.length ? h('button', { class: 'btn quiet', onclick: act(async () => { if (!confirm('Clear your whole reading history? Read marks stay.')) return; await api('DELETE', '/history'); items = []; draw(); }) }, 'Clear history') : ''), list, foot);
  draw();
}

export async function updatesView(main) {
  main.replaceChildren(busy());
  await loadSources().catch(() => {});
  let timer, alive = true, d = await get('/updates');
  const list = h('div'), info = h('p', { class: 'soft' });
  const btn = h('button', { class: 'btn', onclick: act(async () => { d.job = await api('POST', '/updates/refresh'); draw(); poll(); }) }, icon('updates'), 'Check now');
  const draw = () => {
    info.textContent = d.job.running ? `Checking ${d.job.done} of ${d.job.total} titles…` : 'Your library is checked every 6 hours.';
    list.replaceChildren(...(d.items.length ? grouped(d.items, 'seen', (i) => h('div', { class: `line${i.read ? ' done' : ''}` }, h('a', { href: `#/manga/${i.id}`, 'aria-label': i.title }, cover(i.id)), h('a', { class: 't', href: `#/read/${i.chapterId}` }, h('b', {}, i.title), h('span', { class: 'soft small' }, `${i.chapter} · ${i.source}`)))) : [empty('No new chapters yet', 'New chapters of titles in your library appear here after you add them.')]));
  };
  const poll = () => { clearTimeout(timer); if (d.job.running) timer = setTimeout(async () => { try { d = await get('/updates'); } catch { /* next round */ } if (alive) { draw(); poll(); } }, 1500); };
  main.replaceChildren(h('div', { class: 'head' }, h('h1', {}, 'Updates'), btn), info, list);
  draw(); poll();
  return () => { alive = false; clearTimeout(timer); };
}

export async function settingsView(main, { signOut }) {
  main.replaceChildren(busy());
  const sources = await loadSources().catch(() => []);
  const s = state.settings;
  const check = (label, on, fn) => h('label', { class: 'opt' }, h('span', {}, label), h('input', { type: 'checkbox', checked: on, onchange: (e) => fn(e.target.checked) }));
  const field = (label, attrs) => h('label', { class: 'field' }, h('span', {}, label), h('input', attrs));
  const data = (f) => Object.fromEntries(new FormData(f));
  const pw = h('form', { onsubmit: async (e) => { e.preventDefault(); try { await api('POST', '/me/password', data(pw)); pw.reset(); toast('Password changed. Other devices were signed out.'); } catch (err) { toast(err.message); } } },
    h('input', { name: 'username', autocomplete: 'username', value: state.user.username, hidden: true }),
    field('Current password', { type: 'password', name: 'current', autocomplete: 'current-password', required: true }), field('New password (10 characters or more)', { type: 'password', name: 'next', autocomplete: 'new-password', minlength: 10, required: true }), h('button', { class: 'btn' }, 'Change password'));
  const users = h('div');
  const tempBox = h('div', { 'aria-live': 'polite' });
  const mine = h('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Your own password' });
  const confirmWith = () => { if (!mine.value) { mine.focus(); throw new Error('Enter your own password first, at the top of Accounts.'); } return mine.value; };
  const showTemp = (username, password) => {
    const copy = h('button', { class: 'btn quiet', onclick: act(async () => { await navigator.clipboard.writeText(password); toast('Temporary password copied'); }) }, 'Copy');
    tempBox.replaceChildren(h('div', { class: 'note temp-pw' }, h('span', {}, `Temporary password for ${username}: `), h('code', {}, password), copy,
      h('p', { class: 'small soft' }, 'Share it with them; their old sessions were signed out and they can change it in Settings.')));
  };
  const drawUsers = async () => {
    const list = await get('/users');
    users.replaceChildren(...list.map((u) => h('div', { class: 'opt' }, h('span', {}, u.username, h('span', { class: 'soft small' }, ` ${u.isAdmin ? 'admin, ' : ''}${u.titles} in library`)),
      u.username === state.user.username ? '' : h('span', {}, h('button', { class: 'btn quiet', onclick: act(async () => { const confirm = confirmWith(); const password = prompt(`New password for ${u.username} (10 characters or more)`); if (!password) return; await api('PUT', `/users/${u.id}/password`, { password, confirm }); toast('Password set'); }) }, 'Set password'), ' ',
        h('button', { class: 'btn quiet', onclick: act(async () => { const confirm = confirmWith(); const d = await api('POST', `/users/${u.id}/password/generate`, { confirm }); showTemp(d.username, d.password); }) }, 'Generate password'), ' ',
        h('button', { class: 'btn quiet', onclick: act(async () => { const pass = confirmWith(); if (!confirm(`Delete ${u.username} with their library and history? This cannot be undone.`)) return; await api('POST', `/users/${u.id}/delete`, { confirm: pass }); await drawUsers(); }) }, 'Delete')))));
  };
  const add = h('form', { onsubmit: async (e) => { e.preventDefault(); try { await api('POST', '/users', { ...data(add), confirm: confirmWith() }); add.reset(); toast('Account created'); await drawUsers(); } catch (err) { toast(err.message); } } }, h('br'), field('Username', { name: 'username', required: true, minlength: 3, maxlength: 32, autocomplete: 'off' }), field('Password (10 characters or more)', { type: 'password', name: 'password', required: true, minlength: 10, autocomplete: 'new-password' }), h('button', { class: 'btn' }, 'Create account'));

  main.replaceChildren(h('div', { class: 'head' }, h('h1', {}, 'Settings'), h('span', { class: 'soft' }, `Signed in as ${state.user.username}`), h('button', { class: 'btn', onclick: act(signOut) }, 'Sign out')),
    h('section', { class: 'box' }, h('h2', {}, 'General'),
      check('Light theme', s.theme === 'light', (v) => { saveSettings({ theme: v ? 'light' : 'dark' }); applyTheme(); }),
      check('Incognito: do not record history or progress', !!s.incognito, (v) => saveSettings({ incognito: v })),
      h('p', { class: 'small soft' }, 'Reading mode, direction and paper effects are in the reader, under the gear.')),
    h('section', { class: 'box' }, h('h2', {}, 'Sources used in search'), sources.length ? sources.map((x) => check(x.name, !(s.hidden || []).includes(x.id), (v) => saveSettings({ hidden: v ? (s.hidden || []).filter((i) => i !== x.id) : [...(s.hidden || []), x.id] }))) : 'The reading engine is starting.'),
    h('section', { class: 'box' }, h('h2', {}, 'Password'), pw),
    h('section', { class: 'box' }, h('h2', {}, 'Your data'), h('p', { class: 'soft' }, 'Library, history and reading progress as a JSON file.'), h('br'), h('button', { class: 'btn', onclick: act(async () => { const blob = new Blob([JSON.stringify(await get('/me/export'), null, 2)], { type: 'application/json' }); const a = h('a', { href: URL.createObjectURL(blob), download: 'okuma-export.json' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }) }, 'Export')),
    state.user.isAdmin ? h('section', { class: 'box' }, h('h2', {}, 'Accounts'), h('label', { class: 'field' }, h('span', {}, 'Your own password, needed for every change here'), mine), tempBox, users, add) : '');
  if (state.user.isAdmin) await drawUsers();
}
