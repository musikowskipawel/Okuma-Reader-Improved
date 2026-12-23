import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { HttpError, limiter } from './util.mjs';

const N = 2 ** 15, R = 8, P = 1, LEN = 32;
const SESSION_MS = 60 * 864e5;
const hashSlot = limiter(2); // every hash takes 32 MB: never run many at once

const derive = (pw, salt, n = N) => hashSlot(() => new Promise((ok, no) =>
  scrypt(pw.normalize('NFKC'), salt, LEN, { N: n, r: R, p: P, maxmem: 128 * n * R * 2 }, (e, k) => (e ? no(e) : ok(k)))));

export async function hashPassword(pw) {
  const salt = randomBytes(16);
  return `scrypt$${N}$${salt.toString('base64')}$${(await derive(pw, salt)).toString('base64')}`;
}
export async function checkPassword(pw, stored) {
  const [, n, salt, key] = stored.split('$');
  return timingSafeEqual(await derive(pw, Buffer.from(salt, 'base64'), Number(n)), Buffer.from(key, 'base64'));
}
export function validateCredentials(username, password) {
  if (typeof username !== 'string' || !/^[a-z0-9_.-]{3,32}$/i.test(username)) {
    throw new HttpError(400, 'Username: 3–32 letters, digits, dots, dashes or underscores.');
  }
  validatePassword(password);
}
export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 10 || password.length > 200) {
    throw new HttpError(400, 'Password must be 10–200 characters long.');
  }
}

const sha = (t) => createHash('sha256').update(t).digest('hex');

/** Failed sign-ins per key within a sliding 15 minute window. */
class Failures {
  constructor(max) { this.max = max; this.map = new Map(); }
  recent(k) { return (this.map.get(k) || []).filter((t) => t > Date.now() - 9e5); }
  blocked(k) { return this.recent(k).length >= this.max; }
  add(k) {
    if (this.map.size > 5000) for (const key of this.map.keys()) if (!this.recent(key).length) this.map.delete(key);
    this.map.set(k, [...this.recent(k), Date.now()]);
  }
}

/** One IPv6 customer owns a whole /64, so count it as one address. */
const bucket = (ip) => (ip.includes(':') && !ip.startsWith('::ffff:') ? ip.split(':').slice(0, 4).join(':') : ip);

export function createAuth(db) {
  const known = new Map(); // where each account last signed in from: those places survive an attack on the account
  const byIp = new Failures(10);
  // Per account and address, so a stranger cannot lock the owner out of their own account.
  const byPair = new Failures(6);
  const byUser = new Failures(60);
  let dummy;

  function startSession(user) {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    db.run('DELETE FROM sessions WHERE expires < ?', now);
    db.run('INSERT INTO sessions(token, user_id, created, expires) VALUES(?,?,?,?)', sha(token), user.id, now, now + SESSION_MS);
    return { token, user, maxAge: SESSION_MS / 1000 };
  }

  return {
    startSession,
    async login(username, password, ip) {
      if (typeof username !== 'string' || typeof password !== 'string' || username.length > 64 || password.length > 200) {
        throw new HttpError(400, 'Enter a username and password.');
      }
      ip = bucket(ip);
      const u = username.toLowerCase();
      if (byIp.blocked(ip) || byPair.blocked(ip + ' ' + u) || (byUser.blocked(u) && !known.get(u)?.includes(ip))) {
        throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
      }
      // Count first, so parallel guesses cannot slip past the limit.
      byIp.add(ip); byPair.add(ip + ' ' + u); byUser.add(u);
      const user = db.get('SELECT * FROM users WHERE username = ?', username);
      dummy ??= await hashPassword(randomBytes(12).toString('hex'));
      const ok = await checkPassword(password, user ? user.pass : dummy);
      if (!user || !ok) throw new HttpError(401, 'Wrong username or password.');
      byIp.map.delete(ip); byPair.map.delete(ip + ' ' + u); known.set(u, [ip, ...(known.get(u) || []).filter((x) => x !== ip)].slice(0, 8));
      return startSession(user);
    },
    session(token) {
      if (!token || token.length > 100) return null;
      return db.get(`SELECT u.id, u.username, u.is_admin, u.settings, s.token AS session FROM sessions s
        JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires > ?`, sha(token), Date.now()) || null;
    },
    logout: (session) => db.run('DELETE FROM sessions WHERE token = ?', session),
    dropOthers: (userId, keep = '') => db.run('DELETE FROM sessions WHERE user_id = ? AND token <> ?', userId, keep),
  };
}
