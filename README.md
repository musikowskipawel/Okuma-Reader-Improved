# Okuma Reader Improved

A fast, self-hosted manga and comic reader frontend built on the look and paper-effect foundation of
[DrMint/Okuma-Reader](https://github.com/DrMint/Okuma-Reader). It turns a single-title book reader into
a complete reading workspace: multi-source search and browsing, a categorized library, updates,
history, reading progress, accounts, and a configurable reader with double-page spreads, continuous
scroll, touch gestures, zoom, and realistic book effects.

The client is plain vanilla JavaScript (ES modules), CSS, and static assets — no build step, no
framework, and no third-party runtime requests.

![Okuma Browse view](docs/screenshots/browse.webp)

## Screenshots

| Search across sources + preview | Reader: double-page spread with paper effects |
|---|---|
| ![Search results with preview panel](docs/screenshots/search-preview.webp) | ![Double-page reader with book effects](docs/screenshots/reader-spread.webp) |

| Reader settings | Mobile layout |
|---|---|
| ![Reader settings panel](docs/screenshots/reader-settings.webp) | ![Okuma mobile browse view](docs/screenshots/mobile-browse.webp) |

> Screenshots are from the live public deployment in guest mode. Manga covers and pages belong to
> their respective creators and rights holders.

## What it does

Okuma is the browser client for a server-backed manga reader:

- **Find** titles across multiple manga sources at once, with grouped duplicates and a source picker.
- **Read** in single-page, double-page, right-to-left, left-to-right, or continuous-scroll mode.
- **Track** reading progress, read chapters, bookmarks, history, and library updates.
- **Organize** titles with categories, filters, and sorting.
- **Personalize** with dark/light themes, per-title reading modes, page sizing, and book realism effects.
- **Share access safely** with individual accounts, guest browsing, and admin account tools.

The frontend talks to an Okuma API under a relative `api/` path. The API server, database, and source
engine (Suwayomi) are deployed alongside these static files and are not part of this repository; see
[Backend expectations](#backend-expectations).

## Features

### Accounts, guests and admin

- Sign in, create an account, and sign out.
- **Browse as guest** without an account; guests can search, browse, preview titles, and read.
- Guest settings survive page refresh in the current browser session; guest reading progress is not
  saved.
- Change password from Settings; other sessions are signed out.
- Admin-only **Accounts** panel:
  - list users and how many titles are in each library;
  - create accounts;
  - set a user's password;
  - generate a temporary password (copyable) for a user;
  - delete a user and their library/history after confirming with the admin's own password.
- Export your library, history, and progress as `okuma-export.json`.
- **Incognito** mode stops recording history and reading progress.
- Automatic return to the sign-in screen when the server reports an expired session (`401`).

### Library

- Cover grid with unread-count badges and source names.
- Create, rename, and delete categories; category chips show per-category counts.
- Save the selected category, filter, and sort order per account.
- Filter by title, author, or genre.
- Quick filters: **Everything**, **Unread**, **Started**, **Not started**, **Bookmarked**.
- Sort by title, last read, most unread, latest chapter, or date added.
- Add or remove titles from the preview panel or title page, and assign a category on the title page.

### Updates and history

- **Updates**: daily-grouped list of new chapters from library titles; tracks server-side refresh
  progress with a live counter and a **Check now** action. New chapters link straight to the reader.
- **History**: reading sessions grouped by day, showing chapter name, read/finished state, saved page
  position, and time. Open any entry to resume where you stopped, remove individual entries, or clear
  the whole history (read marks stay). Older entries load in pages of 60.

### Browse and multi-source search

- **Browse** one source at a time, switching between **Popular** and **Latest** where the source
  supports them; load results page by page without duplicates. The last used source is remembered.
- **Search** every enabled source in parallel:
  - per-source chips show result counts, loading spinners, and failures; click a failed source to
    retry it, or click a source to see only its results;
  - titles from multiple sources are normalized and grouped into one cover with a **"N sources"**
    label (or switch to **Group by source** shelves);
  - title matching strips common edition suffixes (`Official`, `Color`, `Webtoon`, `Digital`, etc.)
    and ranks exact/prefix/substring matches;
  - results are limited to 120 titles to keep the page fast;
  - the last search stays cached so returning from a chapter is instant;
  - search state is kept in the URL (`#/search?q=...&m=...`), so results and an open preview can be
    bookmarked or reloaded;
  - selecting a result opens a sticky preview beside the results (or a full-screen sheet on mobile);
    **Esc** closes it and returns focus to the result.
- Source visibility can be toggled in **Settings > Sources used in search**.

### Title details and chapter management

The same panel serves both the search/browse preview and the full title page:

- Cover, title, author/artist, source, status, expandable synopsis, and genre chips.
- **Start reading / Continue** button for the first unread or last read chapter.
- **Add to library / In library** toggle and category selector.
- **Find in other sources**, **Full page**, and **Open on the source** actions.
- When a preview is opened from grouped search results, a source selector shows every source that
  has the title; if a source has no chapters or fails, the preview automatically moves to the next
  matching source.
- Chapter list with:
  - search by chapter name or number;
  - newest-first / oldest-first toggle;
  - progressive loading (80 chapters at first, then 300 more per click);
  - bookmark stars;
  - mark individual chapters read/unread;
  - mark a chapter and all earlier chapters read;
  - mark all read/unread;
  - refresh from the source, with cached-chapter fallback warning if the source fails.

### Reader

The reader is the centerpiece and extends the original Okuma look with both layout and usability
improvements.

**Modes and layout**

- **Automatic**, **Single page**, **Double page**, and **Continuous scroll** modes.
- A per-title mode override can be set and remembered separately from the global default.
- Automatic mode detects long-strip titles from genres/source names and page aspect ratio, uses
  double-page spreads on landscape screens, and single-page on portrait screens.
- Mode is decided once the chapter settles so a later short page cannot flip the layout mid-read.
- Right-to-left (manga) / left-to-right / automatic reading direction. RTL flips spread order, arrow
  keys, tap zones, swipe direction, and page-number display.
- **Auto-split double-page spreads**: wide/scanned spreads are split into two half-pages and displayed
  as a proper spread, or stepped half-by-half in single-page mode. Cover and wide-page boundaries
  reset pairing correctly.
- Continuous scroll uses lazy-loaded images, tracks the current visible page, and only marks the
  chapter finished when the last page has actually loaded and the end panel is visible.
- End-of-chapter panel with **Read next chapter** and **Stay here**.

**Comfort and effects**

- Page size and strip width sliders.
- Paper texture, book fold, realistic lighting with adjustable intensity, progress-aware side pages,
  book shadow, and a warm night filter.
- Dark and light themes; light mode automatically disables the lighting overlay.
- Side pages grow/shrink based on reading progress to mimic a real stack of pages.

**Navigation and input**

- Previous/next page buttons, page slider, chapter dropdown, previous/next chapter buttons, and a
  back-to-title button.
- Auto-hiding chrome (**quiet UI**) with wake on mouse movement near the bars or a center tap.
- Keyboard shortcuts: arrows, `PageUp`/`PageDown`, space for page turns; `[`/`]` for chapters; `F` for
  fullscreen; `M` to toggle the UI; `+`/`-` to zoom; `Home`/`End` for first/last page; `Esc` to close.
- Tap zones are measured against the actual page image rather than the whole viewport (left 30% /
  right 30% / center 40%), so clicks in the surrounding desk still behave predictably.
- Swipe left/right, mouse wheel paging, `Ctrl`+wheel zoom, two-finger pinch zoom up to 5×, and drag to
  pan while zoomed.
- Fullscreen toggle with state-aware icon.
- Mobile layout compacts the bottom bar, hides the chapter dropdown on narrow screens, and respects
  safe-area insets.

**Saving and performance**

- Reading progress is saved after a short debounce and flushed immediately on completion, tab hide,
  or view teardown using `keepalive`.
- Per-title mode and reader preferences persist across sessions.
- Nearby pages are preloaded, failed pages can be retried, and distant cached images are evicted to
  keep memory bounded.
- Every view cleans up listeners, observers, timers, and pending network work when navigating away.

### Responsive UI and accessibility

- Floating desktop navigation bar; fixed bottom navigation on phones.
- Preview becomes a full-screen overlay on narrow screens.
- Light/dark themes via CSS custom properties.
- Skip link, visible focus rings, semantic headings, ARIA labels/roles, live regions for toasts and
  loading state, pressed-state attributes on toggles, and reduced-motion support.
- All icons, fonts, textures, and UI assets are local; there are no external scripts, fonts, or
  trackers in the frontend.

## New in this version

Compared with the original single-library Okuma-Reader, this repository adds:

- Full application shell with library, updates, history, browse, search, and settings views.
- Account system with guest browsing, admin account management, password changes, and data export.
- Multi-source searching, source health/retry handling, title grouping across sources, and a live
  source-switching preview.
- Server-backed library categories, filters, sorts, chapter bookmarks, read/unread controls, and
  resume/continue flows.
- Reading history, library update tracking, and incognito mode.
- Reader upgrades: continuous-scroll progress tracking, wide-spread auto-splitting, per-title reading
  modes, zoom/pan/pinch, swipe and page-relative tap zones, quiet UI, keyboard shortcuts, retryable
  page loading, and progress-aware side pages.
- Responsive mobile navigation and touch-friendly reader controls.

## Repository layout

| Path | Description |
|---|---|
| `index.html` | App shell: navigation, main view, reader root, toast, script entry |
| `js/app.js` | Hash router, auth/session flow, guest mode, login/register UI, navigation shell |
| `js/lib.js` | DOM helper, icons, API client, toasts, shared state, settings persistence, helpers |
| `js/find.js` | Multi-source search, source chips, grouping, browse view, preview controller |
| `js/title.js` | Shared title preview/full page and chapter list/actions |
| `js/shelves.js` | Library, updates, history, and settings/admin views |
| `js/reader.js` | Reader modes, layout, effects, input, zoom, progress, and chapter navigation |
| `css/app.css` | App theme, layout, components, responsive rules, auth/settings styles |
| `css/reader.css` | Reader stage, bars, effects, strip mode, and mobile reader rules |
| `img/` | Covers placeholder, side pages, paper/lighting/specular textures, and reader icons |
| `fonts/` | Bundled Quicksand variable font subsets |
| `docs/screenshots/` | Screenshots used in this README |

## Backend expectations

This repository contains only the frontend (`public/` assets of the Okuma deployment). To run it,
serve these files from an HTTP(S) origin that also provides the companion Okuma API under the same
path prefix:

- API calls are relative: `api/me`, `api/login`, `api/library`, `api/list`, `api/manga/:id`,
  `api/chapter/:id`, `api/img/cover/:id`, `api/img/page/:chapter/:page`, etc.
- State-changing requests use the `x-okuma: 1` header and expect the session cookie to match the
  configured public origin.
- Covers and pages are proxied by the server from the source engine; the frontend never talks to
  manga sites directly.
- The app is normally mounted at a subpath such as `/okuma/` (set the server's base path to match);
  keep the reverse-proxy path aligned and do not strip the prefix.

The companion server handles the database, authentication, Suwayomi integration, caching, and source
extensions. Without that backend the page can load, but sign-in, search, browsing, and images will
fail with network errors.

## Credits and license

- Reader look, paper effects, textures, and original reader concept: [DrMint/Okuma-Reader](https://github.com/DrMint/Okuma-Reader) (MIT).
  The upstream license is preserved in [`LICENSE-okuma-reader.txt`](LICENSE-okuma-reader.txt).
- Source runtime: [Suwayomi-Server](https://github.com/Suwayomi/Suwayomi-Server) with extensions from
  [keiyoushi](https://github.com/keiyoushi/extensions).
- UI font: Quicksand (bundled in `fonts/`).
- Manga covers and page images shown in screenshots and served at runtime are the property of their
  respective authors and publishers.
