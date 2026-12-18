# Whiteboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Notes can be whiteboards. A board is a tldraw canvas that loads only when a board note is opened. Boards convert to and from plain and rich notes. A rich note becomes a board when an image is dragged beside the text. Text cards can be split with the scissors. Boards show as boards in triage and History, copy and share as PNG, sync like any other note, and are searchable by their text.

**Architecture:** A board note stores JSON in `content`. It is either a **seed** (`{"board":1,"seed":[…]}`: text cards and images with positions, written by conversions and tests without tldraw) or a **doc** (`{"board":1,"doc":<tldraw document snapshot>}`, written by the editor). A pure module, `model/board.ts`, reads both forms without tldraw, so the list, search, triage card, History, conversions and image sync never load the editor. tldraw and React sit behind one dynamic import (`src/lib/board/editor.ts`), mounted into a Svelte component with `react-dom/client`'s `createRoot` and `createElement`, so no JSX and no React Vite plugin are needed. A seed becomes real shapes the first time the editor opens it. That first build, and any content arriving from elsewhere, runs inside `store.mergeRemoteChanges`, and only `source: 'user'` changes are written back.

**Tech Stack:** `tldraw` 5.7.0 (released 2026-12-02, the npm `latest` on 2026-12-18) and `@tldraw/assets` 5.7.0, both self-hosted through `@tldraw/assets/imports.vite`; `react` 19.3.1 and `react-dom` 19.3.1 (tldraw's peer range is `^18.2.0 || ^19.2.1`); `@types/react` 19.3.4 and `@types/react-dom` 19.3.0 (dev). All are pinned exactly. tldraw's own TipTap ranges (`^3.12.1`) dedupe to the app's TipTap 3.35.2. The rest of the stack is unchanged: SvelteKit SPA (Svelte 5 runes), Vitest (node and browser projects), Playwright (desktop and phone projects), the Cloudflare Worker sync server (no server changes), Tauri 2 (no Rust changes).

**Spec:** `docs/superpowers/specs/2026-12-05-notes-app-design.md`: Goals (three note types), Anti-goals ("tldraw must never load for a non-whiteboard note"), Constraints (tldraw licensing), Sync model, Version history, "Note types & auto-promotion" (lines 89–106), Triage "Stepping into a note" (line 164), UI (type switch line 204, row type icon line 211), "Calls made after review" (Copy all/Share line 311, PWA host and key line 313, build order line 314), "Left to the builder" (lines 320, 326). It is amended by `docs/superpowers/specs/2026-12-17-usability-pass-design.md`: on a board the big title and meta line sit above the canvas, Keep and kept notes apply, and the phone gets ‹ Notes, the edge swipe and the ✓. Roadmap: `docs/superpowers/plans/2026-12-07-core-app.md`, item 5. Packaging plan: `docs/superpowers/plans/2026-12-08-packaging.md`, which says the hobby key must list `swipe-notes.pages.dev` and `tauri.localhost`.

**Builds on:** the usability pass (`docs/superpowers/plans/2026-12-17-usability-pass.md`, branch `usability`), merged and released first. Branch `whiteboard` from `main` after that merge.

## Calls

Made while planning (Claude's calls), for Vivian to check:

- **License key wiring.** The key is read at build time from `import.meta.env.PUBLIC_TLDRAW_LICENSE_KEY`. Vite already exposes `PUBLIC_` variables. The key is passed to `<Tldraw licenseKey>` explicitly, not left to tldraw's own env lookup. It is set only in `app/.env.deploy` (committed, like `PUBLIC_SYNC_URL`; tldraw keys are public by design and checked offline), and only in Task 11, once the key exists.
- **Without a key.** tldraw treats a page as development when it is not HTTPS, or the host is `localhost` or loopback, or `NODE_ENV` isn't `production`. Development needs no key. So `npm run dev`, the e2e suite (4176), `test:prod` (4174), `test:sync` (4175) and vitest all run boards with no key. The Tauri app is served from `http://tauri.localhost`, which tldraw also treats as development. On an HTTPS, non-local host with no key, tldraw would stop rendering after about 5 s. There the app doesn't mount tldraw at all: the board shows read-only as its thumbnail and text (never blank, never rewritten), and `console.error('tldraw license key missing')` is logged once. A pure `licenseState` function decides this.
- **Content format.** A board's content is a seed or a doc (see Architecture). Only the tldraw **document** part is stored (shapes, pages, bindings, assets). The session part (camera, selection) is not stored or synced. A board opens zoomed to fit its content, at most 100%.
- **What tldraw writes back.** Only `source: 'user'` document changes are saved, at most once per 500 ms of quiet, and at once when the board unmounts or the page hides. Opening a board, building a seed, fitting to view and loading remote content never write and never change `editedAt`. Version history uses the existing snapshotter unchanged: after a minute's pause or on leaving the note, at most one every 5 minutes.
- **Images on a board** use the same image store as rich notes. tldraw's asset store `upload` calls `addImage(file)` and returns `src: 'img:<uuid>'`. `resolve` returns `imageUrl(id)`. No `data:` URL is ever stored, so boards stay small and images sync through R2 as they already do.
- **Upgrading (→ board)** follows the spec. All the text goes into one text card at (0, 0), 480 wide. Each image becomes an image shape, in a column at x 520, stacked 24 apart in document order, 320 wide (aspect from the image's natural size when it is on the device, otherwise 320×240). Rich formatting tldraw's text can show is kept. Blocks it can't show become their Markdown-style text (`> `, `- [ ] `, code lines, `---`, footnotes as `[n]` with the notes after), so nothing is dropped.
- **Downgrading (board →)** reads the cards in reading order. Cards whose top edges are within 24 px of each other form a row, ordered left to right; rows go top to bottom. The text of text, note, geo and arrow shapes is kept; images are kept going to rich. Losses are named in this order: `images` (to plain), `formatting` (to plain), `drawings` (any shape that isn't a text card, sticky note or image: geo outlines, arrows, lines, freehand, frames), `positions` (two or more cards or images). Banner text: `Plain text drops images, formatting, drawings and positions` (or any subset, joined with ", " and " and "); `Rich text drops drawings and positions` for rich. The existing plain/rich strings are unchanged.
- **Free drag (rich → board).** Dragging an image within a rich note and dropping it **beside** a block (the pointer at least 96 px to the right of where that block's content ends, and still inside the note's column) promotes the note to a board. The image lands at the drop's height, and the rest is laid out as in an upgrade. Dropping between blocks, or anywhere else, is ordinary inline reordering. This works with a mouse. On the phone, where the column is the screen's width and native drag is unreliable, the ▦ switch is the way. Ctrl+Z right after (before any other board change) brings the rich note back exactly.
- **Card splitting.** The scissors show above a selected single text card or sticky note whose text has two or more parts. Parts are one per heading section (blocks before the first heading make their own card). With no headings, a part is each non-empty paragraph, list item or task item. The new cards keep the original's width and are laid out in a grid starting at its top-left corner: `ceil(√n)` columns, 24 apart, each row as tall as its tallest card. The split is one undo step, and the new cards are left selected.
- **Small read-only board** (triage card, History preview, read-only fallback) is an SVG drawn by `BoardThumb.svelte` from `model/board.ts`, with no tldraw. It shows text cards, sticky notes, geo boxes and images at their places, scaled to fit. Freehand, arrows and lines are left out of the thumbnail.
- **History previews** for a board version show that thumbnail with the board's text under it. Restore reloads the open board in place.
- **Copy all / Share on a board** give a PNG of the whole page: `editor.toImage(all shapes, { format: 'png', background: true, padding: 32, pixelRatio: 2 })`. Copy puts it on the clipboard as `image/png`. Share sends `board.png` where `navigator.canShare({ files })` allows, and otherwise the board's text. An empty board toasts `Empty board`. These need the board open, which is the only place the ⋯ menu is. A read-only fallback board copies and shares its text.
- **The ⋯ menu on a board** hides Clean up and Find and replace, which don't apply to a canvas. "Copy text from images" stays, as Copy only.
- **tldraw's UI is trimmed.** The main menu, page menu, help menu, debug menu and share/menu panels are hidden. The toolbar, style panel, zoom controls and undo/redo stay. The theme follows the app's (`colorScheme`). The **"made with tldraw" watermark** stays visible and uncovered: the hobby license requires it.
- **Keys inside a board.** Focus inside a board counts as a text field, so Ctrl+Z and Ctrl+Y go to tldraw, not the organising undo. tldraw's Ctrl+D (duplicate) shortcut is removed, so Ctrl+D keeps its app-wide meaning. Ctrl+N, Ctrl+E and Ctrl+\\ keep theirs. Ctrl+F on a board is left to the browser. In the triage editor, Esc first goes to tldraw while something is selected or being edited, and goes back to the stack only when nothing is.
- **Phone.** A 20 px strip along the canvas's left edge takes edge touches, so the edge swipe goes back without drawing anything. The board host has `touch-action: none` and `overscroll-behavior: none`, so pinches and pans never scroll or reload the page. The ✓ (and, on desktop, the floating +) sits above whatever tldraw draws at the bottom right (toolbar, watermark), lifted by a measured inset.
- **Dev hook:** `window.__board` is the open tldraw `Editor`, in dev only (like `__seed`), so e2e can create and read shapes.

## Global Constraints

- tldraw never loads for a non-board note. `tldraw`, `@tldraw/assets`, `react` and `react-dom` are imported only under `src/lib/board/`. Components reach them only with `await import('../board/editor')`, with `import type` for types. `tldraw/tldraw.css` is imported there too, so its CSS is split off with the chunk.
- Nothing leaves the app's origin for a board: fonts, icons and translations are self-hosted with `getAssetUrlsByImport()` from `@tldraw/assets/imports.vite`. The prod smoke test's "nothing elsewhere" rule holds.
- Versions pinned exactly (no caret): `tldraw` 5.7.0, `@tldraw/assets` 5.7.0, `react` 19.3.1, `react-dom` 19.3.1, `@types/react` 19.3.4, `@types/react-dom` 19.3.0. TipTap stays 3.35.2, and `npm ls @tiptap/core` must show that one version.
- License key: `PUBLIC_TLDRAW_LICENSE_KEY`, from `app/.env.deploy`, added only in Task 11. The hobby key must list `swipe-notes.pages.dev` and `tauri.localhost`. Never hide, cover or restyle the watermark.
- No spinner before a note can be edited. While tldraw loads, the board shows as its thumbnail.
- What counts as an edit: only the person's changes to a board's content, its title and converting its type set `editedAt`. Opening, building a seed, fitting the view and remote content never do.
- Automatic promotion only goes upward. Ctrl+Z undoes a promotion. Every conversion keeps a `conversion` version and shows an Undo toast.
- No counts and no explanatory text anywhere. No new settings (a setting is either freely editable or doesn't exist).
- Tags are read only through the tree helpers, and colours through `shownColor`.
- Older builds: v0.2.x shows a `whiteboard` note read-only (as raw text) and never overwrites it. Its type switch only exists for plain and rich.
- Ports: dev e2e 4176, test:prod 4174, sync e2e 4175. Never use or stop 4173 (Vivian's local copy).
- Commits: laconic lowercase messages, no `Co-Authored-By` or other trailers.
- Nothing remote (deploy, push, tag, Cloudflare) is done by a subagent. Task 11 is run by the controller, with Vivian, after the hobby key has arrived.

## Review Focus

1. **A remote edit, Restore or conversion Undo landing while a board is open:** the canvas shows the new content and doesn't write it back as a fresh edit. Pinned in Task 2 (`external change is shown, not echoed`).
2. **A board this build can't read** (malformed JSON, or a doc from a newer tldraw schema synced from an updated device): it shows read-only as its thumbnail and text, and is never rewritten. Pinned in Task 1 (`parseBoard` bad cases) and Task 2 (`unreadable board stays read-only`, `newer schema stays read-only`).
3. **Leaving a board inside the 500 ms save wait** (✓ on the phone, switching notes, hiding the app right after a drag): the move is kept. Pinned in Task 2 (`leaving flushes the last change`) and Task 9 (`done right after a drag keeps the move`).
4. **Keys inside a board:** Ctrl+Z undoes the last shape change, not an organising action; Ctrl+D never duplicates shapes (it keeps its app-wide meaning, with Undo); Delete removes shapes, not the note. Pinned in Task 2 (`keys inside a board`).
5. **An image pasted or dropped onto a board:** it is stored as `img:<uuid>`, with no `data:` URL in the content, so the board stays under the sync blob limit and the image reaches the other device. Pinned in Task 2 (`pasted image is stored, not inlined`) and Task 10.

---

### Task 1: Board document model

**Files:**
- Create: `app/src/lib/model/board.ts`, `app/src/lib/model/board.test.ts`, `app/src/lib/model/text.ts`
- Modify: `app/src/lib/model/rich.ts` (move `textOf` out), `app/src/lib/model/search.ts`, `app/src/lib/model/lifecycle.ts` (`isBlank`), `app/src/lib/sync/engine.ts` (image ids, line ~376), `app/src/lib/ui/NoteMenu.svelte` (`images`), and the `textOf` importers (`TriageCard.svelte`, `HistoryPanel.svelte`, `RichEditor.svelte`, `NoteEditor.svelte`, `NoteMenu.svelte`)
- Test: `app/src/lib/model/board.test.ts`, `app/src/lib/model/search.test.ts`, `app/src/lib/model/lifecycle.test.ts`, `app/src/lib/sync/engine.test.ts`

**Interfaces:**
- Produces, in `model/board.ts` (pure; imports only `model/rich.ts` and types):
  - `SeedItem = { kind: 'text'; doc: PMNode; x: number; y: number; w: number } | { kind: 'image'; src: string; x: number; y: number; w: number; h: number }`.
  - `BoardItem = { id: string; kind: 'text' | 'note' | 'image' | 'shape'; type: string; x: number; y: number; w: number; h: number; doc: PMNode | null; src: string | null }`. Positions are page coordinates: a shape's `x`/`y` plus those of every `shape:` parent (rotation ignored). Sizes come from `props.w`/`props.h` × `props.scale` (default 1). A sticky note is 200×200 × scale, and a text card's height is its line count × 26 × scale.
  - `Board = { form: 'seed' | 'doc' | 'bad'; items: BoardItem[] }`.
  - `parseBoard(content: string): Board`. `''` gives `{ form: 'seed', items: [] }`. `{"board":1,"seed":[…]}` gives seed items with ids `seed:<index>`. `{"board":1,"doc":{"store":{…},"schema":…}}` gives the doc's `typeName: 'shape'` records. Kind: `text` → text, `note` → note, `image` → image (its `src` from the `asset` record named by `props.assetId`), anything else → shape. `doc` is `props.richText` when present. Anything else, including bad JSON, gives `{ form: 'bad', items: [] }`.
  - `seedContent(items: SeedItem[]): string` → `JSON.stringify({ board: 1, seed: items })`.
  - `readingOrder<T extends { x: number; y: number }>(items: T[]): T[]`, with `ROW_PX = 24` (rule in Calls).
  - `boardText(content: string): string`: the reading-order `toPlain(doc)` of items that have a doc, joined by `\n`. A bad board gives `content` as is.
  - `boardImages(content: string): string[]`: image uuids (`img:` stripped) in reading order, deduped.
- Produces, in `model/text.ts`:
  - `textOf(n: Pick<Note, 'type' | 'content'>): string`, moved from `rich.ts` with its 300-entry memo, now covering `whiteboard` through `boardText`.
  - `noteImages(n: Pick<Note, 'type' | 'content'>): string[]`: `imagesOf(parseDoc())` for rich, `boardImages` for whiteboard, `[]` for plain.
- Consumes: `PMNode`, `toPlain`, `parseDoc`, `imagesOf` (`model/rich.ts`).

- [ ] **Step 1: Write the failing tests** in `board.test.ts`. Use a local helper `docBoard(records: object[])` that wraps records in `{"board":1,"doc":{"store":{…by id},"schema":{}}}`, and `rt(text)` for a one-paragraph `richText` doc.
  - `parseBoard`: `''` → seed with no items. `'{"x":1}'`, `'not json'`, `'{"board":2}'` and `'[]'` → `bad`. A seed with a text item and an image `img:a` → two items of kinds `text` and `image`. A doc with a text shape at (10, 20) inside a frame shape at (100, 100) gives the text at (110, 120). An image shape whose asset has `src: 'img:b'` gives `src: 'img:b'`.
  - `readingOrder`: items at (300,0), (0,10), (0,200) give (0,10), (300,0), (0,200), since the first two share a row. Items at (0,0) and (0,30) are two rows.
  - `boardText`: text cards `B` at (300,0) and `A` at (0,5), sticky note `C` at (0,300) and a geo box with `D` → `'A\nB\nC\nD'` in reading order. A draw shape adds nothing. `boardText('{"x":1}')` is `'{"x":1}'`.
  - `boardImages`: a seed with `img:a, img:b, img:a` → `['a','b']`.
  - `text.ts`: `textOf({type:'whiteboard', content: seed with text 'hello'})` is `'hello'`. `noteImages` for plain is `[]`.
- [ ] **Step 2: Run** `npx vitest run src/lib/model/board.test.ts` (from `app/`). Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `board.ts` and `text.ts`. Re-point every `textOf` import to `model/text`. Then wire them in:
  - `isBlank`: a whiteboard is blank when its title is blank and `parseBoard` gives a non-bad board with no items.
  - `engine.ts`'s image fetch uses `noteImages(n)`.
  - `NoteMenu`'s `images` uses `noteImages(note)`.
  Add tests: in `search.test.ts`, `search finds board text` (a whiteboard seed note with `wifi password` is found by `wifi`, and its `snippet` is `wifi password`). In `lifecycle.test.ts`, `empty board is blank, a board with a card is not`. In `engine.test.ts`, `pull fetches images a board references` (as the rich case, with a board seed holding `img:<uuid>`).
- [ ] **Step 4: Run** `npx vitest run src/lib/model src/lib/sync` and `npm run check`. Expected: PASS, 0 errors.
- [ ] **Step 5: Commit** `board: document model and text`.

### Task 2: License and the lazy tldraw editor

**Files:**
- Create: `app/src/lib/board/editor.ts` (the only module importing `tldraw`, `react`, `react-dom/client`, `@tldraw/assets/imports.vite` and `tldraw/tldraw.css`), `app/src/lib/board/license.ts`, `app/src/lib/board/license.test.ts`, `app/src/lib/ui/BoardEditor.svelte`, `app/src/lib/ui/BoardEditor.svelte.test.ts`, `app/e2e/board.spec.ts`
- Modify: `app/package.json` and `package-lock.json` (the six packages, exact), `app/src/app.d.ts` (`PUBLIC_TLDRAW_LICENSE_KEY?: string`), `app/src/lib/model/board.ts` (`TL_NODES`, `TL_MARKS`, `forBoardText`), `app/src/lib/ui/editorHandle.ts`, `app/src/lib/ui/NoteEditor.svelte` (board branch), `app/src/lib/keys.ts` (`inTextField`, Ctrl+F), `app/src/lib/ui/App.svelte` (dev hook `__board`), `app/e2e/rich.spec.ts` (replace `whiteboard opens read-only`), `app/e2e-prod/smoke.spec.ts`

**Interfaces:**
- Produces, in `board/license.ts` (pure, no tldraw): `licenseState(key: string | undefined, loc: { protocol: string; hostname: string }): 'licensed' | 'dev' | 'missing'`. A non-empty key gives `licensed`. Otherwise it is `dev` when the protocol isn't `https:` or the hostname is `localhost`, `::1`, `[::1]` or `127.*`, and `missing` otherwise.
- Produces, in `model/board.ts`:
  - `TL_NODES: ReadonlySet<string>`, `TL_MARKS: ReadonlySet<string>`: the node and mark names tldraw 5.7.0's default text extensions register. Fill them in Step 3.
  - `forBoardText(doc: PMNode): PMNode`: keeps nodes and marks in those sets. Images are removed. Anything else becomes paragraphs of its `toPlain` text: blockquote lines get `> `, task items `- [ ] `/`- [x] `, a code block one paragraph per line with the `code` mark when `TL_MARKS` has it, a divider `---`, and footnote refs `[n]` with the footnotes as `[n] text` paragraphs at the end.
- Produces, in `board/editor.ts`: `mountBoard(el: HTMLElement, opts: BoardOpts): BoardMount`.
  - `BoardOpts = { content: string; licenseKey: string | undefined; colorScheme: 'light' | 'dark' | 'system'; onChange: (content: string) => void; undoPast: () => boolean; onError: (e: unknown) => void }`
  - `BoardMount = { editor: Editor; setContent(content: string): void; flush(): void; exportPng(): Promise<Blob | null>; escapes(): boolean; focus(): void; destroy(): void }`
  - It renders `createElement(Tldraw, { licenseKey, colorScheme, assetUrls, assets, components, overrides, onMount })` into `createRoot(el)`. `assets` is the image-store asset store from Calls. `components` hides the menus listed in Calls. `overrides.actions` removes `duplicate`'s `kbd`, and wraps `undo` so that when `!editor.getCanUndo()` it calls `undoPast()`.
  - On mount, the content is loaded without a write. A doc goes through `loadSnapshot(editor.store, { document })`. A seed builds text shapes (`richText: forBoardText(doc)`, `autoSize: false`, `w`) and image assets and shapes (`src` kept as `img:<id>`). Both run inside `editor.store.mergeRemoteChanges` and `editor.run(…, { history: 'ignore' })`, followed by `zoomToFit` capped at 100%.
  - `editor.store.listen(…, { source: 'user', scope: 'document' })` schedules a save 500 ms after the last change: `onChange(JSON.stringify({ board: 1, doc: getSnapshot(editor.store).document }))`. `flush()` saves now if a save is pending. `destroy()` flushes, then unmounts the root.
  - `setContent` replaces the document as on mount (remote, history ignored) and clears tldraw's undo history.
  - `escapes()` is true when the last Escape keydown (seen by a capture-phase listener on `el`, before tldraw) found a selection or a shape being edited.
- Produces, in `ui/editorHandle.ts`: `kind: 'plain' | 'rich' | 'board'`; optional `exportPng?(): Promise<Blob | null>` and `escapes?(): boolean`. A board handle's find, transform, scroll and insert methods are no-ops.
- Produces: `BoardEditor.svelte`, props `{ note: Note; compact?: boolean; lead?: Snippet }`.
  - While loading, it shows `BoardThumb` (Task 7). Until then use a plain read-only block of `textOf(note)`, which Task 7 swaps.
  - Then it mounts the board, unless `parseBoard` says `bad`, `licenseState` says `missing`, or mounting or loading throws (a newer schema). Each of those cases stays read-only and registers no handle.
  - It keeps `last` (the content it last showed or wrote). An `$effect` on `note.content` calls `setContent` when the content differs from `last`. `onChange` sets `last` and calls `app.editContent(note.id, { content })`.
  - It flushes on unmount and on `pagehide`/`visibilitychange` hidden. `data-board` sits on the host element. `lead` (title and meta) renders above the canvas.
- Consumes: `parseBoard`, `textOf` (Task 1); `addImage`, `imageUrl` (`images/store.ts`); `app.editContent`, `app.undoConversion`.

- [ ] **Step 1: Write the failing tests.**
  - `license.test.ts`:
    - `licensed with a key`;
    - `dev on http, localhost and loopback`: `http://tauri.localhost`, `https://localhost`, `https://127.0.0.1` and `http://swipe-notes.pages.dev` are all `dev`;
    - `missing on an https host without a key`: `https://swipe-notes.pages.dev` with `undefined` and with `''`.
  - `board.test.ts`:
    - `forBoardText keeps what tldraw shows`: a heading and bold text survive when the sets have them;
    - `forBoardText flattens the rest`: a blockquote gives a paragraph `> q`, a task item `- [x] a`, an image is gone, and a footnote ref gives `[1]` plus a trailing `[1] note`;
    - `upgrade loses no text`: `toPlain(forBoardText(d))` contains every non-image line of `toPlain(d)`, for a doc mixing all of these.
  - `BoardEditor.svelte.test.ts` (browser project):
    - `seed opens without a write`: mount a board note with a seed text `hi`; after load, `window.__board.getCurrentPageShapes()` has one text shape, and the spy on `app.editContent` was not called;
    - `a user change saves once after 500 ms`: create a geo shape through the editor; no call at 400 ms, and one call after 600 ms whose content parses as a `doc` board with that shape;
    - `external change is shown, not echoed`: set `note.content` to another seed with `other`; the page shows `other`, and `editContent` is not called;
    - `leaving flushes the last change`: move a shape and unmount within 100 ms; `editContent` was called with the moved position;
    - `unreadable board stays read-only`: content `'{"x":1}'` shows that text, with no `.tl-container`;
    - `newer schema stays read-only`: a doc whose `schema` says a future version for a record type throws on load and shows the read-only view; `editContent` is never called;
    - `pasted image is stored, not inlined`: put a PNG `File` through `editor.putExternalContent({ type: 'files', files: [file] })`; after the save, the content contains `img:` and no `data:image`.
  - e2e `board.spec.ts` (seed as `convert.spec.ts` does):
    - `board opens and persists`: seed a board seed with text `plan`; the canvas shows `plan`. Draw a rectangle with the toolbar's rectangle tool, reload, and the rectangle is still there (`__board` shape count).
    - `title and meta sit above the canvas`: the big title's box ends above `.tl-container`'s top.
    - `keys inside a board`: tag the note into a project, then move a shape and press Ctrl+Z; the shape moves back and the note is still tagged. Ctrl+D with a shape selected leaves the shape count unchanged (the note takes its app-wide Ctrl+D, so check the toast and Undo it). Delete removes the selected shape, and the note stays open and live.
    - `rich note never loads tldraw`: open a rich note; no loaded script contains the `board` chunk.
  - `rich.spec.ts`: replace `whiteboard opens read-only` with `unreadable whiteboard opens read-only`: content `{"x":1}` shows that text and has no editable element.
  - e2e-prod `smoke.spec.ts`:
    - extend `plain note never loads the editor`: the `board` chunk and any script containing `tl-container` were not loaded either;
    - add `__board` to the dev hooks that must be undefined;
    - `a board works in the build with no key`: write a board seed note into IndexedDB with `page.evaluate` (the store the smoke test already reads), reload and open it. The canvas is still there after 6 s, and no request leaves the origin.
- [ ] **Step 2: Run** `npx vitest run src/lib/board src/lib/model/board.test.ts src/lib/ui/BoardEditor.svelte.test.ts` and `npx playwright test e2e/board.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Install: `npm install --save-exact tldraw@5.7.0 @tldraw/assets@5.7.0 react@19.3.1 react-dom@19.3.1` and `npm install --save-exact -D @types/react@19.3.4 @types/react-dom@19.3.0`. Confirm with `npm ls @tiptap/core` that only 3.35.2 is installed.
  - Fill `TL_NODES` and `TL_MARKS` from tldraw's default text extensions. Find them with `grep -rn "tipTapDefaultExtensions" node_modules/tldraw/src node_modules/@tldraw/editor/src`, and record the names with a comment naming the file and version.
  - `vite.config.ts` needs no React plugin (no JSX). Name the chunk `board` the way the rich chunk is `editor` (the module file name decides it), so the smoke test can find it.
  - `NoteEditor`: `whiteboard` → `{#key note.id}<BoardEditor …/>{/key}`.
  - `keys.ts`: `inTextField` is also true inside `[data-board]`. Ctrl+F returns early when `getEditor()?.kind === 'board'`.
  - Dev hook: `__board` is set by `BoardEditor` only when `import.meta.env.DEV`.
- [ ] **Step 4: Run** the Step 2 commands, plus `npm run check`, `npx prettier --check .`, `npx vitest run`, `npx playwright test` and `npm run test:prod`. Expected: all PASS.
- [ ] **Step 5: Commit** `board: lazy tldraw editor`.

### Task 3: Type switch and conversions both ways

**Files:**
- Modify: `app/src/lib/model/rich.ts` (`Loss` gains `'drawings' | 'positions'`), `app/src/lib/model/convert.ts`, `app/src/lib/model/convert.test.ts`, `app/src/lib/model/board.ts` (`richToSeed`, `boardToDoc`), `app/src/lib/ui/TypeSwitch.svelte` (▦), `app/src/lib/ui/NoteBar.svelte` (switch for all three types; hidden for an unreadable board), `app/src/lib/ui/LossBanner.svelte` (`to` prop), `app/e2e/convert.spec.ts`

**Interfaces:**
- Produces, in `model/board.ts`:
  - `richToSeed(doc: PMNode, placed?: { src: string; y: number }): SeedItem[]`: the upgrade layout from Calls. With `placed`, that image goes at (520, `placed.y`) and the other images stack without it. An empty doc gives `[]`.
  - `boardToDoc(b: Board): { doc: PMNode; drawings: boolean; positions: boolean }`: reading-order blocks. Each card's doc content goes in as blocks, and each image becomes an image node. `drawings` is true when any item is of kind `shape`; `positions` when two or more items are text, note or image.
- Produces, in `model/convert.ts`:
  - `convertContent(n, to)` covers all six pairs. plain→board is `seedContent(richToSeed(fromPlain(content)))`. rich→board is `seedContent(richToSeed(parseDoc(content)))`. Both lose nothing. board→rich is `JSON.stringify(doc)` with losses `drawings`/`positions` as flagged. board→plain is `toPlain(doc)` with `images`, `formatting` (from `losses(doc)`), `drawings`, `positions`. A `bad` board throws, as an unknown pair does today.
  - `lossText(to: NoteType, l: Loss[]): string`, as in Calls. The existing call site passes `to`.
- Consumes: Task 1 and Task 2; `app.convert` (unchanged: it already keeps a `conversion` version and shows Undo).

- [ ] **Step 1: Write the failing tests.**
  - `convert.test.ts`:
    - `plain to board is one text card`: `'a\n# B'` gives one seed text item at (0,0), w 480, whose `toPlain` is `'a\n# B'`;
    - `rich to board puts images in a column`: two images go to x 520, at y 0 and y 264;
    - `board to rich in reading order`: cards `B` (300,0) and `A` (0,0) plus image `img:x` at (0,400) give paragraphs `A`, `B`, then the image; losses `['positions']`;
    - `board to plain names everything`: an image, bold text and an arrow give losses `['images','formatting','drawings','positions']`;
    - `lossText`: `lossText('plain', ['images','formatting'])` is `'Plain text drops images and formatting'` (unchanged), `lossText('rich', ['drawings','positions'])` is `'Rich text drops drawings and positions'`, and the four together are `'Plain text drops images, formatting, drawings and positions'`;
    - `one card converts without losses`: a board with only one text card converts to rich with `[]`.
  - e2e `convert.spec.ts`:
    - `switch plain to board`: ▦ (`aria-label` `Board`) converts with no banner; the canvas shows the text; the toast's Undo brings the plain note back;
    - `board to rich with losses asks`: on a board with two cards, clicking T shows `Rich text drops positions`. Cancel leaves it a board; Convert makes it rich with both paragraphs in reading order;
    - `board row shows the board icon`: with the type-icon setting on, the board's row shows the four-panel icon (`aria-label` `Board`); a plain row shows none;
    - `arrow keys reach the board`: from T, ArrowRight converts to board.
- [ ] **Step 2: Run** `npx vitest run src/lib/model/convert.test.ts` and `npx playwright test e2e/convert.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** TypeSwitch adds `{ type: 'whiteboard', label: 'Board', icon: ICON.board }` third. NoteBar shows the switch for every type, except a whiteboard whose `parseBoard(note.content).form` is `bad` (it has nothing a conversion could read).
- [ ] **Step 4: Run** the Step 2 commands, plus `npx vitest run` and `npx playwright test`. Expected: PASS.
- [ ] **Step 5: Commit** `board: conversions both ways`.

### Task 4: Rich to board on free drag

**Files:**
- Modify: `app/src/lib/model/board.ts` (`isFreeDrop`, `FREE_PX`), `app/src/lib/model/board.test.ts`, `app/src/lib/rich/editor.ts` (`handleDrop`, `onFreeDrag` option), `app/src/lib/ui/RichEditor.svelte`
- Test: `app/e2e/promote-board.spec.ts`

**Interfaces:**
- Produces, in `model/board.ts`:
  - `FREE_PX = 96`;
  - `isFreeDrop(contentRight: number, columnRight: number, x: number): boolean`, which is `x >= contentRight + FREE_PX && x <= columnRight`.
- Produces, on `createRichEditor` opts: `onFreeDrag?: (src: string, y: number) => void`.
  - In `handleDrop`, when `moved` and the slice is exactly one image node, find the top-level block under the pointer (`posAtCoords`). Its `contentRight` is the largest `right` among the `getClientRects()` of a Range over its contents (for an image block, the image's rect). The column is the `[data-editor]` element's rect.
  - When `isFreeDrop` holds, it returns true without changing the doc and calls `onFreeDrag(src, clientY − column top + scrollTop)`.
- Consumes: `richToSeed` (Task 3), `app.convert(id, 'whiteboard', { content })`, and the board's `undoPast` (Task 2), which calls `app.undoConversion`.

- [ ] **Step 1: Write the failing tests.**
  - `board.test.ts`: `isFreeDrop(300, 900, 396)` is true; `(300, 900, 395)` is false; `(300, 900, 901)` is false.
  - e2e `promote-board.spec.ts` (desktop project only; `test.skip` on phone):
    - `dragging an image beside a paragraph makes a board`: a rich note with paragraph `short`, an image, then `end`. Drag the image (mouse down on it, move, up) to 200 px right of `short`'s last character. The note is a board (switch shows ▦ pressed), the canvas has a text card with `short` and `end` and one image shape, and the toast says `Converted`.
    - `dragging an image between paragraphs only moves it`: dropping it between `short` and `end` keeps the note rich, with the image now after `end`'s preceding block as ProseMirror places it.
    - `ctrl+z brings the rich note back`: right after the promotion, Ctrl+Z on the board gives the rich note with the image in its first place.
- [ ] **Step 2: Run** `npx vitest run src/lib/model/board.test.ts` and `npx playwright test e2e/promote-board.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `RichEditor` passes `onFreeDrag: (src, y) => app.convert(id, 'whiteboard', { content: seedContent(richToSeed(parseDoc(last), { src, y })) })`.
- [ ] **Step 4: Run** the Step 2 commands, plus `npx playwright test e2e/rich.spec.ts e2e/images.spec.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `board: promote rich on free drag`.

### Task 5: Card splitting

**Files:**
- Create: `app/src/lib/board/split.ts` (the scissors, a React component made with `createElement`, rendered through tldraw's `InFrontOfTheCanvas` slot), `app/e2e/split.spec.ts`
- Modify: `app/src/lib/model/board.ts` (`splitParts`, `gridOf`), `app/src/lib/model/board.test.ts`, `app/src/lib/board/editor.ts` (register the component), `app/src/lib/ui/icons.ts` (`scissors`, same stroke style)

**Interfaces:**
- Produces, in `model/board.ts`:
  - `splitParts(doc: PMNode): PMNode[]`: one doc per part, by the rule in Calls. It gives `[doc]` when there are fewer than two parts.
  - `gridOf(sizes: { w: number; h: number }[], origin: { x: number; y: number }, gap = 24): { x: number; y: number }[]`: row-major over `ceil(√n)` columns. A column is as wide as its widest card, and a row as tall as its tallest.
- Produces, in `board/split.ts`: `Scissors()`. Using `useEditor`/`useValue`, it shows a button (`aria-label` `Split card`, `ICON.scissors`) just above the top-right of the selection, only when exactly one `text` or `note` shape is selected and `splitParts` gives 2 or more parts. Clicking it does everything in one `editor.run` after `markHistoryStoppingPoint`: create the parts as same-type shapes with the original's props and `richText`, measure them with `getShapePageBounds`, move them to `gridOf`, delete the original, and select the new ones.
- Consumes: Task 2's `mountBoard` (which registers `Scissors` in `components.InFrontOfTheCanvas`). Parts are already rich-text docs, so no `toRichText` is needed.

- [ ] **Step 1: Write the failing tests.**
  - `board.test.ts`:
    - `splitParts by headings`: `intro`, `# A`, `a1`, `# B` give three parts: `intro`, then `# A`+`a1`, then `# B`;
    - `splitParts by lines`: paragraphs `x`, empty, `y` and a bullet list of `z1`, `z2` give four parts `x`, `y`, `z1`, `z2`;
    - `one line does not split`: `splitParts(doc('only'))` has length 1;
    - `gridOf`: five 100×50 cards from (10,10) give three columns: (10,10), (134,10), (258,10), (10,84), (134,84).
  - e2e `split.spec.ts`:
    - `scissors split a card into a grid`: a board seed with one text card `# A\na\n# B\nb\n# C`; select it (click); `Split card` shows; click it; there are three text shapes with texts starting `A`, `B`, `C`, laid out with B to the right of A;
    - `one undo brings the card back`: Ctrl+Z restores the single card;
    - `no scissors for one line`: a card `just one` shows no `Split card`.
- [ ] **Step 2: Run** `npx vitest run src/lib/model/board.test.ts` and `npx playwright test e2e/split.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** the Step 2 commands. Expected: PASS.
- [ ] **Step 5: Commit** `board: split cards`.

### Task 6: Copy and Share as PNG

**Files:**
- Modify: `app/src/lib/board/editor.ts` (`exportPng`), `app/src/lib/ui/BoardEditor.svelte` (handle), `app/src/lib/ui/NoteMenu.svelte`, `app/src/lib/ui/noteActions.ts` (`copyImage`)
- Test: `app/src/lib/ui/noteActions.test.ts`, `app/e2e/board-share.spec.ts`

**Interfaces:**
- Produces: `BoardMount.exportPng()`: `null` for an empty page; otherwise the `blob` of `editor.toImage([...editor.getCurrentPageShapeIds()], { format: 'png', background: true, padding: 32, pixelRatio: 2 })`. It catches the error and returns null.
- Produces, in `noteActions.ts`:
  - `copyImage(app: AppState, blob: Blob): Promise<void>`: `navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])`, with toast `Copied` or `Could not copy`;
  - `shareFile(blob: Blob, name: string): boolean`: true when `navigator.canShare?.({ files: [file] })` holds and the share was started.
- `NoteMenu` on a board whose handle is this note's:
  - Copy all → `exportPng()`, then `copyImage`, or toast `Empty board` when null.
  - Share → `shareFile(blob, 'board.png')`, falling back to sharing `textOf(note)`.
  - Clean up and Find and replace are hidden.
  - A read-only board (no handle) copies and shares `textOf(note)`.
- Consumes: Task 2's handle.

- [ ] **Step 1: Write the failing tests.**
  - `noteActions.test.ts`, with `navigator.clipboard` and `ClipboardItem` stubbed: `copyImage writes one png item`; `copyImage failure toasts`.
  - e2e `board-share.spec.ts` (grant `clipboard-read`/`clipboard-write`):
    - `copy all puts a png on the clipboard`: on a board with a card, ⋯ → Copy all; the page reads the clipboard and finds one `image/png` whose bytes start with the PNG signature;
    - `empty board says so`: on an empty board, Copy all toasts `Empty board`;
    - `share sends a file`: stub `navigator.canShare` true and `navigator.share` recording its argument; ⋯ → Share passes one `File` named `board.png` of type `image/png`;
    - `board menu has no cleanups or find`.
- [ ] **Step 2: Run** `npx vitest run src/lib/ui/noteActions.test.ts` and `npx playwright test e2e/board-share.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** the Step 2 commands. Expected: PASS.
- [ ] **Step 5: Commit** `board: copy and share as png`.

### Task 7: Boards in triage

**Files:**
- Create: `app/src/lib/ui/BoardThumb.svelte`, `app/src/lib/ui/BoardThumb.svelte.test.ts`
- Modify: `app/src/lib/ui/TriageCard.svelte` (board body), `app/src/lib/ui/TriageEditor.svelte` (Esc), `app/src/lib/ui/BoardEditor.svelte` (thumbnail while loading and as the read-only view), `app/e2e/triage.spec.ts`

**Interfaces:**
- Produces: `BoardThumb.svelte`, props `{ content: string }`. It is an `<svg role="img" aria-label="Board">` filling its box.
  - The viewBox is the items' bounds padded by 24 (with no items it shows the word `Empty`).
  - Text, note and geo items are rounded rects in `var(--panel)` with a hairline, with up to their first 4 lines of `toPlain(doc)` as `<text>`, clipped. Notes get a yellow tint.
  - Images are `<image href>` from `imageUrl`, a grey rect until they arrive (`onImageArrived`).
  - Other shapes are left out.
- `TriageCard`: for a whiteboard, `.tc-body` holds `BoardThumb` (max 260 px tall) instead of text. It stays a plain element with no pointer handlers of its own, so card swipes work over it.
- `TriageEditor`: its key layer returns false for Escape when `getEditor()?.escapes?.()` is true. The board in the editor is `NoteEditor` compact, which gives the full `BoardEditor`.
- Consumes: `parseBoard` (Task 1), `imageUrl`/`onImageArrived`, Task 2's `escapes`.

- [ ] **Step 1: Write the failing tests.**
  - `BoardThumb.svelte.test.ts`:
    - `draws cards and images at their places`: a seed with a text card at (0,0) and an image at (520,0) renders one `rect` with the text and one `image` (or its grey placeholder) to its right;
    - `empty board`: shows `Empty`.
  - e2e `triage.spec.ts`:
    - `a board card shows a small board`: a due board note's card holds `svg[aria-label="Board"]`, and swiping right still answers Keep;
    - `stepping into a board opens the full board`: tap the card; the triage editor has a `.tl-container`. Drag a shape 100 px; Done; the card's thumbnail shows it moved (the rect's `x` changed);
    - `esc first deselects, then leaves`: in the triage editor with a shape selected, Esc leaves the editor open with nothing selected, and a second Esc goes back to the stack.
- [ ] **Step 2: Run** `npx vitest run src/lib/ui/BoardThumb.svelte.test.ts` and `npx playwright test e2e/triage.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces. `BoardEditor` swaps its loading and read-only text block for `BoardThumb` plus `textOf(note)` under it.
- [ ] **Step 4: Run** the Step 2 commands, plus `npx playwright test e2e/board.spec.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `board: boards in triage`.

### Task 8: History previews for boards

**Files:**
- Modify: `app/src/lib/ui/HistoryPanel.svelte`, `app/e2e/history.spec.ts`

**Interfaces:**
- `HistoryPanel`'s preview, for a `whiteboard` version, shows `BoardThumb` (240 px tall) above `textOf(v)`. The list line already uses `textOf`. Restore is unchanged: it edits the content, and the open board reloads through Task 2's external-change path.
- Consumes: `BoardThumb` (Task 7), `textOf` (Task 1).

- [ ] **Step 1: Write the failing tests** in `history.spec.ts`:
  - `history previews a board version`: on a board with card `before`, convert it to plain through the banner's Convert. Open History and select the newest version; `[data-preview] svg[aria-label="Board"]` and the text `before` show.
  - `restoring a board version brings the board back`: Restore; the note is a board, the canvas shows `before`, and the toast's Undo makes it plain again.
  - `compare on a board conflict shows the other board`: seed a board with `conflict` set to a local version holding another board; Compare opens History with that version's thumbnail.
- [ ] **Step 2: Run** `npx playwright test e2e/history.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** `npx playwright test e2e/history.spec.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `board: history previews`.

### Task 9: Boards on the phone

**Files:**
- Create: `app/src/lib/ui/boardChrome.svelte.ts`, `app/e2e/board-phone.spec.ts`
- Modify: `app/src/lib/ui/BoardEditor.svelte` (edge strip, touch rules, inset measuring), `app/src/lib/ui/App.svelte` (fab offset), `app/src/lib/ui/TriageEditor.svelte` (✓ offset)

**Interfaces:**
- Produces, in `boardChrome.svelte.ts`: `export const boardChrome = $state({ bottom: 0 })`. This is how far up from the bottom of the main pane tldraw's bottom-right chrome reaches: the highest top among its bottom toolbar and the watermark (`.tlui-toolbar`, and the element whose class starts `tl-watermark`), measured from the bottom of the pane.
  - `BoardEditor` keeps it current with a `ResizeObserver` plus a window `resize` listener, and sets it to 0 on unmount.
  - App's fab (✓ on the phone, + on desktop) and the triage editor's ✓ add `boardChrome.bottom` (plus 12 px when it is non-zero) to their `bottom`.
- Produces, in `BoardEditor`:
  - `[data-edge-strip]`, an absolutely positioned 20 px strip over the canvas's left edge, on the phone only. It has `touch-action: none` and stops `pointerdown` from reaching tldraw. Touch events still bubble to `main`, where `edgeBack` hears them.
  - The host has `touch-action: none` and `overscroll-behavior: none`.
- Consumes: `edgeBack` (unchanged), Task 2.

- [ ] **Step 1: Write the failing tests** in `board-phone.spec.ts` (phone project; `test.skip` on desktop, except the last):
  - `edge swipe goes back from a board and draws nothing`: on a board with the draw tool picked, a touch from x 4 to x 140 lands on the list, and the board's shape count is unchanged (reopen and check through `__board`);
  - `a stroke away from the edge draws`: the same swipe starting at x 60 adds a shape and stays on the note;
  - `done is clear of the toolbar and watermark`: the ✓'s box intersects neither `.tlui-toolbar` nor the watermark element (when present);
  - `done right after a drag keeps the move`: drag a shape and tap ✓ within 100 ms; reopen, and the shape is at its new place;
  - `android back from a board goes to the list` (`page.goBack()`);
  - `the page never scrolls or zooms under a pinch`: `getComputedStyle` of the board host gives `touch-action: none` and `overscroll-behavior: none`;
  - desktop: `new note button is clear of the watermark on a board`.
- [ ] **Step 2: Run** `npx playwright test e2e/board-phone.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** the Step 2 command, plus `npx playwright test e2e/done.spec.ts e2e/layout.spec.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `board: phone gestures and done`.

### Task 10: Board sync end to end

**Files:**
- Modify: `app/src/lib/sync/merge.test.ts`, `app/e2e/sync.spec.ts`

**Interfaces:**
- No new code is expected: content sync and conflict copies are type-agnostic, and Task 1 moved image references to `noteImages`. This task proves that. Fix only what a test exposes.
- Consumes: `mergeNote` (`sync/merge.ts`), Tasks 1–2.

- [ ] **Step 1: Write the tests.**
  - `merge.test.ts`: `board content conflict keeps the other board as a copy`. Two `whiteboard` notes with different doc contents, both edited since agreement, give the newer content in the note and the other as a `conflict` loser with `type: 'whiteboard'`.
  - `sync.spec.ts` (two contexts against the local worker, as the existing tests do):
    - `a board reaches the other device`: device A converts a note to a board and adds a rectangle; device B shows the board with the rectangle after sync;
    - `concurrent board edits leave a conflict copy`: both edit the same board while offline, then sync; one shows "Edited on two devices", and Compare shows the other board's thumbnail;
    - `an image on a board reaches the other device`: an image pasted onto A's board shows on B, not as a placeholder, once its upload lands.
- [ ] **Step 2: Run** `npx vitest run src/lib/sync/merge.test.ts` and `npm run test:sync`. Expected: PASS. A failure is a bug to fix here, with the fix's own failing test first.
- [ ] **Step 3: Commit** `board: sync tests`.

### Task 11: Ship it (controller, with Vivian)

No subagent. **Precondition: the tldraw hobby license key has arrived**, listing `swipe-notes.pages.dev` and `tauri.localhost`. Until then, stop after Step 1. The Cloudflare token is sourced from `~/.cloudflare-token` and never printed. Wrangler runs only from `server/`, or with `--prefix ../server` from `app/`.

- [ ] **Step 1:** Run the full suites on the branch: `npx vitest run`, `npm run check`, `npx prettier --check .`, `npx playwright test`, `npm run test:prod` and `npm run test:sync` (in `app/`), and `npx vitest run` (in `server/`). Check `npm ls @tiptap/core` (one version, 3.35.2) and record the size of the `board` chunk.
- [ ] **Step 2 (needs the key):** Add `PUBLIC_TLDRAW_LICENSE_KEY=<key>` to `app/.env.deploy`. Run `npm run build:deploy` and confirm the key string is in the built `board` chunk and nowhere else. Commit `board: tldraw license key`.
- [ ] **Step 3:** Merge to main (Vivian's choice). Run `npm run deploy` (from `app/`). On `https://swipe-notes.pages.dev`, open a board in a desktop browser. It is still drawing after 30 s, the watermark shows, and the console has no "No tldraw license key provided" and no "License key is not valid for this domain".
- [ ] **Step 4:** Bump to `0.3.0` (`package.json`, `Cargo.toml`, `Cargo.lock`, `package-lock.json`), commit `v0.3.0`, tag, and push. Watch the release run in the background. The installed app updates itself while hidden, or at once from Settings → Update.
- [ ] **Step 4a: Old-build check:** before the desktop updates, a board made on the phone shows read-only (as text) on v0.2.x, and its content is unchanged after a sync round trip.
- [ ] **Step 5: Hand checks with Vivian.**
  - Phone PWA: make a board with ▦, draw with a finger, pinch to zoom, edge-swipe back (nothing drawn), ✓ clear of the watermark, Share as PNG into another app.
  - Desktop app: the board arrives. Drag an image in a rich note beside the text, which makes it a board, and Ctrl+Z brings the rich note back. Split a card. Copy all and paste the PNG elsewhere.
  - A board in triage, stepped into and moved.
  - History preview of a board, and Restore.
  - Search finds a word on a board.
  - Airplane mode on the phone: a board opens and edits (precache).
- [ ] **Step 6:** Mark roadmap item 5 done in `docs/superpowers/plans/2026-12-07-core-app.md` ("Done: shipped in v0.3.0"). Commit and push.
