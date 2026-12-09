# Packaging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app installs and runs for real: an Android PWA at `https://swipe-notes.pages.dev` that works offline and takes shared text, and a Windows Tauri app that hides on close, can start at login, and comes back exactly where it was.

**Architecture:** One static build, three ways to run it. Cloudflare Pages serves it to the phone, with a service worker that caches the whole app for offline use and a manifest share target that turns shared text into a note. The Windows app is a Tauri v2 shell around the same build, bundled with its own copy of the files (no network needed to open it), built on a GitHub Actions Windows runner. The shell stays resident: closing hides the window, a second launch shows it, and a tray icon quits.

**Tech Stack:** SvelteKit 3.5 (adapter-static), service worker via SvelteKit's `src/service-worker.ts`, Tauri 2.x with plugins `single-instance`, `autostart`, `window-state`, `updater`, `process`, GitHub Actions (`windows-latest`, `tauri-apps/tauri-action@v0`), Wrangler Pages.

**Spec:** `docs/superpowers/specs/2026-12-05-notes-app-design.md` (Architecture; "Calls made after review": PWA host, Windows builds). Roadmap: `docs/superpowers/plans/2026-12-07-core-app.md`.

## Calls

Made while planning, for Vivian to check:

- **Hosting:** `https://swipe-notes.pages.dev` (Vivian's pick). A custom domain can be added later without code changes.
- **Repository:** a public GitHub repo `jvbelenky/notes-app` (Vivian's pick, 2026-12-08), used for the Windows build and its updates.
- **The Windows app bundles its files.** It opens with no network and never waits on Pages.
- **It updates itself.** The Tauri updater reads `https://github.com/jvbelenky/notes-app/releases/latest/download/latest.json`. Updates are signed, and the app accepts only ones signed by the key in its config. The check runs 1 minute after launch and every 6 hours. A found update downloads in the background and installs only while the window is hidden, so it never interrupts typing. Afterwards the app is running again, still hidden. The private key stays on Vivian's machine and in a GitHub secret.
- **Releases:** pushing a tag `v*` builds the installer and publishes a GitHub Release with it and `latest.json`, which is what the installed app updates to. Pushes to `main` build the installer as a workflow artifact, so a broken Windows build shows up right away.
- **Quitting:** closing the window only hides it, so a tray icon is the way out. Left-click shows the window; its menu has `Quit`.
- **Start at login** is a Settings row, shown only in the Windows app, off by default. It starts the app hidden.
- **Resume where left off:** a hidden window keeps everything. After a real restart, the stored UI state (Plan 1) brings back the open note and screen, and `window-state` brings back the window's size and position.
- **Service worker updates are never forced.** A new version installs in the background and takes over only once no page of the old one is open. An open page never loses files it may still load.
- **The sync URL is baked in only by the deploy build** (`vite build --mode deploy`, reading `app/.env.deploy`). `npm run build` and `test:prod` stay sync-free, as Plan 2's smoke test requires.
- **Shared text** becomes a new plain note, opened. Its content is the shared title, text and URL, each on its own line, with blanks and exact repeats dropped. Android often repeats the URL inside the text.
- **App name and icon:** "Notes", using the existing page icon (`app/src/lib/assets/favicon.svg`). The Tauri identifier is `com.jvbelenky.notes`. It names the folder WebView2 keeps the notes in, so it must never change.
- **Share out** already exists (⋯ → Share, Plan 1); Task 7 checks it on the phone.
- **tldraw (Plan 5):** the hobby key will need to list `swipe-notes.pages.dev` and `tauri.localhost`.
- **Content Security Policy:** left at Tauri's default (`null`). The webview loads only the app's own files.

## Global Constraints

- No counts anywhere: not on Stream, projects, tags or the Archive.
- No explanatory text anywhere: no hint lines, legends, sub-captions or "tap to…" instructions.
- Settings rule: a setting is either freely editable or it doesn't exist.
- No spinner before a note can be edited; the UI reads and writes only local state.
- Windows builds use a GitHub Actions Windows runner, not cross-compiling from WSL2.
- Tauri identifier `com.jvbelenky.notes`; Pages project `swipe-notes`; sync URL `https://notes-sync.notes-sync-server.workers.dev`.
- Commits: laconic lowercase messages, no `Co-Authored-By` or other trailers.
- Nothing remote (GitHub repo, push, Pages deploy, Cloudflare) is done by a subagent. Task 7 is run by the controller, with Vivian.
- The updater's private signing key and its password never enter the repo, a log, or a report. They live in `~/.tauri/notes.key` (and `.password`), and only in GitHub secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

## Review Focus

1. **A deploy while the phone app is open:** the open page keeps working, including files it loads later. The old cache is deleted only when the new worker activates, which happens once no old page is open. Pinned in Task 2 (cache rules as pure functions, unit-tested).
2. **Reloading or reopening after a share** doesn't make a second note. Pinned in Task 3 (e2e reload).
3. **A share with only a title and URL** (Chrome's usual), or the URL repeated inside the text, gives one clean note. Pinned in Task 3 (unit cases).
4. **Opening the phone app with no network** after one online visit shows the notes, ready to type. Pinned in Task 2 (e2e-prod offline reload).
5. **Clicking the pinned taskbar icon while the app is hidden** shows the running window rather than starting a second copy, and **Quit while typing** keeps the last words. Pinned in Task 6 (single-instance, Quit hides first) and checked by hand in Task 7.
6. **An update found while Vivian is typing** waits until the window is hidden, and leaves the app running hidden after it installs. Pinned in Task 6 (install only when `main` is not visible) and checked by hand in Task 7 (release `v0.1.1`).

---

### Task 1: Install metadata and icons

**Files:**
- Create: `app/scripts/icons.mjs`, `app/static/manifest.webmanifest`, `app/static/icon-192.png`, `app/static/icon-512.png`, `app/static/icon-maskable-512.png`, `app/static/apple-touch-icon.png`, `app/static/icon-1024.png`
- Modify: `app/src/app.html`, `app/e2e-prod/smoke.spec.ts`

**Interfaces:**
- Produces: `/manifest.webmanifest` (Task 3 adds `share_target` to it); `app/static/icon-1024.png` (Task 6 feeds it to `tauri icon`).

- [ ] **Step 1: Write the failing test** in `app/e2e-prod/smoke.spec.ts`:

```ts
test('the build is installable: manifest and icons are served', async ({ page, request }) => {
	await page.goto('/');
	const href = await page.locator('link[rel="manifest"]').getAttribute('href');
	const m = await (await request.get(href!)).json();
	expect(m).toMatchObject({ name: 'Notes', short_name: 'Notes', display: 'standalone', start_url: './', scope: './' });
	for (const i of m.icons) expect((await request.get(new URL(i.src, page.url()).href)).ok()).toBe(true);
	expect(m.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true);
});
```

- [ ] **Step 2: Run `npm run test:prod`.** Expected: FAIL (no manifest link).
- [ ] **Step 3: Write `app/scripts/icons.mjs`.** It rasterises `src/lib/assets/favicon.svg` with Playwright's Chromium, which is already a dev dependency, so no new package is needed. Outputs: 192, 512, 1024 and the 180 `apple-touch-icon` on white; and `icon-maskable-512` with the glyph inside the central 80% safe zone on white. Run it once and commit the PNGs. The manifest: `name`/`short_name` `Notes`, `display` `standalone`, `start_url`/`scope` `./`, `background_color`/`theme_color` `#ffffff`. In `app.html`, add `<link rel="manifest">`, `<link rel="apple-touch-icon">`, and `<meta name="theme-color" content="#ffffff">`.
- [ ] **Step 4: Run `npm run test:prod`.** Expected: PASS.
- [ ] **Step 5: Commit** with message `pwa: manifest and icons`.

### Task 2: Offline service worker

**Files:**
- Create: `app/src/service-worker.ts`, `app/src/lib/pwa/cache.ts`, `app/src/lib/pwa/cache.test.ts`, `app/src/lib/pwa/register.ts`
- Modify: `app/vite.config.ts` (SvelteKit's `serviceWorker: { register: false }`, in the `sveltekit({...})` options where this project keeps its kit config), `app/src/lib/ui/App.svelte` (call `registerWorker()` on mount), `app/e2e-prod/smoke.spec.ts`

**Interfaces:**
- Produces: `cacheName(version: string): string` (`notes-${version}`); `staleCaches(names: string[], current: string): string[]` (every `notes-*` name except `current`; other names are left alone); `isAppRequest(url: URL, origin: string, method: string): boolean` (same origin and `GET` only, so sync requests to the worker never touch the cache); `registerWorker(): void`. It registers `/service-worker.js` only when `!import.meta.env.DEV`, `'serviceWorker' in navigator`, and the app isn't in Tauri (`!('__TAURI_INTERNALS__' in window)`).

- [ ] **Step 1: Write failing unit tests** in `cache.test.ts`:
  - `cacheName('abc')` is `'notes-abc'`.
  - `staleCaches(['notes-a', 'notes-b', 'other'], 'notes-b')` is `['notes-a']`.
  - `isAppRequest(new URL('https://notes-sync.notes-sync-server.workers.dev/v1/pull'), 'https://swipe-notes.pages.dev', 'GET')` is `false`.
  - A same-origin `POST` is `false`; a same-origin `GET` is `true`.
- [ ] **Step 2: Write the failing e2e test** in `smoke.spec.ts`: `'after one online visit the app opens offline with its notes'`. Load the page, type a note, wait for `navigator.serviceWorker.ready` and for the worker to control the page (reload once if `navigator.serviceWorker.controller` is null). Then `context.setOffline(true)` and reload. Expect the note in the list and the editor accepting typing.
- [ ] **Step 3: Run `npx vitest run src/lib/pwa` and `npm run test:prod`.** Expected: both FAIL.
- [ ] **Step 4: Implement.** The worker uses `$service-worker`'s `build`, `files` and `version`.
  - **install:** fill `cacheName(version)` with `build` + `files` + `/` and `/index.html`. No `skipWaiting`.
  - **activate:** delete `staleCaches(...)`, then `clients.claim()`.
  - **fetch:** for `isAppRequest` requests, navigations get the cached `/index.html`. Everything else is cache-first, falling back to the network. Other requests are never answered by the worker.
- [ ] **Step 5: Run both again**, plus `npm test` (dev e2e must be unaffected: no worker in dev). Expected: PASS.
- [ ] **Step 6: Commit** with message `pwa: offline service worker`.

### Task 3: Share into the app

**Files:**
- Create: `app/src/lib/pwa/share.ts`, `app/src/lib/pwa/share.test.ts`, `app/e2e/share.spec.ts`
- Modify: `app/static/manifest.webmanifest`, `app/src/lib/ui/App.svelte` (after boot)

**Interfaces:**
- Consumes: `app.createNote()` and `app.editContent(id, { content })` from `AppState`.
- Produces:
  - `sharedText(params: URLSearchParams): string | null`. It joins `title`, `text` and `url` with `\n` after trimming, dropping blanks, and dropping any part already contained in an earlier kept part. It returns `null` when nothing is left.
  - `takeShare(app: AppState, loc: Location, history: History): void`. If `sharedText` gives text, it creates the note, sets its content, opens it (on the phone, `screen: 'note'`), then calls `history.replaceState` with the URL minus `title`, `text` and `url`.

- [ ] **Step 1: Write failing unit tests:**
  - `sharedText(new URLSearchParams('text=hello'))` is `'hello'`.
  - `title=Page&url=https://a.b` gives `'Page\nhttps://a.b'`.
  - `text=see https://a.b&url=https://a.b` gives `'see https://a.b'`.
  - `title=&text=%20` gives `null`.
  - No params gives `null`.
- [ ] **Step 2: Write the failing e2e test** `'shared text becomes one open note, once'`. `goto('/?text=from%20phone')`, then expect the editor to hold `from phone` and `page.url()` to have no `text=`. Reload, then expect exactly one row whose text starts with `from phone`.
- [ ] **Step 3: Run `npx vitest run src/lib/pwa/share` and `npx playwright test e2e/share.spec.ts`.** Expected: FAIL.
- [ ] **Step 4: Implement.** Add to the manifest:

```json
"share_target": { "action": "./", "method": "GET", "params": { "title": "title", "text": "text", "url": "url" } }
```

  Call `takeShare` once, after `bootApp` resolves.
- [ ] **Step 5: Run both again.** Expected: PASS.
- [ ] **Step 6: Commit** with message `pwa: share target`.

### Task 4: Deploy build for Pages

**Files:**
- Create: `app/.env.deploy` (`PUBLIC_SYNC_URL=https://notes-sync.notes-sync-server.workers.dev`), `app/static/_headers`
- Modify: `app/package.json`, `app/README.md`

**Interfaces:**
- Produces: `npm run build:deploy` (`vite build --mode deploy`, giving a `build/` with sync); `npm run deploy` (`npm run build:deploy && npx wrangler pages deploy build --project-name swipe-notes --branch main`). Task 6 uses `build:deploy` as Tauri's `beforeBuildCommand`.

- [ ] **Step 1: Write `_headers`:**

```
/service-worker.js
  Cache-Control: no-cache
/manifest.webmanifest
  Cache-Control: no-cache
/_app/immutable/*
  Cache-Control: public, max-age=31536000, immutable
```

- [ ] **Step 2: Add the scripts.** Check that `npm run build:deploy && grep -rl notes-sync-server build/_app` finds the URL, and that `npm run build && grep -rL notes-sync-server build/_app` leaves the plain build without it. Run `npm run test:prod`; expected PASS (its smoke test asserts no off-origin requests).
- [ ] **Step 3: Update the README.** Replace step 6 of "Sync server" with `npm run deploy` (needs `CLOUDFLARE_API_TOKEN`) and the address `https://swipe-notes.pages.dev`.
- [ ] **Step 4: Commit** with message `deploy: pages build with sync`.

### Task 5: Start at login, in Settings

**Files:**
- Create: `app/src/lib/desktop.ts`, `app/e2e/desktop.spec.ts`
- Modify: `app/src/lib/ui/SettingsPop.svelte`, `app/package.json` (`@tauri-apps/api`, `@tauri-apps/plugin-autostart`, both 2.x)

**Interfaces:**
- Produces:
  - `isDesktop(): boolean` (`'__TAURI_INTERNALS__' in window`).
  - `startAtLogin: { get(): Promise<boolean>; set(on: boolean): Promise<void> }`. It wraps `isEnabled`/`enable`/`disable` from `@tauri-apps/plugin-autostart`, loaded by dynamic `import()`, so the PWA bundle never carries it.
  - `SettingsPop` shows the row only when `isDesktop()`.

- [ ] **Step 1: Write failing e2e tests** in `desktop.spec.ts`. The Tauri bridge is faked with `page.addInitScript`: it defines `window.__TAURI_INTERNALS__` with an `invoke(cmd, args)` that records calls and answers `plugin:autostart|is_enabled` with a stored boolean (initially `false`), plus the `transformCallback` stub `@tauri-apps/api` expects.
  - `'desktop: Start at login reads and sets autostart'`: open Settings. A checkbox labelled `Start at login` is unchecked. Click it: the recorded calls include `plugin:autostart|enable`, and it stays checked. Reopen Settings: it's checked.
  - `'browser: no Start at login row'`: without the init script, Settings has no `Start at login`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the row** in the same style as the "note-type icon" row. No hint text. If `set` rejects, the box goes back to what `get()` reports.
- [ ] **Step 4: Run `npm test`, `npx svelte-check`, and `npx prettier --check .`** Expected: PASS and clean. Check that the PWA build has no `plugin-autostart` code in its entry chunk: `grep -l autostart build/_app/immutable/entry/*` finds nothing.
- [ ] **Step 5: Commit** with message `settings: start at login on desktop`.

### Task 6: Windows shell and its build

Rust can't be compiled in this WSL environment, which has no toolchain and no WebView. The workflow in this task is the Rust code's test, and Task 7 runs it. The implementer writes the files, checks the JSON and YAML, and runs the frontend checks.

**Files:**
- Create: `app/src-tauri/` (`Cargo.toml`, `build.rs`, `tauri.conf.json`, `capabilities/default.json`, `src/main.rs`, `src/lib.rs`, `icons/` via `npx tauri icon static/icon-1024.png`), `.github/workflows/windows.yml`
- Modify: `app/package.json` (`@tauri-apps/cli` 2.x dev dependency, script `"tauri": "tauri"`), `app/.prettierignore` and `app/tsconfig.json`/svelte-check excludes for `src-tauri`, `.gitignore` (`app/src-tauri/target`, `app/src-tauri/gen/schemas` stays committed)

**Interfaces:**
- Consumes: `npm run build:deploy` (Task 4), `startAtLogin` (Task 5) through the `autostart` plugin, and the updater public key, which the controller generates before dispatch (`npx tauri signer generate`) and passes in the dispatch.
- Produces: an NSIS installer `Notes_<version>_x64-setup.exe`.

- [ ] **Step 1: Write `tauri.conf.json`:**
  - `productName` `Notes`, `version` from `app/package.json`, `identifier` `com.jvbelenky.notes`.
  - `build.frontendDist` `../build`, `build.beforeBuildCommand` `npm run build:deploy`, `build.devUrl` `http://localhost:5173`.
  - One window: label `main`, title `Notes`, `width` 1100, `height` 720, `minWidth` 360, `minHeight` 400, **`visible: false`**.
  - `bundle.targets` `["nsis"]`, `bundle.icon` the generated set, `app.security.csp` `null`.
  - Capabilities: `core:default`, `autostart:allow-enable`, `autostart:allow-disable`, `autostart:allow-is-enabled`, `window-state:default`.
  - `bundle.createUpdaterArtifacts: true`; `bundle.windows.nsis.installMode` `currentUser`, so updates need no admin prompt.
  - `plugins.updater`: `pubkey` (from the dispatch), `endpoints` `["https://github.com/jvbelenky/notes-app/releases/latest/download/latest.json"]`, `windows.installMode` `quiet`.
- [ ] **Step 2: Write `lib.rs`** with exactly this behaviour:
  - **`single-instance`** (registered first): a second launch shows, unminimises and focuses `main`.
  - **`autostart`**: `MacosLauncher::LaunchAgent`, args `["--hidden"]`.
  - **`window-state`**: restores and saves every flag except `VISIBLE`.
  - **In `setup`:** build a tray icon (the app icon, tooltip `Notes`). Left click shows and focuses `main`. Its menu has one item, `Quit`: it hides `main` (the page flushes unsaved typing on `visibilitychange`), waits 1 s, then `app.exit(0)`. Then show and focus `main` unless `std::env::args()` contains `--hidden`.
  - **`on_window_event`:** `CloseRequested` on `main` gives `api.prevent_close()` and `window.hide()`.
  - **`updater`** (with `process`): an async loop started in `setup`. Wait 60 s, then every 6 h: `check()`. When an update is found, download it, then wait until `main` is not visible (checking each minute), then install. A failed check or download is logged and waits for the next round; it never shows anything. After installing, the app must be running again and hidden. Find how Tauri 2's NSIS update path relaunches the app (installer arguments, or relaunching with `--hidden`), implement that, and say in the report how it is done and what it rests on.
  - **`main.rs`:** `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]` and calls `run()`.
- [ ] **Step 3: Write `.github/workflows/windows.yml`:**
  - Triggers: `push` to `main`, tags `v*`, and `workflow_dispatch`. Runner: `windows-latest`.
  - Steps: checkout, `actions/setup-node@v4` (Node 22, npm cache on `app/package-lock.json`), `dtolnay/rust-toolchain@stable`, `swatinem/rust-cache@v2` (workspace `app/src-tauri`), `npm ci` in `app`, then `tauri-apps/tauri-action@v0` with `projectPath: app`.
  - Env for the build step: `TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD }}`.
  - On tags: `tagName: ${{ github.ref_name }}`, `releaseName: Notes ${{ github.ref_name }}`, `releaseDraft: false`, `includeUpdaterJson: true`.
  - Otherwise: upload `app/src-tauri/target/release/bundle/nsis/*.exe` with `actions/upload-artifact@v4`, named `notes-windows`.
  - `permissions: contents: write`.
- [ ] **Step 4: Check what can be checked here:**
  - `node -e "JSON.parse(require('fs').readFileSync('app/src-tauri/tauri.conf.json'))"`
  - `npx tauri info` in `app`; it should read the config without a schema error. Missing Rust is expected.
  - `npm test`, `npx svelte-check` and `npx prettier --check .` are clean.
  - Record in the report that the Rust build is proven only by Task 7's run.
- [ ] **Step 5: Commit** with message `desktop: tauri shell and windows build`.

### Task 7: Ship it (controller, with Vivian)

Not for a subagent: every step touches GitHub or Cloudflare.

- [ ] **Step 1: Repository.** Confirm with Vivian what going public exposes: the commit author email, and the docs naming them and their projects. Then `gh repo create jvbelenky/notes-app --public --source . --remote origin`. Set the two signing secrets from `~/.tauri/` with `gh secret set ... < file`, so they're never echoed. Then `git push -u origin main`.
- [ ] **Step 2: First Windows build.** `gh run watch` on the run the push started, in the background. On failure, read `gh run view --log-failed`, fix it locally (the Rust or the workflow), and push again. Expected: green, with a `notes-windows` artifact.
- [ ] **Step 3: Pages.** With the token loaded, run `npx wrangler pages project create swipe-notes --production-branch main`, then `npm run deploy`. The token's Pages permission covers both. Check that `https://swipe-notes.pages.dev` answers 200, and `/manifest.webmanifest` and `/service-worker.js` are served.
- [ ] **Step 4: Phone (Vivian).** Open the address in Chrome, then Install. Connect with the passphrase. Check that the laptop's note appears. Share text from another app and check it lands in Notes as an open note. Share a note out with ⋯ → Share. Turn on airplane mode, reopen, and check the notes are there.
- [ ] **Step 5: Windows (Vivian).** Download the artifact, install, and pin to the taskbar. Connect with the passphrase. Then check:
  - Close and click the pin: the window is back, on the same note.
  - Close and launch again from the Start menu: there's still one window.
  - Type, then tray → Quit right away, then reopen: the typing is there.
  - Turn on `Start at login` and sign out and in: the app is running hidden, and one click shows it.
- [ ] **Step 6: Set `version` to `0.1.0`** in `app/package.json` and commit with message `v0.1.0`. Tag `v0.1.0` and push the tag. Check that a Release appears with the installer and `latest.json`, and that `latest.json` names `0.1.0`. Vivian installs from this Release.
- [ ] **Step 7: The update path.** Bump to `0.1.1`, tag and push. With the installed `0.1.0` app hidden, within 6 h plus a minute (or at its next launch plus a minute), it becomes `0.1.1` and is running hidden. Check the version in Windows' Installed apps. Then update `docs/superpowers/plans/2026-12-07-core-app.md`'s roadmap line 3 with "done", and commit.
