import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { randomInt } from 'node:crypto';
import { openDb } from './db.mjs';
import { createAuth, hashPassword, checkPassword, validateCredentials, validatePassword } from './auth.mjs';
import { createSuwayomi } from './suwayomi.mjs';
import { createService } from './service.mjs';
import { startEgress } from './egress.mjs';
import { HttpError, isAdult, rateLimit, limiter } from './util.mjs';

const BASE = process.env.BASE_PATH || '/okuma';
const ORIGINS = new Set([process.env.PUBLIC_ORIGIN, ...(process.env.EXTRA_ORIGINS || '').split(',')].filter(Boolean));
const PUBLIC = path.join(import.meta.dirname, '..', 'public');
const COOKIE = '__Secure-okuma';

const db = openDb(path.join(process.env.DATA_DIR || './data', 'okuma.db'));
const auth = createAuth(db);
const suwa = createSuwayomi(process.env.SUWAYOMI_URL || 'http://127.0.0.1:4567');
const svc = createService(db, suwa);
const sourceCalls = rateLimit(150);
const refreshCalls = rateLimit(1);
const images = limiter(12, 400);
const guestImages = rateLimit(300);
const registerCalls = rateLimit(5);

// The engine shares a network with this server. It may use the outgoing proxy, never the site itself.
const engineNet = new net.BlockList();
if (process.env.ENGINE_SUBNET) engineNet.addSubnet(...process.env.ENGINE_SUBNET.split('/').map((v, i) => (i ? Number(v) : v)), 'ipv4');
const isEngine = (addr = '') => { const ip = addr.replace(/^::ffff:/, ''); return net.isIPv4(ip) && engineNet.check(ip, 'ipv4'); };

// ---- static files, read once at start --------------------------------------------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml' };
const files = new Map();
for (const f of fs.readdirSync(PUBLIC, { recursive: true, withFileTypes: true })) {
  if (!f.isFile()) continue;
  const full = path.join(f.parentPath, f.name);
  const body = fs.readFileSync(full);
  files.set('/' + path.relative(PUBLIC, full).split(path.sep).join('/'), { body, type: TYPES[path.extname(f.name)] || 'application/octet-stream', etag: `"${body.length.toString(36)}-${checksum(body)}"` });
}
function checksum(b) { let h = 5381; for (const x of b) h = ((h * 33) ^ x) >>> 0; return h.toString(36); }

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function sendFile(req, res, name) {
  const f = files.get(name);
  if (!f) return send(res, 404, { error: 'Not found' });
  const h = { 'content-type': f.type, etag: f.etag, 'cache-control': /\.(webp|woff2)$/.test(name) ? 'public, max-age=604800' : 'no-cache' };
  if (name.endsWith('.html')) h['content-security-policy'] = CSP;
  if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, h); return res.end(); }
  res.writeHead(200, { ...h, 'content-length': f.body.length });
  res.end(req.method === 'HEAD' ? undefined : f.body);
}
function send(res, status, data, headers = {}) {
  const body = data === undefined ? '' : JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(body);
}
async function readJson(req) {
  if (!/^application\/json/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'JSON expected.');
  let size = 0; const parts = [];
  for await (const c of req) { size += c.length; if (size > 256 * 1024) throw new HttpError(413, 'Too large.'); parts.push(c); }
  try { const v = JSON.parse(Buffer.concat(parts).toString() || '{}'); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { /* below */ }
  throw new HttpError(400, 'Bad JSON.');
}
const int = (v, lo = 1, hi = 2 ** 31 - 1) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new HttpError(400, 'Bad number.');
  return n;
};
const name = (v) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || s.length > 40) throw new HttpError(400, 'Name must be 1–40 characters.');
  return s;
};
const cookie = (value, maxAge) => `${COOKIE}=${value}; Path=${BASE}/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
const me = (u) => ({ username: u.username, isAdmin: !!u.is_admin, settings: JSON.parse(u.settings) });
const GUEST = { id: 0, username: null, is_admin: 0, settings: '{}', session: null };

async function image(req, res, getPath, maxAge) {
  const ctl = new AbortController();
  res.on('close', () => ctl.abort());
  // Read it whole before answering, so a slow phone never holds one of the few engine slots.
  const got = await images(async () => {
    if (ctl.signal.aborted) return null;
    const r = await suwa.image(await getPath(), ctl.signal);
    const type = r.headers.get('content-type') || '';
    if (!r.ok || !/^image\/(?!svg)/.test(type)) { await r.body?.cancel(); throw new HttpError(502, 'The source did not return this image.'); }
    const parts = []; let size = 0;
    for await (const c of r.body) { size += c.length; if (size > 30 * 2 ** 20) throw new HttpError(502, 'This image is too large.'); parts.push(c); }
    return { type, body: Buffer.concat(parts) };
  });
  if (!got || res.destroyed) return res.destroy();
  res.writeHead(200, { 'content-type': got.type, 'content-length': got.body.length, 'cache-control': `private, max-age=${maxAge}`, 'content-security-policy': "default-src 'none'; sandbox" });
  res.end(got.body);
}

// ---- API: [method, pattern, handler, { open, admin }] ----------------------------
const routes = [];
const on = (method, pattern, fn, opts = {}) => routes.push([method, new RegExp(`^/api${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), fn, opts]);

on('GET', '/health', () => ({ ok: true, sources: suwa.sources().length }), { open: true });
on('POST', '/login', async ({ body, ip, res }) => {
  const { token, user, maxAge } = await auth.login(body.username, body.password, ip);
  res.setHeader('set-cookie', cookie(token, maxAge));
  return me(user);
}, { open: true });
on('POST', '/register', async ({ body, ip, res }) => {
  registerCalls(ip);
  validateCredentials(body.username, body.password);
  if (db.get('SELECT 1 FROM users WHERE username = ?', body.username)) throw new HttpError(409, 'That username is taken.');
  const pass = await hashPassword(body.password);
  try { db.run('INSERT INTO users(username, pass, is_admin, created) VALUES(?,?,0,?)', body.username, pass, Date.now()); } catch (e) { if (/UNIQUE/.test(e.message)) throw new HttpError(409, 'That username is taken.'); throw e; }
  const user = db.get('SELECT * FROM users WHERE username = ?', body.username);
  const { token, maxAge } = auth.startSession(user);
  res.setHeader('set-cookie', cookie(token, maxAge));
  return me(user);
}, { open: true });
on('POST', '/logout', ({ user, res }) => { auth.logout(user.session); res.setHeader('set-cookie', cookie('', 0)); return { ok: true }; });
on('GET', '/me', ({ user }) => me(user));
on('PUT', '/me/settings', ({ user, body }) => {
  const s = JSON.stringify(body);
  if (s.length > 8000) throw new HttpError(413, 'Too large.');
  db.run('UPDATE users SET settings = ? WHERE id = ?', s, user.id);
  return { ok: true };
});
const pwTries = rateLimit(10);
on('POST', '/me/password', async ({ user, body }) => {
  pwTries(user.id);
  validatePassword(body.next);
  const row = db.get('SELECT pass FROM users WHERE id = ?', user.id);
  if (typeof body.current !== 'string' || body.current.length > 200 || !(await checkPassword(body.current, row.pass))) throw new HttpError(403, 'The current password is not right.');
  db.run('UPDATE users SET pass = ? WHERE id = ?', await hashPassword(body.next), user.id);
  auth.dropOthers(user.id, user.session);
  return { ok: true };
});
on('GET', '/me/export', ({ user }) => ({
  exported: new Date().toISOString(), username: user.username, settings: JSON.parse(user.settings),
  library: db.all('SELECT m.title, m.source_id AS source, m.url, c.name AS category, l.added FROM library l JOIN manga m ON m.id = l.manga_id LEFT JOIN categories c ON c.id = l.category_id WHERE l.user_id = ?', user.id),
  chapters: db.all('SELECT m.title, c.name AS chapter, c.url, p.read, p.bookmarked, p.page, h.read_at AS readAt FROM progress p JOIN chapters c ON c.id = p.chapter_id JOIN manga m ON m.id = p.manga_id LEFT JOIN history h ON h.user_id = p.user_id AND h.chapter_id = p.chapter_id WHERE p.user_id = ?', user.id),
}));

on('GET', '/sources', () => suwa.sources().map(({ pkg, ...s }) => s), { guest: true });
on('GET', '/list', ({ user, query, ip }) => {
  const type = { popular: 'POPULAR', latest: 'LATEST', search: 'SEARCH' }[query.get('type')];
  const q = (query.get('q') || '').trim().slice(0, 120);
  if (!type || (type === 'SEARCH' && !q)) throw new HttpError(400, 'Bad request.');
  sourceCalls(user.id > 0 ? user.id : 'guest:' + ip);
  return svc.list(user.id, query.get('source') || '', type, int(query.get('page') || 1, 1, 500), q);
}, { guest: true });
on('GET', '/manga/:id', ({ user, p, query, ip }) => { sourceCalls(user.id > 0 ? user.id : 'guest:' + ip); return svc.manga(user.id, int(p.id), query.get('refresh') === '1'); }, { guest: true });
on('GET', '/chapter/:id', ({ user, p, ip }) => { sourceCalls(user.id > 0 ? user.id : 'guest:' + ip); return svc.chapter(user.id, int(p.id)); }, { guest: true });
on('PUT', '/chapter/:id/progress', ({ user, p, body }) => {
  const pages = int(body.pages, 1, 5000);
  svc.progress(user.id, int(p.id), int(body.page, 0, pages - 1), pages, body.done === true, !!JSON.parse(user.settings).incognito);
  return { ok: true };
});
on('POST', '/chapters/mark', ({ user, body }) => {
  if (!Array.isArray(body.ids) || body.ids.length > 10000) throw new HttpError(400, 'Bad request.');
  svc.mark(user.id, body.ids.map((i) => int(i)), body);
  return { ok: true };
});

on('GET', '/library', ({ user }) => svc.library(user.id));
on('PUT', '/library/:id', ({ user, p, body }) => { svc.addLibrary(user.id, int(p.id), body.categoryId == null ? null : int(body.categoryId)); return { ok: true }; });
on('DELETE', '/library/:id', ({ user, p }) => { svc.removeLibrary(user.id, int(p.id)); return { ok: true }; });
on('POST', '/categories', ({ user, body }) => ({ id: svc.addCategory(user.id, name(body.name)) }));
on('PUT', '/categories/:id', ({ user, p, body }) => { svc.renameCategory(user.id, int(p.id), name(body.name)); return { ok: true }; });
on('DELETE', '/categories/:id', ({ user, p }) => { svc.removeCategory(user.id, int(p.id)); return { ok: true }; });

on('GET', '/history', ({ user, query }) => svc.history(user.id, query.get('before') ? int(query.get('before'), 0, Number.MAX_SAFE_INTEGER) : 0));
on('DELETE', '/history', ({ user }) => { svc.removeHistory(user.id); return { ok: true }; });
on('DELETE', '/history/:id', ({ user, p }) => { svc.removeHistory(user.id, int(p.id)); return { ok: true }; });
on('GET', '/updates', ({ user }) => ({ job: svc.job, items: svc.updates(user.id) }));
on('POST', '/updates/refresh', async ({ user }) => { if (!svc.job.running) refreshCalls(user.id); return svc.refreshLibrary(user.id); });

on('GET', '/img/cover/:id', ({ req, res, p, user, ip }) => {
  const id = int(p.id);
  const m = db.get('SELECT title, genres FROM manga WHERE id = ?', id);
  if (m && isAdult(m.title, JSON.parse(m.genres))) throw new HttpError(403, 'This title is marked as adult content and is hidden here.');
  if (!user.id) guestImages(ip);
  return image(req, res, () => `/api/v1/manga/${id}/thumbnail`, 604800);
}, { guest: true });
on('GET', '/img/page/:id/:n', ({ req, res, p, user, ip }) => {
  if (!user.id) guestImages(ip);
  return image(req, res, () => svc.pagePath(int(p.id), int(p.n, 0, 5000)), 86400);
}, { guest: true });

on('GET', '/users', () => db.all('SELECT u.id, u.username, u.is_admin AS isAdmin, u.created, (SELECT COUNT(*) FROM library l WHERE l.user_id = u.id) AS titles FROM users u ORDER BY u.id'), { admin: true });
// Other projects share this site's address, so a stolen page context alone must not be enough to manage accounts.
async function confirmAdmin(user, body) {
  pwTries(user.id);
  const row = db.get('SELECT pass FROM users WHERE id = ?', user.id);
  if (typeof body.confirm !== 'string' || body.confirm.length > 200 || !(await checkPassword(body.confirm, row.pass))) throw new HttpError(403, 'Enter your own password to confirm this.');
}
on('POST', '/users', async ({ body, user }) => {
  await confirmAdmin(user, body);
  validateCredentials(body.username, body.password);
  const pass = await hashPassword(body.password);
  try { db.run('INSERT INTO users(username, pass, is_admin, created) VALUES(?,?,0,?)', body.username, pass, Date.now()); } catch (e) { if (/UNIQUE/.test(e.message)) throw new HttpError(409, 'That username is taken.'); throw e; }
  return { ok: true };
}, { admin: true });
on('PUT', '/users/:id/password', async ({ p, body, user }) => {
  const id = int(p.id);
  await confirmAdmin(user, body);
  validatePassword(body.password);
  if (!db.run('UPDATE users SET pass = ? WHERE id = ?', await hashPassword(body.password), id).changes) throw new HttpError(404, 'No such user.');
  auth.dropOthers(id, id === user.id ? user.session : '');
  return { ok: true };
}, { admin: true });
const TEMP_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
function tempPassword(len = 14) { let s = ''; for (let i = 0; i < len; i++) s += TEMP_CHARS[randomInt(TEMP_CHARS.length)]; return s; }
on('POST', '/users/:id/password/generate', async ({ p, user, body }) => {
  const id = int(p.id);
  await confirmAdmin(user, body);
  const target = db.get('SELECT id, username FROM users WHERE id = ?', id);
  if (!target) throw new HttpError(404, 'No such user.');
  const password = tempPassword();
  db.run('UPDATE users SET pass = ? WHERE id = ?', await hashPassword(password), id);
  auth.dropOthers(id, '');
  return { username: target.username, password };
}, { admin: true });
on('POST', '/users/:id/delete', async ({ p, user, body }) => {
  const id = int(p.id);
  await confirmAdmin(user, body);
  if (id === user.id) throw new HttpError(400, 'You cannot delete the account you are using.');
  db.run('DELETE FROM users WHERE id = ?', id);
  return { ok: true };
}, { admin: true });

// ---- request handling -------------------------------------------------------------
async function handle(req, res) {
  if (isEngine(req.socket.remoteAddress)) return req.socket.destroy();
  const url = new URL(req.url, 'http://x');
  if (url.pathname === BASE) { res.writeHead(308, { location: BASE + '/' }); return res.end(); }
  if (!url.pathname.startsWith(BASE + '/')) return send(res, 404, { error: 'Not found' });
  const pathname = url.pathname.slice(BASE.length);

  if (!pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
    return sendFile(req, res, pathname === '/' ? '/index.html' : pathname);
  }

  for (const [method, re, fn, opts] of routes) {
    if (method !== req.method) continue;
    const m = re.exec(pathname);
    if (!m) continue;
    // The site is shared with other projects on the same host: writes must come from this origin and carry our header.
    if (method !== 'GET' && (!ORIGINS.has(req.headers.origin) || req.headers['x-okuma'] !== '1')) throw new HttpError(403, 'Request refused.');
    const token = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.cookie || '')?.[1];
    let user = opts.open ? null : auth.session(token);
    if (!opts.open && !opts.guest && !user) throw new HttpError(401, 'Sign in to continue.');
    if (!opts.open && !user) user = GUEST;
    if (opts.admin && !user?.is_admin) throw new HttpError(403, 'Only an admin can do that.');
    const body = method === 'POST' || method === 'PUT' ? await readJson(req) : null;
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').at(-1).trim();
    const out = await fn({ req, res, p: m.groups || {}, query: url.searchParams, body, user, ip });
    if (!res.headersSent && !res.destroyed) send(res, 200, out);
    return;
  }
  send(res, 404, { error: 'Not found' });
}

const server = http.createServer((req, res) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'same-origin');
  res.setHeader('x-robots-tag', 'noindex, nofollow');
  handle(req, res).catch((e) => {
    if (res.destroyed || e.name === 'AbortError' || e.code === 'ERR_STREAM_PREMATURE_CLOSE') return res.destroy();
    const status = e instanceof HttpError ? e.status : e instanceof URIError || e.code === 'ERR_INVALID_URL' ? 400 : 500;
    if (status === 500) console.error('[error]', req.method, req.url.split('?')[0], e);
    if (res.headersSent) return res.destroy();
    send(res, status, { error: status === 500 ? 'Something went wrong on the server.' : e.message });
  });
});
server.requestTimeout = 30_000;
server.listen(Number(process.env.PORT || 4320), '0.0.0.0', () => console.info('[web] ready'));

if (process.env.EGRESS !== 'off') startEgress(3128, isEngine);

// The engine needs about 20 s after a cold start; keep trying, then re-check daily for extension updates.
(async function boot(delay = 5000) {
  try { await suwa.bootstrap(); } catch (e) { console.warn('[boot]', e.message); return setTimeout(boot, Math.min(delay, 60_000), delay * 1.5); }
  setTimeout(boot, 24 * 3600e3);
})();
setInterval(() => svc.refreshLibrary().catch((e) => console.error('[updates]', e)), 6 * 3600e3);
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { server.close(); db.raw.close(); process.exit(0); });
