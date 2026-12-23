// Client for the Suwayomi engine, which runs the Mihon (keiyoushi) extensions.
import { HttpError, limiter, ttlCache } from './util.mjs';

const PKG = 'eu.kanade.tachiyomi.extension.';

/** Verified end to end (search, chapters, page image) on this server, 2026-12-22.
 *  Order matters: the first source that has a title is the one offered, so the fullest catalogues come first. */
export const SOURCES = [
  ['en.weebcentral', 'en'], ['en.atsumaru', 'en'], ['en.mangakakalot', 'en'], ['all.mangadex', 'en'],
  ['en.mangahere', 'en'], ['en.mangatown', 'en'], ['en.mangareadorg', 'en'], ['en.asurascans', 'en'],
  ['en.tcbscans', 'en'], ['all.webtoons', 'en'], ['all.mangaplus', 'en'], ['all.globalcomix', 'en'],
];

const MANGA = 'id sourceId url title author artist description genre status realUrl';
const CHAPTER = 'id url name chapterNumber scanlator uploadDate sourceOrder pageCount';

export function friendlyError(message) {
  const m = String(message);
  if (/cloudflare/i.test(m)) return 'This source is behind a bot check right now.';
  if (/no chapters found/i.test(m)) return 'This source has no readable chapters for this title.';
  if (/HTTP error 404/i.test(m)) return 'The source no longer has this title.';
  if (/HTTP error (\d+)/i.test(m)) return `The source answered with an error (${/HTTP error (\d+)/i.exec(m)[1]}).`;
  if (/timed? ?out|timeout|aborted/i.test(m)) return 'The source took too long to answer.';
  return 'The source could not be read right now.';
}

export function createSuwayomi(base) {
  const slot = limiter(8, 200);
  const searches = ttlCache(400, 10 * 60e3);
  const pagesCache = ttlCache(400, 20 * 60e3);
  let sources = [];

  async function gql(query, variables = {}, timeout = 40_000) {
    return slot(async () => {
      let json;
      try {
        const r = await fetch(base + '/api/graphql', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(timeout),
        });
        json = await r.json();
      } catch (e) {
        throw new HttpError(e.name === 'TimeoutError' ? 504 : 502, e.name === 'TimeoutError' ? friendlyError('timeout') : 'The reading engine is starting. Try again in a minute.');
      }
      if (json.errors?.length) {
        const raw = json.errors[0].message || '';
        console.warn('[suwayomi]', raw.split('\n')[0].slice(0, 200));
        throw new HttpError(502, friendlyError(raw));
      }
      return json.data;
    });
  }

  /** Install what is missing, update the rest, then remember the source list. */
  async function bootstrap() {
    const want = SOURCES.map(([p]) => PKG + p);
    const { fetchExtensions: { extensions } } = await gql(
      'mutation{fetchExtensions(input:{}){extensions{pkgName isInstalled hasUpdate}}}', {}, 90_000);
    const byName = new Map(extensions.map((e) => [e.pkgName, e]));
    for (const pkg of want) {
      const e = byName.get(pkg);
      if (!e) { console.warn('[suwayomi] not in the store:', pkg); continue; }
      const patch = !e.isInstalled ? { install: true } : e.hasUpdate ? { update: true } : null;
      if (!patch) continue;
      await gql('mutation($i:String!,$p:UpdateExtensionPatchInput!){updateExtension(input:{id:$i,patch:$p}){extension{isInstalled}}}',
        { i: pkg, p: patch }, 90_000).then(() => console.info('[suwayomi]', Object.keys(patch)[0], pkg), (err) => console.warn('[suwayomi] failed', pkg, err.message));
    }
    for (const e of extensions) {
      if (!e.isInstalled || want.includes(e.pkgName)) continue;
      await gql('mutation($i:String!){updateExtension(input:{id:$i,patch:{uninstall:true}}){extension{isInstalled}}}', { i: e.pkgName })
        .then(() => console.info('[suwayomi] uninstall', e.pkgName), (err) => console.warn('[suwayomi] failed', e.pkgName, err.message));
    }
    await loadSources();
  }

  async function loadSources() {
    const { sources: { nodes } } = await gql('{sources{nodes{id name lang supportsLatest contentWarning homeUrl extension{pkgName}}}}');
    const list = [];
    for (const [pkg, lang] of SOURCES) {
      const s = nodes.find((n) => n.extension.pkgName === PKG + pkg && n.lang === lang);
      if (s) list.push({ id: String(s.id), name: s.name, lang: s.lang, latest: s.supportsLatest, mixed: s.contentWarning !== 'SAFE', home: s.homeUrl, pkg: PKG + pkg });
    }
    sources = list;
    console.info(`[suwayomi] ${list.length}/${SOURCES.length} sources ready`);
  }

  const source = (id) => {
    const s = sources.find((x) => x.id === String(id));
    if (!s) throw new HttpError(404, sources.length ? 'Unknown source.' : 'The reading engine is starting. Try again in a minute.');
    return s;
  };

  return {
    bootstrap, loadSources, source,
    sources: () => sources,
    list(sourceId, type, page, query) {
      const s = source(sourceId);
      return searches(`${s.id}|${type}|${page}|${(query || '').toLowerCase()}`, async () => {
        const d = await gql(`mutation($s:LongString!,$t:FetchSourceMangaType!,$p:Int!,$q:String){
          fetchSourceManga(input:{source:$s,type:$t,page:$p,query:$q}){hasNextPage mangas{${MANGA}}}}`,
        { s: s.id, t: type, p: page, q: query || null }, 30_000);
        return d.fetchSourceManga;
      });
    },
    details: (id) => gql(`mutation($i:Int!){fetchManga(input:{id:$i}){manga{${MANGA}}}}`, { i: id }).then((d) => d.fetchManga.manga),
    chapters: (id) => gql(`mutation($i:Int!){fetchChapters(input:{mangaId:$i}){chapters{${CHAPTER}}}}`, { i: id }).then((d) => d.fetchChapters.chapters),
    pages: (id) => pagesCache(id, () => gql('mutation($i:Int!){fetchChapterPages(input:{chapterId:$i}){pages}}', { i: id }, 60_000).then((d) => d.fetchChapterPages.pages)),
    image: (path, signal) => fetch(base + path, { signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]) }),
  };
}
