const ADULT_GENRE = /^(adult|hentai|smut|erotica|porn\w*|ecchi hentai|nsfw|18\+|r-?18|mature \(18\+\)|sexual violence|lolicon|shotacon|loli|shota|incest|rape|nsfw content)$/i;
const ADULT_TITLE = /\b(hentai|porn\w*|nsfw|r-?18|uncensored|xxx|futanari|netorare|milf|paizuri|oppai|dick|cock|pussy|boobs?|tits|blowjob|creampie|gangbang|sex slave)\b|18\+/i;
/** Explicit titles are never listed or opened, whichever source they come from. */
export const isAdult = (title, genres = []) => ADULT_TITLE.test(title) || genres.some((g) => ADULT_GENRE.test(String(g).trim()));

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** Runs at most `n` jobs at a time; the rest wait in order. */
export function limiter(n, maxQueue = Infinity) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= n || !queue.length) return;
    active++;
    const { fn, ok, no } = queue.shift();
    Promise.resolve().then(fn).then(ok, no).finally(() => { active--; next(); });
  };
  return (fn) => new Promise((ok, no) => {
    if (queue.length >= maxQueue) return no(new HttpError(503, 'The server is busy. Try again in a moment.'));
    queue.push({ fn, ok, no });
    next();
  });
}

/** Small TTL cache that also joins identical requests already in flight. */
export function ttlCache(max, ttl) {
  const m = new Map();
  return async (key, fn) => {
    const hit = m.get(key);
    if (hit && hit.until > Date.now()) return hit.value;
    const value = fn();
    m.delete(key);
    m.set(key, { value, until: Date.now() + ttl });
    if (m.size > max) m.delete(m.keys().next().value);
    value.catch(() => { if (m.get(key)?.value === value) m.delete(key); });
    return value;
  };
}

/** Token bucket per user, for calls that reach outside. */
export function rateLimit(perMinute) {
  const m = new Map();
  return (key) => {
    const now = Date.now();
    const b = m.get(key) || { n: perMinute, t: now };
    b.n = Math.min(perMinute, b.n + ((now - b.t) / 60000) * perMinute);
    b.t = now;
    m.set(key, b);
    if (b.n < 1) throw new HttpError(429, 'Slow down a little and try again.');
    b.n -= 1;
  };
}
