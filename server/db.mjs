import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openDb(file) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS users(
      id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      pass TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0,
      settings TEXT NOT NULL DEFAULT '{}', created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(
      token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created INTEGER NOT NULL, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

    -- Shared cache of what the sources returned.
    CREATE TABLE IF NOT EXISTS manga(
      id INTEGER PRIMARY KEY, source_id TEXT NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL,
      author TEXT, artist TEXT, description TEXT, genres TEXT NOT NULL DEFAULT '[]',
      status TEXT, real_url TEXT, details_at INTEGER NOT NULL DEFAULT 0, chapters_at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS chapters(
      id INTEGER PRIMARY KEY, manga_id INTEGER NOT NULL REFERENCES manga(id) ON DELETE CASCADE,
      url TEXT NOT NULL, name TEXT NOT NULL, number REAL NOT NULL, scanlator TEXT, uploaded INTEGER NOT NULL,
      ord INTEGER NOT NULL, first_seen INTEGER NOT NULL, is_new INTEGER NOT NULL DEFAULT 0, page_count INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS chapters_manga ON chapters(manga_id, ord);
    CREATE INDEX IF NOT EXISTS chapters_new ON chapters(is_new, first_seen);

    -- Per user.
    CREATE TABLE IF NOT EXISTS categories(
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, pos INTEGER NOT NULL DEFAULT 0, UNIQUE(user_id, name));
    CREATE TABLE IF NOT EXISTS library(
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      manga_id INTEGER NOT NULL REFERENCES manga(id) ON DELETE CASCADE,
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      added INTEGER NOT NULL, PRIMARY KEY(user_id, manga_id)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS library_manga ON library(manga_id);
    CREATE TABLE IF NOT EXISTS progress(
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
      manga_id INTEGER NOT NULL, page INTEGER NOT NULL DEFAULT 0, pages INTEGER NOT NULL DEFAULT 0,
      read INTEGER NOT NULL DEFAULT 0, bookmarked INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL,
      PRIMARY KEY(user_id, chapter_id)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS progress_manga ON progress(user_id, manga_id);
    CREATE TABLE IF NOT EXISTS history(
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
      manga_id INTEGER NOT NULL, read_at INTEGER NOT NULL,
      PRIMARY KEY(user_id, chapter_id)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS history_time ON history(user_id, read_at DESC);
  `);
  // Chapters a source stopped listing are hidden, not deleted, so reading progress survives a bad answer.
  if (!db.prepare('PRAGMA table_info(chapters)').all().some((c) => c.name === 'gone')) db.exec('ALTER TABLE chapters ADD COLUMN gone INTEGER NOT NULL DEFAULT 0');
  const cache = new Map();
  const prep = (sql) => {
    let s = cache.get(sql);
    if (!s) cache.set(sql, (s = db.prepare(sql)));
    return s;
  };
  return {
    raw: db,
    all: (sql, ...a) => prep(sql).all(...a),
    get: (sql, ...a) => prep(sql).get(...a),
    run: (sql, ...a) => prep(sql).run(...a),
    tx(fn) {
      db.exec('BEGIN IMMEDIATE');
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}
