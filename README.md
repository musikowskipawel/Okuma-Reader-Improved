# Okuma Reader Improved

A self-hosted manga and comic reader built on the look and paper-effect foundation of
[DrMint/Okuma-Reader](https://github.com/DrMint/Okuma-Reader). It is a complete full-stack
application: a dependency-free browser client, a Node.js backend with SQLite accounts and reading
state, and a Docker Compose stack that runs the [Suwayomi-Server](https://github.com/Suwayomi/Suwayomi-Server)
source engine behind a filtering egress proxy.

- **Read** across manga sources in single-page, double-page, right-to-left, left-to-right, or
  continuous-scroll mode with realistic paper and lighting effects.
- **Find** titles across all enabled sources in parallel, group duplicates, and preview chapters
  beside the results.
- **Organize** a library with categories, filters, sorts, chapter bookmarks, read marks, reading
  history, and update tracking.
- **Deploy** with Docker Compose; the backend serves the frontend, API, auth, SQLite storage, and
  network-isolated source engine.

![Okuma Browse view](docs/screenshots/browse.webp)

## Quick start (Docker Compose)

```sh
git clone https://github.com/musikowskipawel/Okuma-Reader-Improved.git
cd Okuma-Reader-Improved
cp .env.example .env
# Edit .env: set PUBLIC_ORIGIN=https://your-domain.example and EGRESS_DENY=your-domain.example
sudo chown -R 1000:1000 data   # Linux/macOS only; not needed on Docker Desktop
docker compose up -d
curl -s http://127.0.0.1:4320/okuma/api/health
# -> {"ok":true,"sources":12}  (wait a minute on the first cold start)
```

Then put HTTPS in front using `examples/Caddyfile.snippet` or `examples/nginx-okuma.conf`
(proxy `/okuma/*` to `127.0.0.1:4320` without stripping the prefix). Full details and admin
account setup are in [Deployment](#deployment).

## Screenshots

| Search across sources + preview | Reader: double-page spread with paper effects |
|---|---|
| ![Search results with preview panel](docs/screenshots/search-preview.webp) | ![Double-page reader with book effects](docs/screenshots/reader-spread.webp) |

| Reader settings | Mobile layout |
|---|---|
| ![Reader settings panel](docs/screenshots/reader-settings.webp) | ![Okuma mobile browse view](docs/screenshots/mobile-browse.webp) |

> Screenshots are from the live public deployment in guest mode. Manga covers and pages belong to
> their respective creators and rights holders.

## Architecture

```mermaid
flowchart LR
    Browser["Browser SPA<br/>public/"] -->|"HTTPS /okuma"| Proxy["Reverse proxy<br/>Caddy / nginx"]
    Proxy -->|"127.0.0.1:4320"| Web["Node backend<br/>server/"]
    Web --> DB[("SQLite<br/>data/app/okuma.db")]
    Web -->|"GraphQL"| Suwayomi["Suwayomi Server<br/>extensions + sources"]
    Suwayomi -->|"internal network<br/>HTTP proxy :3128"| Egress["Filtering egress proxy<br/>server/egress.mjs"]
    Egress -->|"public IPv4 only<br/>80/443/8080/8443"| Sources["Manga websites"]
```

- `public/` is served by the Node backend from `server/index.mjs`. There is no build step.
- `server/` owns authentication, sessions, SQLite state, API routes, caching, and the egress proxy.
- `suwayomi` runs the Mihon/keiyoushi extensions that fetch catalogues, chapters, and page images.
- Suwayomi has no gateway and no direct internet route; it can only reach the filtering proxy in
  the `web` container. The proxy rejects private/reserved IPs, non-public addresses, and configured
  own domains.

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
- Transient page failures (for example source HTTP 429 rate limits) are retried automatically with
  backoff in both paged and continuous modes; prefetching is sequential and pauses after a failed
  prefetch so rate-limited sources are not hit with request bursts. Manual **Try again** remains for
  persistent failures.
- Nearby pages are preloaded, failed pages can be retried, and distant cached images are evicted to
  keep memory bounded.
- Every view cleans up listeners, observers, timers, and pending network work when navigating away.

### Responsive UI and accessibility

- Floating desktop navigation bar; fixed bottom navigation on phones.
- Preview becomes a full-screen overlay on narrow screens.
- Light/dark themes via CSS custom properties.
- Skip link, visible focus rings, semantic headings, ARIA labels/roles, live regions for toasts and
  loading state, pressed-state attributes on toggles, and reduced-motion support.
- All frontend icons, fonts, textures, and UI assets are local; there are no external scripts,
  fonts, or trackers.

### Backend

`server/` is a small Node.js backend using only Node built-ins (Node 24+, because it uses the built-in
`node:sqlite` module):

- **`server/index.mjs`** — HTTP server on port 4320, static file loader with ETag/cache headers and a
  strict CSP, JSON API routes, origin + `x-okuma` write protection, session handling, guest/admin
  access rules, rate limits, and startup/bootstrap tasks.
- **`server/auth.mjs`** — scrypt password hashing, constant-time password verification, hashed
  session tokens with 60-day expiry, per-IP/account login throttling, and password change/session
  revocation.
- **`server/db.mjs`** — SQLite schema (users, sessions, manga/chapter cache, categories, library,
  progress, history) with WAL mode, foreign keys, and prepared statements.
- **`server/service.mjs`** — manga/chapter caching with stale-while-revalidate behavior and cached
  fallback when a source is down, library/category/history/update/progress/bookmark operations,
  resume-position logic, background 6-hour library refresh, and explicit-content filtering.
- **`server/suwayomi.mjs`** — GraphQL client for Suwayomi, extension install/update/uninstall
  bootstrap for the configured source list, caching and request coalescing, and friendly error
  messages.
- **`server/egress.mjs`** — HTTP/HTTPS forward proxy used only by Suwayomi. It allows public IPv4
  destinations on ports 80/443/8080/8443, blocks private/reserved ranges and configured own domains,
  and rejects direct connections from anything except the engine subnet.
- **`server/user.mjs`** — CLI account helper for creating users/admins or resetting a password from
  standard input.

## Deployment

### Docker Compose (recommended)

Requirements: Docker Engine with Compose v2, a domain with HTTPS via a reverse proxy, and outbound
internet from the Docker host.

1. Copy `.env.example` to `.env` and edit:

   ```dotenv
   PUBLIC_ORIGIN=https://manga.example.com
   EGRESS_DENY=manga.example.com,www.manga.example.com
   ```

   `PUBLIC_ORIGIN` is the exact browser origin (scheme + host, no path). Keep `BASE_PATH=/okuma` or
   use another subpath; the reverse proxy must use the same prefix.

2. On Linux/macOS, make the data directories writable by the container UID/GID (default
   `1000:1000`):

   ```sh
   sudo chown -R 1000:1000 data
   ```

   `web` runs as `${OKUMA_UID:-1000}:${OKUMA_GID:-1000}`; `suwayomi` runs as `1000:1000`. If you change
   `OKUMA_UID`/`OKUMA_GID`, chown `data/app` accordingly and keep `data/suwayomi` at `1000:1000`.

3. Start the stack:

   ```sh
   docker compose up -d
   ```

4. Wait for Suwayomi to install/load the source extensions, then check:

   ```sh
   curl -s http://127.0.0.1:4320/okuma/api/health
   ```

   Expected: `{"ok":true,"sources":12}`. A cold start may take a minute; the server keeps retrying
   the bootstrap automatically.

5. Put HTTPS in front with `examples/Caddyfile.snippet` or `examples/nginx-okuma.conf`. Proxy to
   `127.0.0.1:4320` **without stripping** `/okuma`; keep port 4320 bound to loopback only. The
   session cookie is `__Secure-okuma`, so production login requires HTTPS.

6. Create an admin account (registration via the UI creates normal, non-admin users):

   ```sh
   docker exec -i okuma-web node server/user.mjs add admin --admin
   ```

   Type the password on standard input and press Enter. Then sign in at
   `https://manga.example.com/okuma/`.

### Running without Docker

Node 24+ is required. Start Suwayomi Server separately, then run the backend from the repository root
with environment variables:

```sh
export BASE_PATH=/okuma
export PUBLIC_ORIGIN=https://manga.example.com
export DATA_DIR=./data/app
export SUWAYOMI_URL=http://127.0.0.1:4567
export EGRESS=off   # unless you configure ENGINE_SUBNET/proxy isolation yourself
node server/index.mjs
```

The server serves `public/` at `BASE_PATH`, exposes the API under `${BASE_PATH}/api/`, and creates
the SQLite database in `DATA_DIR` on first start. If you run Suwayomi with its own proxy settings,
leave `EGRESS` enabled and set `ENGINE_SUBNET` to the Suwayomi network so only engine connections
are accepted by the proxy.

## Configuration reference

| Variable | Purpose |
|---|---|
| `PUBLIC_ORIGIN` | Exact public browser origin; required for CORS/origin checks and cookies. |
| `BASE_PATH` | Subpath mount for the frontend and API (default `/okuma`; `/` is not supported). |
| `DATA_DIR` | Directory containing `okuma.db` (container: `/data`). |
| `SUWAYOMI_URL` | Suwayomi GraphQL endpoint (compose default: `http://suwayomi:4567`). |
| `EGRESS_DENY` | Comma-separated own hostnames the egress proxy must resolve and block. |
| `ENGINE_SUBNET` / `OKUMA_ENGINE_SUBNET` | Internal Docker subnet used to recognize engine proxy traffic. |
| `PORT` | Node listener port (default `4320`; compose keeps the internal port at 4320). |
| `OKUMA_BIND` / `OKUMA_PORT` | Host loopback address and port published by Compose. |
| `OKUMA_UID` / `OKUMA_GID` | UID/GID for the `web` container (default `1000:1000`). |
| `TZ` | Timezone for logs and Suwayomi. |
| `EXTRA_ORIGINS` | Optional comma-separated additional allowed origins for tunnel testing. |
| `EGRESS` | Set to `off` to disable the built-in filtering proxy (non-Docker development only). |

## Data and backups

- `data/app/okuma.db` stores accounts, sessions, library, progress, history, categories, and the
  shared manga/chapter cache.
- `data/suwayomi/` stores Suwayomi's database, extensions, settings, and caches.
- Both directories are gitignored; the repo starts with empty data directories.
- Back up with services stopped (copying an active SQLite WAL database without its sidecars can be
  inconsistent):

  ```sh
  docker compose stop
  tar -czf okuma-backup-$(date +%F).tgz data
  docker compose start
  ```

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
- A complete Node.js backend, SQLite schema, Suwayomi integration, filtering egress proxy, Docker
  Compose deployment, and reverse-proxy examples.

## Repository layout

| Path | Description |
|---|---|
| `public/index.html` | App shell: navigation, main view, reader root, toast, script entry |
| `public/js/app.js` | Hash router, auth/session flow, guest mode, login/register UI, navigation shell |
| `public/js/lib.js` | DOM helper, icons, API client, toasts, shared state, settings persistence |
| `public/js/find.js` | Multi-source search, source chips, grouping, browse view, preview controller |
| `public/js/title.js` | Shared title preview/full page and chapter list/actions |
| `public/js/shelves.js` | Library, updates, history, and settings/admin views |
| `public/js/reader.js` | Reader modes, layout, effects, input, zoom, progress, chapter navigation |
| `public/css/app.css` | App theme, layout, components, responsive rules, auth/settings styles |
| `public/css/reader.css` | Reader stage, bars, effects, strip mode, mobile reader rules |
| `server/index.mjs` | Node HTTP server, static delivery, API routes, sessions, rate limits |
| `server/auth.mjs` | Password hashing, session tokens, login throttling |
| `server/db.mjs` | SQLite schema and query helpers |
| `server/service.mjs` | Library, search cache, chapters, progress, updates, history |
| `server/suwayomi.mjs` | Suwayomi GraphQL client and extension bootstrap |
| `server/egress.mjs` | Filtering outbound proxy for the source engine |
| `server/user.mjs` | CLI user/password helper |
| `compose.yml` | `web` + `suwayomi` stack with isolated internal network |
| `.env.example` | Deployment configuration template |
| `examples/` | Caddy and nginx reverse-proxy snippets |
| `data/` | Local runtime data (gitignored; `.gitkeep` only in repo) |
| `docs/screenshots/` | Screenshots used in this README |

## Credits and license

- Reader look, paper effects, textures, and original reader concept: [DrMint/Okuma-Reader](https://github.com/DrMint/Okuma-Reader) (MIT).
  The upstream license is preserved in [`public/LICENSE-okuma-reader.txt`](public/LICENSE-okuma-reader.txt).
- Source runtime: [Suwayomi-Server](https://github.com/Suwayomi/Suwayomi-Server) with extensions from
  [keiyoushi](https://github.com/keiyoushi/extensions).
- UI font: Quicksand (bundled in `public/fonts/`).
- Manga covers and page images shown in screenshots and served at runtime are the property of their
  respective authors and publishers.
