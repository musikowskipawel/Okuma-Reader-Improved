// Title details with chapters: used by the search/browse preview and by the full page.
import { h, icon, api, get, act, toast, cover, busy, opts, day, loadSources, state } from './lib.js';

const STATUS = { ONGOING: 'Ongoing', COMPLETED: 'Completed', LICENSED: 'Licensed', PUBLISHING_FINISHED: 'Finished', CANCELLED: 'Cancelled', ON_HIATUS: 'On hiatus' };

export function titlePanel(id, { page = false, alternatives = [], skipped = [], onSwitch, onClose, onLibrary } = {}) {
  const root = h(page ? 'article' : 'aside', { class: page ? 'page' : 'preview', 'aria-label': page ? null : 'Preview' });
  let m, shown = 80, filter = '', newest = true, alive = true;

  const load = async (refresh) => {
    root.replaceChildren(closeBtn(), busy());
    try { m = await get(`/manga/${id}${refresh ? '?refresh=1' : ''}`); if (!alive) return; if (!m.chapters.length && nextSource()) return; draw(); } catch (e) {
      if (alive && !refresh && nextSource()) return;
      if (alive) root.replaceChildren(closeBtn(), altPicker(), h('p', { class: 'note' }, e.message), h('p', {}, h('button', { class: 'btn', onclick: () => load(true) }, 'Try again')));
    }
  };
  // The preview opened by itself on a source without chapters: move on to the next one that has the title.
  const nextSource = () => {
    if (!skipped) return false;
    const next = alternatives.find((a) => a.id !== id && !skipped.includes(a.id));
    if (next) onSwitch(next.id, [...skipped, id]);
    return !!next;
  };
  const closeBtn = () => (page ? '' : h('button', { class: 'btn quiet icon close', 'aria-label': 'Close preview', onclick: onClose }, icon('close')));
  const altPicker = () => (alternatives.length > 1 ? h('label', { class: 'field' }, h('span', { class: 'small soft' }, `Found in ${new Set(alternatives.map((a) => a.source)).size} sources`),
    h('select', { onchange: (e) => onSwitch(Number(e.target.value)) }, opts(alternatives.map((a) => [a.id, `${a.source}: ${a.title}`]), id))) : '');

  function draw() {
    const inLib = state.guest ? '' : h('button', { class: 'btn', 'aria-pressed': String(m.inLibrary), onclick: act(async () => {
      await api(m.inLibrary ? 'DELETE' : 'PUT', `/library/${id}`, { categoryId: null });
      m.inLibrary = !m.inLibrary; m.categoryId = null;
      toast(m.inLibrary ? 'Added to your library' : 'Removed from your library');
      onLibrary?.(id, m.inLibrary); draw();
    }) }, icon('heart'), m.inLibrary ? 'In library' : 'Add to library');
    const about = h('p', { class: 'about cut' }, m.description || 'No description from this source.');
    const people = [...new Set([m.author, m.artist].filter(Boolean))].join(', ');
    const list = h('div');

    root.replaceChildren(closeBtn(), altPicker(),
      h('div', { class: 'info' }, cover(id),
        h('div', {}, h(page ? 'h1' : 'h2', {}, page ? m.title : h('a', { href: `#/manga/${id}` }, m.title)),
          people && h('p', { class: 'by' }, people),
          h('p', { class: 'by small' }, [m.source, STATUS[m.status]].filter(Boolean).join(' · ')),
          page && actions()),
        !page && actions()),
      m.warning ? h('p', { class: 'note' }, m.chapters.length ? `${m.warning} Showing what was saved earlier.` : m.warning) : '',
      about,
      h('button', { class: 'more', onclick: (e) => { const cut = about.classList.toggle('cut'); e.target.textContent = cut ? 'Read more' : 'Show less'; } }, 'Read more'),
      m.genres.length ? h('div', { class: 'tags chips' }, m.genres.slice(0, page ? 30 : 10).map((g) => h('span', { class: 'chip' }, g))) : '',
      h('section', { class: 'chaps' },
        h('div', { class: 'head' }, h('h2', {}, `${m.chapters.length} ${m.chapters.length === 1 ? 'chapter' : 'chapters'}`),
          h('input', { type: 'search', placeholder: 'Find chapter', 'aria-label': 'Find chapter', value: filter, oninput: (e) => { filter = e.target.value; shown = 80; chapters(); } }),
          h('button', { class: 'btn quiet', onclick: (e) => { newest = !newest; e.target.textContent = newest ? 'Newest first' : 'Oldest first'; chapters(); } }, newest ? 'Newest first' : 'Oldest first'),
          page && !state.guest && h('button', { class: 'btn quiet', onclick: act(() => mark(m.chapters.map((c) => c.id), m.chapters.some((c) => !c.read))) }, m.chapters.some((c) => !c.read) ? 'Mark all read' : 'Mark all unread'),
          page && h('button', { class: 'btn quiet', onclick: () => load(true) }, 'Refresh')),
        list));
    if (about.scrollHeight <= about.clientHeight + 2) about.nextElementSibling.remove();
    chapters();

    function actions() {
      return h('div', { class: 'acts' },
        m.resume ? h('a', { class: 'btn main', href: `#/read/${m.resume.id}` }, `${m.resume.started ? 'Continue' : 'Start reading'}: ${m.resume.name}`) : (m.chapters.length ? h('span', { class: 'btn' }, 'All chapters read') : ''),
        inLib, page && m.inLibrary ? categoryPicker() : '',
        page ? h('a', { class: 'btn quiet', href: `#/search?q=${encodeURIComponent(m.title)}` }, 'Find in other sources') : h('a', { class: 'btn quiet', href: `#/manga/${id}` }, 'Full page'),
        page && m.url ? h('a', { class: 'btn quiet', href: m.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open on the source') : '');
    }
    function categoryPicker() {
      const s = h('select', { 'aria-label': 'Category', onchange: act(async () => { await api('PUT', `/library/${id}`, { categoryId: s.value ? Number(s.value) : null }); toast('Category saved'); }) }, h('option', { value: '' }, 'No category'));
      get('/library').then((l) => { if (!l.categories.length) return s.remove(); s.replaceChildren(h('option', { value: '' }, 'No category'), ...opts(l.categories.map((c) => [c.id, c.name]), m.categoryId)); }).catch(() => s.remove());
      return s;
    }
    function chapters() {
      const q = filter.trim().toLowerCase();
      let xs = q ? m.chapters.filter((c) => c.name.toLowerCase().includes(q) || String(c.number) === q) : m.chapters;
      if (!newest) xs = [...xs].reverse();
      list.replaceChildren(...xs.slice(0, shown).map(chapterRow),
        xs.length > shown ? h('button', { class: 'btn quiet', onclick: () => { shown += 300; chapters(); } }, `Show more (${xs.length - shown} left)`) : '',
        xs.length ? '' : h('p', { class: 'soft' }, m.chapters.length ? 'No chapter matches that.' : 'This source has no readable chapters for this title. Try another source.'));
    }
    function chapterRow(c) {
      const meta = [c.uploaded > 0 && day(c.uploaded), c.scanlator !== 'Unknown' && c.scanlator, !c.read && c.page > 0 && `Page ${c.page + 1} of ${c.pages}`].filter(Boolean).join(' · ');
      return h('div', { class: `ch${c.read ? ' read' : ''}${c.bookmarked ? ' marked' : ''}` },
        h('a', { href: `#/read/${c.id}` }, h('span', { class: 'n' }, c.name), h('span', { class: 'm' }, meta || '\u00a0')),
        !state.guest && h('button', { 'aria-label': `Bookmark ${c.name}`, title: 'Bookmark', 'aria-pressed': String(!!c.bookmarked), onclick: act(async () => { await api('POST', '/chapters/mark', { ids: [c.id], bookmarked: !c.bookmarked }); c.bookmarked = c.bookmarked ? 0 : 1; chapters(); }) }, icon('star')),
        page && !state.guest && h('button', { 'aria-label': `Mark ${c.name} and all earlier chapters read`, title: 'Mark this and earlier chapters read', onclick: act(() => mark(m.chapters.filter((x) => x.ord <= c.ord).map((x) => x.id), true)) }, icon('upto')),
        !state.guest && h('button', { 'aria-label': c.read ? `Mark ${c.name} unread` : `Mark ${c.name} read`, title: c.read ? 'Mark unread' : 'Mark read', 'aria-pressed': String(!!c.read), onclick: act(() => mark([c.id], !c.read)) }, icon('check')));
    }
    async function mark(ids, read) {
      await api('POST', '/chapters/mark', { ids, read });
      m = await get(`/manga/${id}`);
      if (alive) draw();
    }
  }
  load();
  root.dispose = () => { alive = false; };
  return root;
}

export async function titleView(main, id) {
  await loadSources();
  const p = titlePanel(Number(id), { page: true });
  main.replaceChildren(p);
  return p.dispose;
}
