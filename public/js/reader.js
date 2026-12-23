// The reading view. Layout and paper effects follow Okuma-Reader by DrMint (MIT).
import { h, api, get, state, saveSettings, toast, opts, applyTheme } from './lib.js';

const DEFAULTS = { mode: 'auto', dir: 'auto', width: 96, stripWidth: 48, paper: true, fold: true, light: true, lightIntensity: 100, side: true, shadow: true, night: false, splitWide: true };
const LONG = /webtoon|manhwa|manhua|long strip|full colou?r/i;

export async function readerView(root, id, exit, onReady) {
  const S = { ...DEFAULTS, ...(state.settings.reader || {}) };
  const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { return null; } };
  let ch, long = null, page = 0, half = 0, sizes = [], mode, rtl, alive = true, ended = false, uiTimer, saveTimer, pending = null, token = 0, zoom = { s: 1, x: 0, y: 0 }, observer;

  const loader = h('div', { id: 'loader' });
  const book = h('div', { id: 'navImage' });
  const stage = h('div', { id: 'stage' }, book);
  const strip = h('div', { id: 'strip' });
  const night = h('div', { id: 'night' });
  const title = h('a', { class: 'rtitle' });
  const fsIcon = h('i', { class: 'm-fs' });
  const left = h('button', { class: 'rbtn' }, h('i', { class: 'm-prev' })), right = h('button', { class: 'rbtn' }, h('i', { class: 'm-next' }));
  const chapters = h('select', { 'aria-label': 'Chapter', onchange: () => go(chapters.value) });
  const slider = h('input', { type: 'range', min: 1, 'aria-label': 'Page', oninput: () => { jump(Number(slider.value) - 1); wake(); } });
  const outA = h('output'), outB = h('output');
  const panel = h('div', { id: 'panel', role: 'dialog', 'aria-label': 'Reader settings', hidden: true });
  const turn = h('div', { id: 'turn', hidden: true });
  root.className = '';
  root.replaceChildren(stage, strip, night, loader,
    h('div', { class: 'rbar top' }, h('div', {}, h('button', { class: 'rbtn', 'aria-label': 'Back to title', onclick: leave }, '✕'), title,
      h('button', { class: 'rbtn', 'aria-label': 'Fullscreen', onclick: fullscreen }, fsIcon), h('button', { class: 'rbtn', 'aria-label': 'Reader settings', onclick: () => { panel.hidden = !panel.hidden; if (!panel.hidden) { drawPanel(); panel.querySelector('button').focus(); } } }, h('i', { class: 'm-gear' })))),
    h('div', { class: 'rbar bottom' }, h('div', {}, left, chapters, outA, slider, outB, right)), panel, turn);
  root.hidden = false;
  document.body.classList.add('reading');

  const src = (n) => `api/img/page/${ch.id}/${n}`;
  const go = (cid) => { location.replace(`#/read/${cid}`); };
  function leave() { if (ch) location.hash = `#/manga/${ch.manga.id}`; else exit(); }
  function fullscreen() { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => toast('Fullscreen is not available here.')); }
  const onFs = () => fsIcon.classList.toggle('on', !!document.fullscreenElement);

  // ---- modes ----
  function decide() {
    const own = store(`okuma:mode:${ch.manga.id}`) || S.mode;
    // Settled once per chapter: a shorter page later on must not flip the mode while reading.
    if (long === null && (sizes[page] || LONG.test(ch.manga.genres.join(',')) || /webtoons|asura/i.test(ch.manga.source))) long = LONG.test(ch.manga.genres.join(',')) || /webtoons|asura/i.test(ch.manga.source) || sizes[page].h / sizes[page].w > 2.3;
    mode = own !== 'auto' ? own : long ? 'strip' : innerWidth > innerHeight * 1.15 ? 'double' : 'single';
    rtl = S.dir === 'auto' ? !long : S.dir === 'rtl';
  }
  function applyLight() {
    book.style.setProperty('--light-opacity', String((S.lightIntensity ?? 100) / 100));
  }
  function apply() {
    decide();
    const isStrip = mode === 'strip';
    document.body.classList.toggle('strip', isStrip);
    root.classList.toggle('rtl', rtl && !isStrip);
    stage.hidden = isStrip; strip.hidden = !isStrip; night.hidden = !S.night;
    book.className = ['paper', 'fold', 'light', 'shadow'].filter((k) => S[k]).map((k) => 'fx-' + k).join(' ');
    applyLight();
    const [l, r] = rtl && !isStrip ? [ch.next, ch.prev] : [ch.prev, ch.next];
    const nameOf = (c, isNext) => (c ? `${isNext ? 'Next' : 'Previous'} chapter: ${c.name}` : `No ${isNext ? 'next' : 'previous'} chapter`);
    for (const [b, c] of [[left, l], [right, r]]) { b.disabled = !c; b.title = nameOf(c, c === ch.next); b.setAttribute('aria-label', b.title); b.onclick = () => c && go(c.id); }
    if (isStrip) buildStrip(); else { unwatch(); strip.replaceChildren(); show(); }
  }

  // ---- paged ----
  const wide = (n) => sizes[n] && sizes[n].w > sizes[n].h;
  /** Pages shown together with page n. Wide pages are split into two halves when auto-split is on. */
  function spread(n) {
    if (mode !== 'double') return [n];
    if (wide(n)) return S.splitWide ? [n, n] : [n];
    if (n === 0) return [n];
    let start = 1;
    for (let i = 1; i <= n; i++) { if (wide(i)) { start = i + 1; } }
    const first = n - ((n - start) % 2);
    return first + 1 < ch.pages && !wide(first + 1) ? [first, first + 1] : [first];
  }
  const retries = {};
  const cache = new Map();
  const RETRY_DELAYS = [700, 1600, 3200];
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const loadImg = async (n) => {
    let last;
    for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
      if (attempt) await wait(RETRY_DELAYS[attempt - 1]);
      if (!alive) throw new Error('page');
      try {
        return await new Promise((ok, no) => {
          const i = new Image();
          i.decoding = 'async';
          i.onload = () => { sizes[n] = { w: i.naturalWidth, h: i.naturalHeight }; ok(i); };
          i.onerror = () => no(new Error('page'));
          const r = retries[n] || 0;
          i.src = src(n) + (attempt || r ? `?r=${r}-${attempt}` : '');
        });
      } catch (e) { last = e; }
    }
    throw last;
  };
  const image = (n) => { if (!cache.has(n)) { const p = loadImg(n); p.catch(() => cache.delete(n)); cache.set(n, p); } return cache.get(n); };
  let preloadRun = 0, preloadPaused = 0;
  // Sources often rate-limit image bursts (HTTP 429). Prefetch gently and stop on the first failure.
  function preload(pages) {
    const run = ++preloadRun;
    if (Date.now() < preloadPaused) return;
    const todo = [];
    const add = (n) => { if (n >= 0 && n < ch.pages && !todo.includes(n) && !pages.includes(n)) todo.push(n); };
    add(pages.at(-1) + 1); add(pages.at(-1) + 2); add(pages[0] - 1);
    (async () => {
      for (const n of todo) {
        await wait(350);
        if (!alive || run !== preloadRun) return;
        try { await image(n); } catch { preloadPaused = Date.now() + 15_000; return; }
      }
    })();
  }

  async function show() {
    const my = ++token;
    ended = false; turn.hidden = true; resetZoom();
    update();
    loader.classList.add('on');
    let imgs, pages = spread(page);
    try {
      // Each loaded page may turn out to be landscape and change the pairing: repeat until it settles.
      for (let key = ''; key !== pages.join();) { key = pages.join(); imgs = await Promise.all(pages.map(image)); pages = spread(page); }
    } catch {
      if (my !== token || !alive) return;
      loader.classList.remove('on');
      book.replaceChildren(h('div', { class: 'stripend' }, h('p', {}, 'This page did not load.'), h('button', { class: 'btn main', onclick: () => { [...new Set(pages)].forEach((n) => { retries[n] = (retries[n] || 0) + 1; }); show(); } }, 'Try again')));
      return;
    }
    if (my !== token || !alive) return;
    loader.classList.remove('on');
    if (page === 0 && mode !== 'strip') { const before = mode; decide(); if (mode !== before) return apply(); }
    page = pages[0];
    const splitSpread = pages.length === 2 && pages[0] === pages[1];
    const singleHalf = mode === 'single' && pages.length === 1 && S.splitWide && wide(pages[0]);
    if (splitSpread || singleHalf) {
      const n = pages[0], base = imgs[0];
      const halfImg = (side) => {
        const c = base.cloneNode(false);
        c.removeAttribute('style');
        c.className = `half half-${side}`;
        c.alt = ''; c.draggable = false;
        c._ratio = (sizes[n].w / 2) / sizes[n].h;
        return c;
      };
      imgs = splitSpread ? [halfImg('left'), halfImg('right')] : [halfImg((rtl ? ['right', 'left'] : ['left', 'right'])[half] || 'left')];
    }
    book.classList.toggle('double', pages.length === 2);
    const order = splitSpread || singleHalf ? imgs : (rtl ? [...imgs].reverse() : imgs);
    order.forEach((i) => { i.alt = ''; i.draggable = false; });
    book.replaceChildren(...order, ...['paper', 'fold', 'lighting', 'specular'].map((c) => h('div', { class: 'fx ' + c })));
    layout(pages);
    update(pages); record(pages.at(-1));
    preload(pages);
    for (const k of cache.keys()) if (Math.abs(k - page) > 14) cache.delete(k);
  }

  function layout(pages) {
    const imgs = [...book.querySelectorAll('img')];
    if (!imgs.length) return;
    const ratioOf = (i) => i._ratio || i.naturalWidth / i.naturalHeight;
    const ratio = imgs.reduce((a, i) => a + ratioOf(i), 0);
    const scale = S.width / 100;
    const vmin = Math.min(innerWidth, innerHeight) / 100;
    const done = page / Math.max(1, ch.pages - 1);
    const edge = S.side && pages.length === 2 ? Math.min(ch.pages / 150 * 4, 6) * vmin * scale : 0;
    let H = innerHeight * scale;
    if (H * ratio + edge > innerWidth * scale) H = (innerWidth * scale - edge) / ratio;
    imgs.forEach((i) => { const r = ratioOf(i); i.style.height = `${H}px`; i.style.width = `${H * r}px`; });
    const seen = done * edge, rest = (1 - done) * edge;
    book.style.paddingLeft = `${rtl ? rest : seen}px`; book.style.paddingRight = `${rtl ? seen : rest}px`;
    const shift = (rtl ? rest - seen : seen - rest);
    book.querySelectorAll('.fold,.lighting,.specular').forEach((e) => { e.style.backgroundSize = `calc(100% + ${Math.abs(shift)}px) 100%`; e.style.backgroundPosition = shift > 0 ? 'left' : 'right'; });
  }
  function step(d) {
    if (!ch) return;
    if (mode === 'strip') return scrollBy({ top: d * innerHeight * .85, behavior: 'smooth' });
    if (ended) { if (d > 0) return ch.next ? go(ch.next.id) : leave(); return show(); }
    if (mode === 'single' && S.splitWide && wide(page)) {
      if (d > 0 && half === 0) { half = 1; show(); return; }
      if (d < 0 && half === 1) { half = 0; show(); return; }
    }
    const s = spread(page);
    const n = d > 0 ? s.at(-1) + 1 : s[0] - 1;
    if (n >= ch.pages) { ended = true; turn.replaceChildren(...endOf()); turn.hidden = false; turn.querySelector('.btn')?.focus(); return; }
    if (n < 0) return ch.prev ? toast('First page. Use the arrows below for the previous chapter.') : toast('This is the first page.');
    half = d < 0 && mode === 'single' && S.splitWide && wide(n) ? 1 : 0;
    page = n; show();
  }
  const endOf = () => [h('p', { class: 'soft' }, `Finished ${ch.name}`), h('h2', {}, ch.next ? `Next: ${ch.next.name}` : 'You are up to date'),
    ch.next ? h('button', { class: 'btn main', onclick: () => go(ch.next.id) }, 'Read next chapter') : h('button', { class: 'btn main', onclick: leave }, 'Back to title'), mode !== 'strip' && h('button', { class: 'btn quiet', onclick: () => show() }, 'Stay here')].filter(Boolean);

  // ---- continuous ----
  let endObserver, atEnd = false;
  function unwatch() { observer?.disconnect(); endObserver?.disconnect(); }
  function buildStrip() {
    atEnd = false;
    unwatch(); token++; loader.classList.remove('on');
    strip.style.width = `${S.stripWidth}%`;
    const seen = new Map();
    const slots = Array.from({ length: ch.pages }, (_, n) => {
      const img = h('img', { alt: `Page ${n + 1}`, loading: Math.abs(n - page) < 3 ? 'eager' : 'lazy', decoding: 'async' });
      const slot = h('div', { class: 'slot' }, img); slot.n = n;
      let tries = 0;
      const showRetry = () => {
        slot.querySelector('.retry') || slot.append(h('button', { class: 'btn retry', onclick: (e) => { e.stopPropagation(); tries = 0; retries[n] = (retries[n] || 0) + 1; e.target.remove(); img.src = `${src(n)}?r=${retries[n]}`; } }, 'Page did not load. Try again'));
      };
      img.onload = () => { tries = 0; img.classList.add('ok'); if (n === ch.pages - 1) finish(); sizes[n] = { w: img.naturalWidth, h: img.naturalHeight }; slot.querySelector('.retry')?.remove(); };
      img.onerror = () => {
        if (!alive) return;
        if (tries < 2) {
          tries++;
          retries[n] = (retries[n] || 0) + 1;
          setTimeout(() => { if (alive && !img.classList.contains('ok')) img.src = `${src(n)}?r=${retries[n]}`; }, 700 * tries);
        } else showRetry();
      };
      img.src = src(n);
      return slot;
    });
    const end = h('div', { class: 'stripend' }, endOf());
    strip.replaceChildren(...slots, end);
    const start = page;
    if (start > 0) slots[start].scrollIntoView(); else scrollTo(0, 0);
    observer = new IntersectionObserver((es) => {
      for (const e of es) seen.set(e.target, e.isIntersecting);
      const vis = slots.filter((s) => seen.get(s));
      if (vis.length) { page = vis[0].n; update(); if (!atEnd) record(page); }
    }, { rootMargin: '-35% 0px -35% 0px' });
    slots.forEach((s) => observer.observe(s));
    // Finished means: the last page really loaded and the end panel came into view.
    function finish() { if (atEnd && slots.at(-1).firstChild.classList.contains('ok')) record(ch.pages - 1, true); }
    endObserver = new IntersectionObserver(([e]) => { atEnd = e.isIntersecting; finish(); }, { threshold: .3 });
    endObserver.observe(end);
    update();
  }

  function jump(n) { half = 0; page = Math.max(0, Math.min(ch.pages - 1, n)); if (mode === 'strip') strip.children[page].scrollIntoView(); else show(); }
  function update(pages = [page]) {
    slider.max = ch.pages; slider.value = page + 1; slider.setAttribute('aria-valuetext', `Page ${page + 1} of ${ch.pages}`);
    const two = pages.length === 2 && pages[0] !== pages[1];
    const cur = two ? `${pages[0] + 1}–${pages[1] + 1}` : String(page + 1);
    const flip = rtl && mode !== 'strip';
    outA.textContent = flip ? ch.pages : cur; outB.textContent = flip ? cur : ch.pages;
  }

  // ---- progress ----
  function record(n, finished) {
    if (state.guest) return;
    const done = mode === 'strip' ? !!finished : n >= ch.pages - 1;
    pending = { id: ch.id, body: { page: n, pages: ch.pages, done } };
    clearTimeout(saveTimer); saveTimer = setTimeout(flush, done ? 0 : 700);
  }
  function flush() {
    clearTimeout(saveTimer);
    if (!pending) return;
    const p = pending; pending = null;
    return api('PUT', `/chapter/${p.id}/progress`, p.body, { keepalive: true }).catch((e) => { if (alive && e.status !== 401) toast('Progress was not saved. ' + e.message); });
  }

  // ---- settings panel ----
  function drawPanel() {
    const save = (patch) => { Object.assign(S, patch); saveSettings({ reader: { ...S } }); apply(); };
    const own = store(`okuma:mode:${ch.manga.id}`);
    const MODES = [['auto', 'Automatic'], ['single', 'Single page'], ['double', 'Double page'], ['strip', 'Continuous scroll']];
    const pick = (label, list, cur, fn) => h('label', { class: 'field' }, h('span', { class: 'small' }, label), h('select', { onchange: (e) => fn(e.target.value) }, opts(list, cur)));
    const range = (label, key, min) => h('label', { class: 'field' }, h('span', { class: 'small' }, label), h('input', { type: 'range', min, max: 100, value: S[key], oninput: (e) => { S[key] = Number(e.target.value); if (mode === 'strip') strip.style.width = `${S.stripWidth}%`; else layout(spread(page)); }, onchange: () => save({}) }));
    const check = (label, key) => h('label', { class: 'opt' }, label, h('input', { type: 'checkbox', checked: S[key], onchange: (e) => save({ [key]: e.target.checked }) }));
    const lightCheck = h('label', { class: 'opt' }, 'Realistic lighting', h('input', { type: 'checkbox', checked: S.light, onchange: (e) => { save({ light: e.target.checked }); drawPanel(); } }));
    const lightField = () => {
      const out = h('span', { class: 'small' }, `Lighting intensity (${S.lightIntensity ?? 100}%)`);
      return h('label', { class: 'field' }, out, h('input', { type: 'range', min: 0, max: 100, value: S.lightIntensity ?? 100, 'aria-label': 'Lighting intensity', oninput: (e) => { S.lightIntensity = Number(e.target.value); out.textContent = `Lighting intensity (${S.lightIntensity}%)`; applyLight(); }, onchange: () => save({}) }));
    };
    const items = [
      h('button', { class: 'btn quiet close', onclick: () => { panel.hidden = true; } }, 'Close'), h('h2', {}, 'Reader'), h('br'),
      pick('Reading mode for this title', [['', `Default (${MODES.find((m) => m[0] === S.mode)[1].toLowerCase()})`], ...MODES.slice(1)], own || '', (v) => { store(`okuma:mode:${ch.manga.id}`, v); apply(); drawPanel(); }),
      pick('Default reading mode', MODES, S.mode, (v) => { save({ mode: v }); drawPanel(); }),
      mode !== 'strip' ? pick('Direction', [['auto', 'Automatic'], ['rtl', 'Right to left (manga)'], ['ltr', 'Left to right']], S.dir, (v) => save({ dir: v })) : '',
      mode === 'strip' ? range('Strip width', 'stripWidth', 20) : range('Page size', 'width', 40),
      mode !== 'strip' ? check('Auto-split double-page spreads', 'splitWide') : '',
      mode !== 'strip' ? [check('Paper texture', 'paper'), check('Book fold', 'fold'), lightCheck, S.light ? lightField() : '', check('Side pages', 'side'), check('Book shadow', 'shadow')] : '',
      check('Warm night filter', 'night'),
      h('label', { class: 'opt' }, 'Light theme', h('input', { type: 'checkbox', checked: state.settings.theme === 'light', onchange: (e) => { saveSettings({ theme: e.target.checked ? 'light' : 'dark' }); applyTheme(); } })),
      h('p', { class: 'small soft' }, 'Keys: arrows turn pages, [ and ] change chapter, F fullscreen, M menu, + and − zoom.'),
    ];
    panel.replaceChildren(...items.flat(Infinity).filter((x) => x != null && x !== false));
  }

  // ---- input ----
  const setUi = (on) => root.classList.toggle('quiet-ui', !on);
  function wake() { setUi(true); clearTimeout(uiTimer); uiTimer = setTimeout(() => { if (panel.hidden) setUi(false); }, 3200); }
  function resetZoom() { zoom = { s: 1, x: 0, y: 0 }; book.style.transform = ''; }
  function setZoom(s, cx = innerWidth / 2, cy = innerHeight / 2) {
    s = Math.max(1, Math.min(5, s));
    if (s === 1) return resetZoom();
    const r = book.getBoundingClientRect(), ox = r.left - zoom.x, oy = r.top - zoom.y, k = s / zoom.s;
    zoom = { s, x: cx - (cx - r.left) * k - ox, y: cy - (cy - r.top) * k - oy };
    paint();
  }
  const paint = () => { book.style.transform = `translate(${zoom.x}px,${zoom.y}px) scale(${zoom.s})`; };
  const pts = new Map(); let down = null, pinch = null;
  stage.onpointerdown = (e) => { if (e.button) return; if (e.target.closest('button')) return; stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, e); if (pts.size === 1) down = { x: e.clientX, y: e.clientY, zx: zoom.x, zy: zoom.y, moved: false }; else if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), s: zoom.s }; if (down) down.moved = true; } };
  stage.onpointermove = (e) => {
    if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, e);
    if (pinch && pts.size === 2) { const [a, b] = [...pts.values()]; return setZoom(pinch.s * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / pinch.d, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2); }
    if (!down) return;
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    if (Math.hypot(dx, dy) > 8) down.moved = true;
    if (zoom.s > 1 && down.moved && !pinch) { zoom.x = down.zx + dx; zoom.y = down.zy + dy; paint(); }
  };
  stage.onpointerup = stage.onpointercancel = (e) => {
    if (!pts.delete(e.pointerId)) return;
    if (pinch) { if (!pts.size) { pinch = null; down = null; } return; }
    if (!down || e.type === 'pointercancel') { down = null; return; }
    const dx = e.clientX - down.x, dy = e.clientY - down.y, moved = down.moved; down = null;
    if (!panel.hidden) { panel.hidden = true; return; }
    if (zoom.s > 1) { if (!moved) tapUi(); return; }
    if (moved) { if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) step((dx > 0) === rtl ? 1 : -1); return; }
    const rects = [...book.querySelectorAll('img')].map((i) => i.getBoundingClientRect());
    const left = rects.length ? Math.min(...rects.map((r) => r.left)) : 0;
    const width = Math.max(1, rects.length ? Math.max(...rects.map((r) => r.right)) - left : innerWidth);
    const x = (e.clientX - left) / width;
    if (x < .3) step(rtl ? 1 : -1); else if (x > .7) step(rtl ? -1 : 1); else tapUi();
  };
  const tapUi = () => { const on = root.classList.contains('quiet-ui'); clearTimeout(uiTimer); setUi(on); };
  strip.onclick = (e) => { if (e.target.closest('button, a')) return; if (!panel.hidden) panel.hidden = true; else tapUi(); };
  stage.addEventListener('wheel', (e) => { e.preventDefault(); if (e.ctrlKey) return setZoom(zoom.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY); if (zoom.s > 1) { zoom.x -= e.deltaX; zoom.y -= e.deltaY; return paint(); } const t = Date.now(); if (Math.abs(e.deltaY) > 20 && t - (stage.w || 0) > 260) { stage.w = t; step(e.deltaY > 0 ? 1 : -1); } }, { passive: false });
  const onMove = (e) => { if (e.pointerType === 'mouse' && (e.clientY < 90 || e.clientY > innerHeight - 90)) wake(); };
  const onKey = (e) => {
    if (!ch || e.altKey || e.ctrlKey || e.metaKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    const k = e.key;
    if (k === 'Escape') { if (!panel.hidden) panel.hidden = true; else if (ended) show(); else if (!document.fullscreenElement) leave(); return; }
    if ((k === ' ' || k === 'Enter') && e.target.tagName === 'BUTTON') return;
    const map = mode === 'strip' ? { ArrowRight: () => step(1), ArrowLeft: () => step(-1) } : { ArrowRight: () => step(rtl ? -1 : 1), ArrowLeft: () => step(rtl ? 1 : -1), ArrowDown: () => step(1), ArrowUp: () => step(-1), PageDown: () => step(1), PageUp: () => step(-1), ' ': () => step(e.shiftKey ? -1 : 1), Home: () => jump(0), End: () => jump(ch.pages - 1), '+': () => setZoom(zoom.s * 1.25), '=': () => setZoom(zoom.s * 1.25), '-': () => setZoom(zoom.s / 1.25) };
    const all = { ...map, f: fullscreen, m: tapUi, '[': () => ch.prev && go(ch.prev.id), ']': () => ch.next && go(ch.next.id) };
    const fn = all[k] || all[k.toLowerCase()];
    if (fn) { e.preventDefault(); fn(); }
  };
  let rz; const onResize = () => { clearTimeout(rz); rz = setTimeout(() => { if (!ch || !alive) return; const before = mode; decide(); if (mode !== before) apply(); else if (mode !== 'strip') { resetZoom(); layout(spread(page)); } }, 120); };
  const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
  addEventListener('keydown', onKey); addEventListener('resize', onResize); addEventListener('pointermove', onMove);
  document.addEventListener('visibilitychange', onHide); document.addEventListener('fullscreenchange', onFs); onFs();

  // ---- start ----
  // Handed over before any waiting, so leaving mid-load always cleans up this instance and never the next one.
  onReady(dispose);
  loader.classList.add('on');
  try {
    ch = await get(`/chapter/${id}`);
    if (alive) {
      page = ch.page;
      document.title = `${ch.manga.title}: ${ch.name}`;
      title.href = `#/manga/${ch.manga.id}`;
      title.append(h('b', {}, ch.manga.title), h('span', { class: 'small soft' }, ch.name));
      chapters.replaceChildren(...opts([[ch.id, ch.name]], ch.id));
      if (page > 0) await image(page).catch(() => {}); // its shape helps choose the mode
      if (alive) { apply(); wake(); }
      get(`/manga/${ch.manga.id}`).then((m) => { if (alive) chapters.replaceChildren(...opts(m.chapters.map((c) => [c.id, c.name]), ch.id)); }).catch(() => {});
    }
  } catch (e) {
    loader.classList.remove('on');
    if (alive) { turn.replaceChildren(h('h2', {}, 'This chapter did not open'), h('p', {}, e.message), h('button', { class: 'btn main', onclick: () => dispatchEvent(new Event('hashchange')) }, 'Try again'), h('button', { class: 'btn quiet', onclick: () => history.back() }, 'Go back')); turn.hidden = false; }
  }
  function dispose() {
    if (!alive) return;
    alive = false; flush(); unwatch(); clearTimeout(uiTimer); clearTimeout(rz);
    removeEventListener('keydown', onKey); removeEventListener('resize', onResize); removeEventListener('pointermove', onMove);
    document.removeEventListener('visibilitychange', onHide); document.removeEventListener('fullscreenchange', onFs);
    root.replaceChildren(); root.hidden = true; document.body.classList.remove('reading', 'strip');
  }
}
