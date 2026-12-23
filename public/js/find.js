// Search across all sources, and browsing one source, both with a preview beside the results.
import { h, icon, get, act, busy, empty, cover, opts, state, loadSources, activeSources, saveSettings } from './lib.js';
import { titlePanel } from './title.js';

const norm = (t) => t.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\((official|digital|color|colored|full color|webtoon|manga|manhwa)[^)]*\)/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
let last = null; // keeps the last search, so coming back from a chapter is instant

function withPreview(results, params, route) {
  const split = h('div', { class: 'split' }, results);
  let panel = null, opener = null;
  const setUrl = (id) => { const p = new URLSearchParams(params()); if (id) p.set('m', id); history.replaceState(null, '', `#/${route}?${p}`); };
  const close = () => { panel?.dispose(); panel?.remove(); panel = null; split.classList.remove('open'); document.body.classList.remove('previewing'); split.querySelectorAll('.vol[aria-pressed=true]').forEach((v) => v.setAttribute('aria-pressed', 'false')); setUrl(); opener?.focus(); };
  const open = (id, alternatives = [], from, skipped = []) => {
    panel?.dispose(); panel?.remove();
    if (from) opener = from;
    panel = titlePanel(id, { alternatives, skipped, onClose: close, onSwitch: (n, tried = null) => open(n, alternatives, null, tried), // tried is null when the reader picked the source
      onLibrary: (mid, on) => split.querySelectorAll(`[data-ids~="${mid}"]`).forEach((v) => { v.querySelector('.own')?.remove(); if (on) v.querySelector('.cover').append(h('span', { class: 'badge own' }, 'In library')); }) });
    split.append(panel); split.classList.add('open'); document.body.classList.add('previewing');
    split.querySelectorAll('.vol').forEach((v) => v.setAttribute('aria-pressed', String((v.dataset.ids || '').split(' ').includes(String(id)))));
    setUrl(id);
    if (from) panel.querySelector('.close')?.focus({ preventScroll: true });
  };
  const onKey = (e) => { if (e.key === 'Escape' && panel) close(); };
  addEventListener('keydown', onKey);
  return { split, open, dispose() { panel?.dispose(); removeEventListener('keydown', onKey); document.body.classList.remove('previewing'); } };
}

const vol = (items, sub, open) => {
  const it = items[0];
  return h('button', { class: 'vol', 'aria-pressed': 'false', 'data-ids': items.map((i) => i.id).join(' '), onclick: (e) => open(it.id, items, e.currentTarget) },
    cover(it.id, items.some((i) => i.inLibrary) && h('span', { class: 'badge own' }, 'In library')), h('span', { class: 'name' }, it.title), h('span', { class: 'sub' }, sub));
};

export async function searchView(main, _arg, query) {
  main.replaceChildren(busy());
  await loadSources();
  const q = (query.get('q') || '').trim();
  const input = h('input', { type: 'search', name: 'q', value: q, placeholder: 'Title of a manga, manhwa or webtoon', 'aria-label': 'Search all sources', autocomplete: 'off', maxlength: 120 });
  const form = h('form', { class: 'searchbar', role: 'search', onsubmit: (e) => { e.preventDefault(); const v = input.value.trim(); if (v) { if (v === q) last = null; const to = `#/search?q=${encodeURIComponent(v)}`; if (location.hash === to) dispatchEvent(new Event('hashchange')); else location.hash = to; } } }, input, h('button', { class: 'btn main', 'aria-label': 'Search' }, icon('search'), 'Search'));
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Sources' });
  const results = h('div', { 'aria-live': 'off' });
  if (!q) {
    main.replaceChildren(h('div', { class: 'head' }, h('h1', {}, 'Search')), form, empty('Search every source at once', `Type a title and pick a result to preview its chapters. ${activeSources().length} sources are switched on.`));
    input.focus();
    return;
  }

  const sources = activeSources();
  if (!last || last.q !== q) last = { q, bySource: new Map(sources.map((s) => [s.id, { s, status: 'wait', items: [] }])), only: null };
  const run = last;
  const ctl = new AbortController();
  const view = withPreview(results, () => ({ q }), 'search');
  const group = h('button', { class: 'btn quiet', onclick: () => { saveSettings({ bySource: !state.settings.bySource }); draw(); } });
  main.replaceChildren(h('div', { class: 'head' }, h('h1', {}, 'Search'), group), form, chips, view.split);

  function draw() {
    const all = [...run.bySource.values()];
    group.textContent = state.settings.bySource ? 'Group by title' : 'Group by source';
    chips.replaceChildren(...all.map((r) => h('button', { class: `chip${r.status === 'wait' ? ' wait' : r.status === 'fail' ? ' off' : ''}`, title: r.error || (r.status === 'ok' ? `Show only ${r.s.name}` : null), 'aria-pressed': String(run.only === r.s.id),
      onclick: r.status === 'fail' ? () => fetchOne(r) : () => { run.only = run.only === r.s.id ? null : r.s.id; draw(); } }, r.s.name, r.status === 'ok' ? h('b', {}, String(r.items.length)) : '')));
    const use = all.filter((r) => !run.only || r.s.id === run.only);
    const waiting = use.some((r) => r.status === 'wait');
    const found = use.some((r) => r.items.length);
    if (!found) return results.replaceChildren(waiting ? busy() : empty('Nothing found', use.every((r) => r.status === 'fail') ? 'The sources could not be reached. Pick a crossed-out source above to retry it.' : 'Try a shorter title, or its original or English name.'));

    if (state.settings.bySource) {
      results.replaceChildren(...use.filter((r) => r.items.length).map((r) => h('section', { class: 'shelf' }, h('h2', {}, r.s.name, h('span', { class: 'small soft' }, `${r.items.length} results`)), h('div', { class: 'row' }, r.items.map((i) => vol([i], r.s.name, view.open))))));
    } else {
      const groups = new Map();
      use.forEach((r) => r.items.forEach((it, pos) => { const k = norm(it.title) || String(it.id); if (!groups.has(k)) groups.set(k, { k, items: [], pos: 99 }); const g = groups.get(k); g.items.push(it); g.pos = Math.min(g.pos, pos); }));
      const n = norm(q);
      const score = (g) => (g.k === n ? 1000 : g.k.startsWith(n) ? 300 : g.k.includes(n) ? 150 : 0) + new Set(g.items.map((i) => i.sourceId)).size * 12 - g.pos;
      const sorted = [...groups.values()].sort((a, b) => score(b) - score(a)).slice(0, 120);
      results.replaceChildren(h('div', { class: 'grid' }, sorted.map((g) => { const c = new Set(g.items.map((i) => i.sourceId)).size; return vol(g.items, c > 1 ? `${c} sources` : g.items[0].source, view.open); })));
    }
    const sel = new URLSearchParams(location.hash.split('?')[1]).get('m');
    if (sel) results.querySelectorAll(`[data-ids~="${CSS.escape(sel)}"]`).forEach((v) => v.setAttribute('aria-pressed', 'true'));
  }
  let due;
  // A timer, not an animation frame: results must also fill in while the tab is in the background.
  const later = () => { due ??= setTimeout(() => { due = null; draw(); }, 60); };
  async function fetchOne(r) {
    r.status = 'wait'; later();
    try { r.items = (await get(`/list?type=search&source=${r.s.id}&q=${encodeURIComponent(q)}`, { signal: ctl.signal })).items; r.status = 'ok'; } catch (e) { if (e.name === 'AbortError') return; r.status = 'fail'; r.error = `${e.message} Select to retry.`; }
    later();
  }
  draw();
  for (const r of run.bySource.values()) if (r.status === 'wait') fetchOne(r);
  const m = Number(query.get('m'));
  if (m) { const g = [...run.bySource.values()].flatMap((r) => r.items); const me = g.find((i) => i.id === m); view.open(m, me ? g.filter((i) => norm(i.title) === norm(me.title)) : []); }
  return () => { ctl.abort(); view.dispose(); };
}

export async function browseView(main, _arg, query) {
  main.replaceChildren(busy());
  const sources = await loadSources();
  if (!sources.length) return void main.replaceChildren(empty('The reading engine is starting', 'Sources appear here in about a minute.', h('button', { class: 'btn', onclick: () => browseView(main, _arg, query) }, 'Check again')));
  const s = sources.find((x) => x.id === query.get('source')) || sources.find((x) => x.id === state.settings.lastSource) || sources[0];
  const type = query.get('type') === 'latest' && s.latest ? 'latest' : 'popular';
  if (state.settings.lastSource !== s.id) saveSettings({ lastSource: s.id });
  const go = (src, t) => { location.hash = `#/browse?source=${src}&type=${t}`; };
  const grid = h('div', { class: 'grid' }), foot = h('div', { class: 'empty' });
  const view = withPreview(h('div', {}, grid, foot), () => ({ source: s.id, type }), 'browse');
  let page = 1; const seen = new Set(); let alive = true;
  main.replaceChildren(h('div', { class: 'head' }, h('h1', {}, 'Browse'),
    h('select', { 'aria-label': 'Source', onchange: (e) => go(e.target.value, type) }, opts(sources.map((x) => [x.id, x.name]), s.id)),
    h('button', { class: 'btn', 'aria-pressed': String(type === 'popular'), onclick: () => go(s.id, 'popular') }, 'Popular'),
    s.latest && h('button', { class: 'btn', 'aria-pressed': String(type === 'latest'), onclick: () => go(s.id, 'latest') }, 'Latest')), view.split);
  const more = async () => {
    foot.replaceChildren(busy());
    try {
      const d = await get(`/list?type=${type}&source=${s.id}&page=${page}`);
      if (!alive) return;
      page++;
      grid.append(...d.items.filter((i) => !seen.has(i.id) && seen.add(i.id)).map((i) => vol([i], i.source, view.open)));
      foot.replaceChildren(d.hasNext ? h('button', { class: 'btn', onclick: more }, 'Load more') : seen.size ? '' : 'Nothing listed here.');
    } catch (e) { if (alive) foot.replaceChildren(h('p', {}, e.message), h('button', { class: 'btn', onclick: more }, 'Try again')); }
  };
  more();
  if (Number(query.get('m'))) view.open(Number(query.get('m')));
  return () => { alive = false; view.dispose(); };
}
