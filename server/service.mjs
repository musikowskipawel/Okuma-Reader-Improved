import { HttpError, isAdult, limiter } from './util.mjs';

const HOUR = 3600e3;
const now = () => Date.now();

export function createService(db, suwa) {
  const inflight = new Map();
  const once = (key, fn) => {
    if (!inflight.has(key)) inflight.set(key, fn().finally(() => inflight.delete(key)));
    return inflight.get(key);
  };

  const card = (m) => ({
    id: m.id, title: m.title, sourceId: m.source_id, source: sourceName(m.source_id),
  });
  const sourceName = (id) => suwa.sources().find((s) => s.id === id)?.name || 'Unavailable source';

  function upsertManga(m, full) {
    const t = full ? now() : 0;
    const old = db.get('SELECT source_id, url, title FROM manga WHERE id = ?', m.id);
    // Same number, different title: the engine's own database was reset. Never repoint someone's library.
    if (old && (old.source_id !== String(m.sourceId) || (old.url !== m.url && old.title !== m.title))) {
      console.error(`[library] id ${m.id} now means another title; keeping the saved one`);
      throw new HttpError(500, 'The reading engine lost its database. An admin needs to look at this.');
    }
    // Search results carry little detail: never let them blank out what is already known.
    db.run(`INSERT INTO manga(id, source_id, url, title, author, artist, description, genres, status, real_url, details_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        source_id = excluded.source_id, url = excluded.url, title = excluded.title,
        author = COALESCE(excluded.author, author), artist = COALESCE(excluded.artist, artist),
        description = COALESCE(excluded.description, description),
        genres = CASE WHEN excluded.genres = '[]' THEN genres ELSE excluded.genres END,
        status = CASE WHEN excluded.status = 'UNKNOWN' THEN COALESCE(status, 'UNKNOWN') ELSE excluded.status END,
        real_url = COALESCE(excluded.real_url, real_url), details_at = MAX(details_at, excluded.details_at)`,
    m.id, String(m.sourceId), m.url, m.title, m.author || null, m.artist || null, m.description || null,
    JSON.stringify(m.genre || []), m.status || 'UNKNOWN', m.realUrl || null, t);
  }

  function saveChapters(mangaId, list) {
    db.tx(() => {
      const had = db.all('SELECT * FROM chapters WHERE manga_id = ?', mangaId);
      const old = new Map(had.map((c) => [c.id, c]));
      const known = new Set(had.map((c) => c.url));
      const numbers = new Set(had.map((c) => c.number));
      const t = now();
      for (const c of list) {
        const isNew = had.length > 0 && !known.has(c.url) && !(c.chapterNumber >= 0 && numbers.has(c.chapterNumber)) ? 1 : 0;
        db.run(`INSERT INTO chapters(id, manga_id, url, name, number, scanlator, uploaded, ord, first_seen, is_new, page_count)
          VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET manga_id = excluded.manga_id, url = excluded.url,
            name = excluded.name, number = excluded.number, scanlator = excluded.scanlator, uploaded = excluded.uploaded,
            ord = excluded.ord, gone = 0, page_count = MAX(page_count, excluded.page_count)`,
        c.id, mangaId, c.url, c.name, c.chapterNumber, c.scanlator || null, Number(c.uploadDate) || 0, c.sourceOrder, t, isNew, Math.max(0, c.pageCount || 0));
        old.delete(c.id);
      }
      // A chapter can come back under a new id: carry reading progress over before dropping the old row.
      for (const gone of old.values()) {
        const heir = list.find((c) => c.url === gone.url) || list.find((c) => c.chapterNumber >= 0 && c.chapterNumber === gone.number);
        if (heir) {
          db.run('UPDATE OR IGNORE progress SET chapter_id = ? WHERE chapter_id = ?', heir.id, gone.id);
          db.run('UPDATE OR IGNORE history SET chapter_id = ? WHERE chapter_id = ?', heir.id, gone.id);
        }
        const used = !heir && db.get('SELECT 1 FROM progress WHERE chapter_id = ? UNION SELECT 1 FROM history WHERE chapter_id = ? LIMIT 1', gone.id, gone.id);
        db.run(used ? 'UPDATE chapters SET gone = 1 WHERE id = ?' : 'DELETE FROM chapters WHERE id = ?', gone.id);
      }
      db.run('UPDATE manga SET chapters_at = ? WHERE id = ?', t, mangaId);
    });
  }

  const row = (id) => {
    const m = db.get('SELECT * FROM manga WHERE id = ?', id);
    if (!m) throw new HttpError(404, 'Unknown title. Find it through search first.');
    return m;
  };

  const syncChapters = (id) => once('c' + id, async () => {
    const list = await suwa.chapters(id);
    if (list.length) saveChapters(id, list);
    return list.length;
  });
  const syncDetails = (id) => once('d' + id, async () => upsertManga(await suwa.details(id), true));

  /** Refresh from the source when stale; keep serving saved data if the source is down. */
  async function ensure(id, force) {
    let m = row(id);
    const jobs = [];
    if (force || now() - m.details_at > 24 * HOUR) jobs.push(syncDetails(id));
    if (force || now() - m.chapters_at > HOUR) jobs.push(syncChapters(id));
    const failed = (await Promise.allSettled(jobs)).find((r) => r.status === 'rejected');
    return { m: row(id), warning: failed ? failed.reason.message : null };
  }

  function mangaView(userId, id) {
    const m = row(id);
    const chapters = db.all(`SELECT c.id, c.name, c.number, c.scanlator, c.uploaded, c.ord,
        COALESCE(p.read, 0) AS read, COALESCE(p.bookmarked, 0) AS bookmarked, COALESCE(p.page, 0) AS page, COALESCE(p.pages, 0) AS pages
      FROM chapters c LEFT JOIN progress p ON p.chapter_id = c.id AND p.user_id = ? WHERE c.manga_id = ? AND c.gone = 0 ORDER BY c.ord DESC`, userId, id);
    const lib = db.get('SELECT category_id, added FROM library WHERE user_id = ? AND manga_id = ?', userId, id);
    return {
      ...card(m), author: m.author, artist: m.artist, description: m.description, genres: JSON.parse(m.genres),
      status: m.status, url: /^https?:\/\//.test(m.real_url || '') ? m.real_url : null,
      inLibrary: !!lib, categoryId: lib?.category_id ?? null, chapters, resume: resumeAt(userId, id, chapters),
    };
  }

  const reading = (list) => [...list].sort((a, b) => (a.number - b.number) || (a.ord - b.ord));

  /** Where "Continue" should go: the chapter in progress, else the first unread one after the last read. */
  function resumeAt(userId, mangaId, chapters) {
    if (!chapters.length) return null;
    const last = db.get('SELECT chapter_id FROM history WHERE user_id = ? AND manga_id = ? ORDER BY read_at DESC LIMIT 1', userId, mangaId);
    const cur = last && chapters.find((c) => c.id === last.chapter_id);
    const ordered = ordering(chapters);
    if (cur && !cur.read) return { id: cur.id, name: cur.name, page: cur.page, started: true };
    const from = cur ? ordered.indexOf(cur) : -1;
    const next = ordered.slice(from + 1).find((c) => !c.read && !(cur && cur.number >= 0 && c.number === cur.number)) || ordered.find((c) => !c.read);
    return next ? { id: next.id, name: next.name, page: 0, started: !!cur || chapters.some((c) => c.read) } : null;
  }

  // Trust chapter numbers only when the source gives usable ones.
  const ordering = (list) => (list.some((c) => c.number < 0) ? [...list].sort((a, b) => a.ord - b.ord) : reading(list));

  function neighbours(ch) {
    const list = ordering(db.all('SELECT id, name, number, ord, scanlator FROM chapters WHERE manga_id = ? AND (gone = 0 OR id = ?)', ch.manga_id, ch.id));
    const i = list.findIndex((c) => c.id === ch.id);
    const pick = (step) => {
      let j = i + step;
      // Several groups often release the same chapter: skip to the next number, preferring the same group.
      while (list[j] && ch.number >= 0 && list[j].number === ch.number) j += step;
      if (!list[j]) return null;
      const same = list.filter((c) => c.number === list[j].number && c.number >= 0);
      const c = same.find((x) => x.scanlator === ch.scanlator) || list[j];
      return { id: c.id, name: c.name };
    };
    return { prev: pick(-1), next: pick(1) };
  }

  const chapterRow = (id) => {
    const c = db.get('SELECT * FROM chapters WHERE id = ?', id);
    if (!c) throw new HttpError(404, 'Unknown chapter. Open the title page to refresh its chapter list.');
    return c;
  };

  const twins = (c) => (c.number >= 0 ? db.all('SELECT id FROM chapters WHERE manga_id = ? AND number = ?', c.manga_id, c.number).map((x) => x.id) : [c.id]);

  function setRead(userId, c, read) {
    db.run(`INSERT INTO progress(user_id, chapter_id, manga_id, page, pages, read, updated) VALUES(?,?,?,0,0,?,?)
      ON CONFLICT(user_id, chapter_id) DO UPDATE SET read = excluded.read, updated = excluded.updated,
        page = CASE WHEN excluded.read = 0 THEN 0 ELSE page END`, userId, c.id, c.manga_id, read ? 1 : 0, now());
  }

  // ---- background library updates -------------------------------------------------
  const refreshSlot = limiter(2);
  const job = { running: false, done: 0, total: 0, finished: 0 };
  async function refreshLibrary(userId) {
    if (job.running) return job;
    const ids = (userId
      ? db.all('SELECT manga_id AS id FROM library WHERE user_id = ?', userId)
      : db.all('SELECT DISTINCT manga_id AS id FROM library')).map((r) => r.id);
    Object.assign(job, { running: true, done: 0, total: ids.length });
    Promise.all(ids.map((id) => refreshSlot(async () => {
      try { await syncChapters(id); } catch (e) { console.warn('[updates]', id, e.message); }
      job.done++;
    }))).finally(() => { job.running = false; job.finished = now(); });
    return job;
  }

  return {
    job, refreshLibrary,

    async list(userId, sourceId, type, page, q) {
      const d = await suwa.list(sourceId, type, page, q);
      const seen = new Set();
      const all = d.mangas.filter((m) => !seen.has(m.id) && seen.add(m.id));
      db.tx(() => all.forEach((m) => upsertManga(m, false)));
      // The saved row may know more genres than this list does.
      const items = all.filter((m) => !isAdult(m.title, JSON.parse(row(m.id).genres)));
      const mine = new Set(db.all('SELECT manga_id FROM library WHERE user_id = ?', userId).map((r) => r.manga_id));
      const name = suwa.source(sourceId).name;
      return { hasNext: d.hasNextPage, items: items.map((m) => ({ id: m.id, title: m.title, sourceId: String(m.sourceId), source: name, inLibrary: mine.has(m.id) })) };
    },

    async manga(userId, id, force) {
      const { m, warning } = await ensure(id, force);
      if (isAdult(m.title, JSON.parse(m.genres))) throw new HttpError(403, 'This title is marked as adult content and is hidden here.');
      return { ...mangaView(userId, id), warning };
    },

    async chapter(userId, id) {
      const c = chapterRow(id);
      const m = row(c.manga_id);
      if (isAdult(m.title, JSON.parse(m.genres))) throw new HttpError(403, 'This title is marked as adult content and is hidden here.');
      const pages = await suwa.pages(id);
      if (!pages.length) throw new HttpError(502, 'The source returned no pages for this chapter.');
      if (c.page_count !== pages.length) db.run('UPDATE chapters SET page_count = ? WHERE id = ?', pages.length, id);
      const p = db.get('SELECT page, read, bookmarked FROM progress WHERE user_id = ? AND chapter_id = ?', userId, id);
      return {
        id: c.id, name: c.name, number: c.number, scanlator: c.scanlator, manga: { ...card(m), genres: JSON.parse(m.genres) },
        pages: pages.length, page: p && !p.read ? Math.min(p.page, pages.length - 1) : 0, read: !!p?.read, bookmarked: !!p?.bookmarked,
        ...neighbours(c),
      };
    },

    async pagePath(id, n) {
      const c = chapterRow(id);
      const m = row(c.manga_id);
      if (isAdult(m.title, JSON.parse(m.genres))) throw new HttpError(403, 'This title is marked as adult content and is hidden here.');
      const pages = await suwa.pages(id);
      const path = pages[n];
      if (!path || !/^\/api\/v1\/manga\/\d+\/chapter\/\d+\/page\/\d+(\?.*)?$/.test(path)) throw new HttpError(404, 'No such page.');
      return path;
    },

    progress(userId, id, page, pages, done, incognito) {
      const c = chapterRow(id);
      if (incognito) return;
      db.tx(() => {
        db.run(`INSERT INTO progress(user_id, chapter_id, manga_id, page, pages, read, updated) VALUES(?,?,?,?,?,?,?)
          ON CONFLICT(user_id, chapter_id) DO UPDATE SET page = excluded.page, pages = excluded.pages,
            read = MAX(read, excluded.read), updated = excluded.updated`, userId, id, c.manga_id, page, pages, done ? 1 : 0, now());
        db.run(`INSERT INTO history(user_id, chapter_id, manga_id, read_at) VALUES(?,?,?,?)
          ON CONFLICT(user_id, chapter_id) DO UPDATE SET read_at = excluded.read_at`, userId, id, c.manga_id, now());
        if (done) for (const t of twins(c)) if (t !== id) setRead(userId, { id: t, manga_id: c.manga_id }, true);
      });
    },

    mark(userId, ids, patch) {
      db.tx(() => {
        for (const id of ids) {
          const c = chapterRow(id);
          if (typeof patch.read === 'boolean') setRead(userId, c, patch.read);
          if (typeof patch.bookmarked === 'boolean') {
            db.run(`INSERT INTO progress(user_id, chapter_id, manga_id, bookmarked, updated) VALUES(?,?,?,?,?)
              ON CONFLICT(user_id, chapter_id) DO UPDATE SET bookmarked = excluded.bookmarked`, userId, id, c.manga_id, patch.bookmarked ? 1 : 0, now());
          }
        }
      });
    },

    library(userId) {
      const items = db.all(`SELECT m.id, m.title, m.source_id, m.status, m.author, m.genres, l.added, l.category_id AS categoryId,
          (SELECT COUNT(*) FROM chapters c WHERE c.manga_id = m.id AND c.gone = 0) AS total,
          (SELECT COUNT(*) FROM progress p JOIN chapters c ON c.id = p.chapter_id WHERE p.user_id = l.user_id AND p.manga_id = m.id AND p.read = 1 AND c.gone = 0) AS readCount,
          (SELECT COUNT(*) FROM progress p WHERE p.user_id = l.user_id AND p.manga_id = m.id AND p.bookmarked = 1) AS bookmarks,
          (SELECT MAX(read_at) FROM history h WHERE h.user_id = l.user_id AND h.manga_id = m.id) AS lastRead,
          (SELECT MAX(CASE WHEN c.uploaded > 0 THEN c.uploaded ELSE c.first_seen END) FROM chapters c WHERE c.manga_id = m.id) AS latest
        FROM library l JOIN manga m ON m.id = l.manga_id WHERE l.user_id = ? ORDER BY m.title COLLATE NOCASE`, userId);
      return {
        categories: db.all('SELECT id, name FROM categories WHERE user_id = ? ORDER BY pos, id', userId),
        items: items.map(({ source_id, genres, readCount, ...r }) => ({ ...r, source: sourceName(source_id), genres: JSON.parse(genres), unread: r.total - readCount, started: readCount > 0 || !!r.lastRead })),
      };
    },
    addLibrary(userId, id, categoryId) {
      row(id);
      if (categoryId != null && !db.get('SELECT 1 FROM categories WHERE id = ? AND user_id = ?', categoryId, userId)) throw new HttpError(404, 'Unknown category.');
      db.run(`INSERT INTO library(user_id, manga_id, category_id, added) VALUES(?,?,?,?)
        ON CONFLICT(user_id, manga_id) DO UPDATE SET category_id = excluded.category_id`, userId, id, categoryId ?? null, now());
    },
    removeLibrary: (userId, id) => db.run('DELETE FROM library WHERE user_id = ? AND manga_id = ?', userId, id),

    addCategory(userId, name) {
      if (db.get('SELECT COUNT(*) AS n FROM categories WHERE user_id = ?', userId).n >= 50) throw new HttpError(400, 'That is the most categories you can have.');
      try {
        return Number(db.run('INSERT INTO categories(user_id, name, pos) VALUES(?,?,(SELECT COALESCE(MAX(pos),0)+1 FROM categories WHERE user_id = ?))', userId, name, userId).lastInsertRowid);
      } catch (e) { if (/UNIQUE/.test(e.message)) throw new HttpError(409, 'You already have a category with that name.'); throw e; }
    },
    renameCategory(userId, id, name) {
      try { return db.run('UPDATE categories SET name = ? WHERE id = ? AND user_id = ?', name, id, userId); } catch (e) { if (/UNIQUE/.test(e.message)) throw new HttpError(409, 'You already have a category with that name.'); throw e; }
    },
    removeCategory: (userId, id) => db.run('DELETE FROM categories WHERE id = ? AND user_id = ?', id, userId),

    /** One row per title, newest first. */
    history(userId, before) {
      return db.all(`SELECT h.read_at AS readAt, h.chapter_id AS chapterId, c.name AS chapter, p.page, p.pages, p.read, m.id, m.title, m.source_id
        FROM history h JOIN chapters c ON c.id = h.chapter_id JOIN manga m ON m.id = h.manga_id
        LEFT JOIN progress p ON p.user_id = h.user_id AND p.chapter_id = h.chapter_id
        WHERE h.user_id = ? AND h.read_at < ? AND h.read_at = (SELECT MAX(read_at) FROM history x WHERE x.user_id = h.user_id AND x.manga_id = h.manga_id)
        ORDER BY h.read_at DESC LIMIT 60`, userId, before || Number.MAX_SAFE_INTEGER)
        .map(({ source_id, ...r }) => ({ ...r, source: sourceName(source_id) }));
    },
    removeHistory: (userId, mangaId) => (mangaId
      ? db.run('DELETE FROM history WHERE user_id = ? AND manga_id = ?', userId, mangaId)
      : db.run('DELETE FROM history WHERE user_id = ?', userId)),

    updates(userId) {
      return db.all(`SELECT c.id AS chapterId, c.name AS chapter, c.first_seen AS seen, COALESCE(p.read,0) AS read, m.id, m.title, m.source_id
        FROM chapters c JOIN library l ON l.manga_id = c.manga_id AND l.user_id = ? JOIN manga m ON m.id = c.manga_id
        LEFT JOIN progress p ON p.user_id = l.user_id AND p.chapter_id = c.id
        WHERE c.is_new = 1 AND c.gone = 0 AND c.first_seen > l.added ORDER BY c.first_seen DESC, c.ord DESC LIMIT 200`, userId)
        .map(({ source_id, ...r }) => ({ ...r, source: sourceName(source_id) }));
    },
  };
}
