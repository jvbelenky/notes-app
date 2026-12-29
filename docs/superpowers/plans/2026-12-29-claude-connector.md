# Claude Connector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Vivian mark notes For Claude and have Claude, through a remote MCP connector on the sync server, read them (text, images, board pictures) and reply, finish, snooze, or save new notes.

**Architecture:** The app uploads a readable copy of each marked note (D1 row + R2 images under `claude/<note_id>/`) with the existing sync token. The Worker wraps itself in an OAuth provider: `/mcp` is a stateless MCP endpoint reachable only with Claude's OAuth tokens; everything else keeps sync-token auth. Claude's actions land in a D1 inbox; each device claims, applies (as ordinary local edits) and acks them during sync.

**Tech Stack:** Cloudflare Worker (D1, R2, KV for OAuth), `@cloudflare/workers-oauth-provider`, `agents` (`createMcpHandler`, stateless, no Durable Object) with `@modelcontextprotocol/sdk` and `zod`; SvelteKit app (Svelte 5 runes), Vitest, Playwright; tldraw for board pictures.

**Spec:** `docs/superpowers/specs/2026-12-29-claude-connector-design.md`

## Global Constraints

- Commits: laconic lowercase messages, NO Co-Authored-By or any other trailer.
- Nothing remote: no deploy, no `wrangler kv namespace create`, no `wrangler d1 migrations apply --remote`, no push, no connector registration. Task 8 is controller-only, with Vivian's go.
- Never print secrets (`~/.cloudflare-token`, `app/.env.deploy` keys). Never use or stop port 4173. Run wrangler only from `server/`.
- The server must never get the passphrase or the encryption key; unmarked notes stay end-to-end encrypted exactly as today.
- Claude's OAuth tokens reach only `/mcp`; the sync token never reaches `/mcp` tools, OAuth tokens never reach `/v1/*`.
- Every Claude change lands through the app's normal edit path (History, sync, Undo).
- Images and board pictures: long side at most **1568 px**, JPEG or PNG.
- Pairing code: short, one-time, valid **10 minutes**, single use.
- Reply text: a paragraph starting **"Claude: "**; on a board, a new sticky note below the lowest shape, aligned with the leftmost, gap of one sticky height.
- Snooze from Claude: until the given date at **09:00 local**, does not move `snoozeStep`, unmarks.
- A note taken back (no longer marked, no longer live, or edited after Claude queued the action): the reply lands, finish/snooze is skipped. Deleted for good: everything for it is dropped.
- UI: no counts, no explanatory text; tags via the tree helpers; never hide or restyle the tldraw watermark.

## Review Focus

1. A note unmarked or edited while Claude's finish is queued — reply lands, note stays where Vivian put it (Task 3 test `taken back keeps the reply only`).
2. Two devices syncing at once — the reply lands exactly once (Task 1 test `claim leases items to one device`, Task 4 test `applies each inbox id once`).
3. A marked note whose images were never downloaded on this device — copy goes up without them and is completed later, never fails the sync run (Task 4 test `missing image bytes skip, retried next run`).
4. A huge note or reply — rejected with 413 by the server, never wedging the sync loop (Task 1 test `caps bodies at 100 kB`, Task 4 test `a refused copy does not stop sync`).
5. An OAuth token used against `/v1/pull`, or the sync token against `/mcp` — both 401 (Task 2 test `tokens stay in their lane`).

---

### Task 1: Server — readable copies, inbox, pairing (sync-token side)

**Files:**
- Create: `server/migrations/0002_claude.sql`
- Modify: `server/src/index.ts` (routes; split new code into `server/src/claude.ts`)
- Modify: `server/test/setup.ts` (drop the new tables too)
- Test: `server/test/claude.test.ts`

**Interfaces:**
- Produces (HTTP, sync-token auth, JSON):
  - `PUT /v1/claude/notes/:id` body `{ kind: 'plain'|'rich'|'board', title: string, body: string, tags: string[], images: string[] }` → 204. `images` are names already uploaded under the note.
  - `DELETE /v1/claude/notes/:id` → 204; also deletes every R2 object under `claude/<id>/`. Does not touch the inbox.
  - `PUT /v1/claude/images/:noteId/:name` raw bytes, `Content-Type: image/jpeg|image/png` → 204 (R2 key `claude/<noteId>/<name>`).
  - `POST /v1/claude/inbox/claim` body `{ device: string }` → `{ items: InboxItem[] }`, oldest first; leases each to `device` for **5 minutes**.
  - `POST /v1/claude/inbox/ack` body `{ ids: string[] }` → 204; deletes them.
  - `POST /v1/claude/pair` → `{ code: string }` (8 chars from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`), stored hashed in `meta` key `claude_pair` with expiry now + 10 min; a new call replaces the old.
  - `InboxItem = { id: string; kind: 'reply'|'finish'|'snooze'|'create'; noteId: string|null; payload: { text?: string; until?: string; title?: string; body?: string }; createdAt: number }`
- Produces (TypeScript, `server/src/claude.ts`, for Task 2): `listWaiting(db)`, `readCopy(db, images, id)`, `enqueue(db, item: Omit<InboxItem,'id'|'createdAt'>)`, `takePairCode(db, code): Promise<boolean>` (true once, then the code is gone).
- Tables: `claude_notes(note_id TEXT PRIMARY KEY, kind TEXT, title TEXT, body TEXT, tags TEXT /*JSON*/, images TEXT /*JSON*/, updated_at INTEGER)`; `claude_inbox(id TEXT PRIMARY KEY, kind TEXT, note_id TEXT, payload TEXT /*JSON*/, created_at INTEGER, leased_to TEXT, lease_until INTEGER)`.

- [ ] **Step 1: Write failing tests** in `server/test/claude.test.ts` (same `call` helper style as `api.test.ts`):
  - `copies need the sync token` — no token → 401 on each new route.
  - `put, list and delete a copy` — PUT then `listWaiting` returns it; DELETE removes the row and R2 objects under the prefix.
  - `caps bodies at 100 kB` — `body` or `text` over 100 000 chars → 413; image over 5 MB → 413.
  - `claim leases items to one device` — enqueue 2; device `a` claims both; device `b` claims none; after advancing past 5 min (inject `now`), `b` gets them.
  - `ack deletes` — acked ids never come back.
  - `pair codes are single use and expire` — `takePairCode` true once, false the second time, false after 10 min.
- [ ] **Step 2:** `cd server && npm test` → new tests FAIL.
- [ ] **Step 3:** Implement migration, routes and `claude.ts`. Add `DELETE` to CORS methods. Time comes from an injectable `now` (module-level default `Date.now`) so tests can move it.
- [ ] **Step 4:** `cd server && npm test` → all pass (22 old + new).
- [ ] **Step 5:** Commit `server: claude copies and inbox`.

### Task 2: Server — OAuth and the MCP endpoint

**Files:**
- Modify: `server/package.json` (add `@cloudflare/workers-oauth-provider`, `agents`, `@modelcontextprotocol/sdk`, `zod`; local `npm install` only)
- Modify: `server/wrangler.jsonc` (KV binding `OAUTH_KV` with placeholder id `"00000000000000000000000000000000"`; Task 8 replaces it)
- Create: `server/src/mcp.ts` (tools), `server/src/authorize.ts` (sign-in page)
- Modify: `server/src/index.ts` (default export becomes the `OAuthProvider`)
- Test: `server/test/mcp.test.ts`

**Interfaces:**
- Consumes: Task 1's `listWaiting`, `readCopy`, `enqueue`, `takePairCode`.
- Produces:
  - `OAuthProvider({ apiRoute: '/mcp', apiHandler: <createMcpHandler>, defaultHandler: <existing router + /authorize>, authorizeEndpoint: '/authorize', tokenEndpoint: '/token', clientRegistrationEndpoint: '/register' })`. Grants use `userId: 'owner'`. Access tokens 1 hour; refresh tokens do not expire until revoked.
  - `GET /authorize` → a minimal HTML page (one code field, one button, no other copy); `POST /authorize` with a correct code completes the grant; a wrong or expired code re-shows the page with status 401.
  - `POST /v1/claude/disconnect` (sync token) → revokes every grant for `owner` → 204.
  - MCP tools (zod-typed inputs):
    - `list_waiting()` → marked notes, excluding any with a queued `finish` or `snooze`: `{ id, title, kind, tags, updatedAt }[]`.
    - `read_note({ id })` → text content: title, kind, tags, body with replies still queued appended as `Claude: …` paragraphs; then each image (or the board picture) as MCP image content in `images` order. Unknown id → tool error "not waiting".
    - `reply({ id, text })`, `finish({ id, reply? })`, `snooze({ id, until /* YYYY-MM-DD */, reply? })`, `save_note({ title, body })` → each enqueues one item and returns a short confirmation. Note-scoped tools reject ids that aren't waiting.
  - Tool descriptions: reply briefly with what was done; finish only when the task is really done; snooze when it's waiting on someone or something.
- [ ] **Step 1: Write failing tests** in `server/test/mcp.test.ts`:
  - `tokens stay in their lane` — an OAuth access token (minted through the provider's test path or a full register → authorize → token flow) on `GET /v1/pull` → 401; the sync token on `POST /mcp` → 401.
  - `sign-in needs a fresh code` — `POST /authorize` with a wrong code → 401 page; with a code from `/v1/claude/pair` → redirect carrying an auth code; same code again → 401.
  - `list_waiting hides queued finishes` — copy for n1, n2; `finish(n1)`; `list_waiting` → only n2.
  - `read_note shows queued replies and images` — copy with one image; `reply(n1,'hi')`; `read_note(n1)` → text ends with `Claude: hi`, one image content of the stored bytes.
  - `disconnect revokes` — after `/v1/claude/disconnect` the old access token on `/mcp` → 401.
- [ ] **Step 2:** `cd server && npm test` → FAIL.
- [ ] **Step 3:** Implement. Check the two libraries' current READMEs (in `node_modules`) for exact option names before wiring; keep the existing `/v1/*` behaviour byte-for-byte.
- [ ] **Step 4:** `cd server && npm test` and `npx tsc --noEmit` → pass.
- [ ] **Step 5:** Commit `server: mcp connector with oauth`.

### Task 3: App model — the For Claude field, copies, applying actions

**Files:**
- Modify: `app/src/lib/model/types.ts`, `app/src/lib/sync/merge.ts`, `app/src/lib/state/history.ts`, `app/src/lib/model/edits.ts` (`forClaude` MetaField, default false, like `pinned`)
- Create: `app/src/lib/claude/copy.ts`, `app/src/lib/claude/apply.ts`
- Test: `app/src/lib/claude/copy.test.ts`, `app/src/lib/claude/apply.test.ts`, additions to `merge.test.ts`

**Interfaces:**
- Produces:
  - `Note.forClaude: boolean` (missing reads as false in `normNote`, `seed`, merge `clone` and `META_DEFAULTS`).
  - `type ClaudeCopy = { kind: 'plain'|'rich'|'board'; title: string; body: string; tags: string[]; imageIds: string[] }`
  - `claudeCopy(note: Note, tags: Tag[]): ClaudeCopy` — rich: `toMarkdown(parseDoc(content))` with each `img:<id>` image replaced by `[image N]` (1-based, body order); plain: content as is; board: `boardText(content)`, `imageIds` empty (the picture replaces them). `tags`: flattened paths `parent/child` via the tree helpers.
  - `copyKey(c: ClaudeCopy): string` — stable string for change detection (JSON of the copy).
  - `type InboxItem` — same shape as Task 1's.
  - `takenBack(note: Note, item: InboxItem): boolean` — `!note.forClaude || placeOf(note) !== 'live' || note.editedAt > item.createdAt`.
  - `applyItem(note: Note | undefined, item: InboxItem, now: number): { patch?: Partial<Note>; create?: { title: string; content: string } } | null` — pure. Evaluates `takenBack` **before** anything is applied. Returns null for a deleted/missing note (except `create`). Reply: plain appends `\n\nClaude: <text>`; rich appends a paragraph node `Claude: <text>`; board via `boardReply`. `finish`: reply then `answerLetGo` + `forClaude: false`, unless taken back. `snooze`: reply then `answerSnooze` to `until` at 09:00 local with `snoozeStep` kept, `forClaude: false`, unless taken back.
  - `boardReply(content: string, text: string): string` — adds one sticky note (tldraw `note` shape) below the lowest shape's bottom by one sticky height, `x` = leftmost shape's `x`; on an empty board at 0,0.
- [ ] **Step 1: Write failing tests**:
  - `copy.test.ts`: `rich copy is markdown with numbered images`; `plain copy is the text`; `board copy is its text in reading order`; `tags are flattened paths`.
  - `apply.test.ts`: `reply appends a Claude paragraph` (plain and rich); `board reply lands below everything, aligned left`; `finish archives and unmarks`; `snooze sets 09:00 local and keeps snoozeStep`; `taken back keeps the reply only` (three cases: unmarked, archived, edited after `createdAt`); `deleted note drops everything`; `create makes a plain note`.
  - `merge.test.ts`: `forClaude merges like pinned and defaults false`.
- [ ] **Step 2:** `cd app && npx vitest run src/lib/claude src/lib/sync/merge.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS; `npm run check` → 0 errors.
- [ ] **Step 5:** Commit `claude: copies and applying actions`.

### Task 4: App sync — uploading copies, claiming the inbox

**Files:**
- Modify: `app/src/lib/sync/client.ts` (Transport), `app/src/lib/sync/fakeServer.ts`, `app/src/lib/sync/engine.ts`, `app/src/lib/state/app.svelte.ts`
- Create: `app/src/lib/claude/images.ts` (downscale to 1568 px)
- Test: `app/src/lib/sync/engine.test.ts` additions, `app/src/lib/state/app.test.ts` additions, `app/src/lib/claude/images.test.ts`

**Interfaces:**
- Consumes: Task 1 HTTP routes; Task 3 `claudeCopy`, `copyKey`, `applyItem`, `InboxItem`.
- Produces:
  - Transport: `putClaudeNote(id, copy: { kind; title; body; tags; images: string[] })`, `deleteClaudeNote(id)`, `putClaudeImage(noteId, name, bytes: Uint8Array, type: 'image/jpeg'|'image/png')`, `claimInbox(device: string): Promise<InboxItem[]>`, `ackInbox(ids: string[])`, `pairClaude(): Promise<string>`, `disconnectClaude()`.
  - `claudeImage(bytes: ArrayBuffer, io?: ImageIO): Promise<{ bytes: ArrayBuffer; type: 'image/jpeg'|'image/png' }>` — long side ≤ 1568 px; PNG if the source has transparency, else JPEG quality 0.85 (reuse `ImageIO` from `images/prepare.ts`).
  - `AppState.setForClaude(ids: string | string[], on: boolean): void` — one history step, no toast, like `setPinned`; only live notes.
  - `AppState.applyClaude(items: InboxItem[]): void` — applies each via `applyItem` as normal edits (one history step for the batch).
  - Engine run order becomes: uploadImages → push → pull (→ push) → pushVersions → **claude copies** → **claude inbox** → fetchImages.
  - Claude copies: the repo keeps `claudeSent: Record<noteId, copyKey>` (in the sync progress record). Each run: for every marked live note whose `copyKey` differs, upload its images (named `<n>.jpg|png` in body order; board: `board.png` from Task 5's provider, skipped when none) then PUT the copy, then record the key; for every recorded id no longer marked-and-live (or deleted), DELETE and forget it. A refused copy (400/413) is forgotten as sent with its key so it isn't retried until the note changes; other failures retry next run.
  - Claude inbox: `claimInbox(deviceId)` (device id: a random id stored once in the repo), `app.applyClaude(items)`, then `ackInbox`. Applied ids are kept in the repo for 1 day and skipped if claimed again.
  - Runs only while sync is on; nothing Claude-related runs before the first successful pull.
- [ ] **Step 1: Write failing tests**:
  - `engine.test.ts`: `uploads a marked note's copy once until it changes`; `unmarking deletes the copy`; `missing image bytes skip, retried next run`; `a refused copy does not stop sync`; `applies each inbox id once` (same id claimed twice → one reply); `acks after applying`.
  - `app.test.ts`: `setForClaude marks live notes, one history step`; `applyClaude reply is undoable`.
  - `images.test.ts`: `downscales to 1568 on the long side`; `keeps small images as they are`.
- [ ] **Step 2:** `cd app && npx vitest run src/lib/sync src/lib/state src/lib/claude` → FAIL.
- [ ] **Step 3:** Implement (fakeServer gains the same routes in memory).
- [ ] **Step 4:** Same → PASS; `npm run check` → 0 errors.
- [ ] **Step 5:** Commit `sync: claude copies and inbox`.

### Task 5: Board pictures

**Files:**
- Create: `app/src/lib/claude/boardPicture.ts`
- Modify: `app/src/lib/board/editor.ts` only if a headless export needs a hook
- Test: `app/src/lib/claude/boardPicture.svelte.test.ts` (browser vitest, as `BoardEditor.svelte.test.ts`)

**Interfaces:**
- Produces: `boardPicture(note: Note): Promise<Blob | null>` — PNG of every shape, long side ≤ 1568 px. Uses the open editor's `exportPng` when that board is open; otherwise mounts the board with `mountBoard` into a detached off-screen element, exports with `editor.toImage`, and unmounts. Null for an empty board. The engine (Task 4) calls it through an injected `boardPicture` dep so engine tests stay headless.
- [ ] **Step 1: Write failing tests**: `exports a picture of a closed board`; `empty board gives null`; `picture is at most 1568 px long`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS; `npm run check`.
- [ ] **Step 5:** Commit `claude: board pictures`.

### Task 6: UI — marking, the row mark, Settings

**Files:**
- Modify: `app/src/lib/ui/NoteMenu.svelte` (For Claude / Not for Claude; desktop also **Ask Claude** on marked notes), `app/src/lib/ui/bubbleActs.ts` + `TagSpace.svelte` (`claude` / `unclaude` acts), `app/src/lib/state/app.svelte.ts` (`sendMany` handles them), `app/src/lib/ui/NoteRow.svelte` (mark icon), `app/src/lib/ui/icons.ts` (`claude` icon: a simple sparkle, not Anthropic's logo), `app/src/lib/ui/SettingsPop.svelte` (Claude section)
- Test: `app/src/lib/ui/bubbleActs.test.ts`, `app/e2e/claude.spec.ts`

**Interfaces:**
- Consumes: Task 4's `setForClaude`, `pairClaude`, `disconnectClaude`.
- Produces:
  - Menu labels exactly: `For Claude`, `Not for Claude`, `Ask Claude`. Ask Claude opens `claude://claude.ai/new?q=` + `encodeURIComponent('Take care of my note “<title>”')` through the existing external-link helper in `links.ts`; marking never opens Claude by itself (ruling: marking several notes in a row must not launch Claude each time).
  - Bubble acts: `claude` (label `For Claude`) shows when some live dragged note is unmarked; `unclaude` (label `Not for Claude`) when every live dragged note is marked.
  - Row: marked live notes show the `claude` icon right of the title, before the type icon; aria-label `For Claude`.
  - Settings → section heading `Claude`, shown only while sync is on: **Connect** shows the code from `pairClaude()` in large monospace with the server's `/mcp` URL beneath (both copyable), hidden again after 10 minutes; **Disconnect** calls `disconnectClaude()`. No other text.
- [ ] **Step 1: Write failing tests**: `bubbleActs.test.ts` order becomes `['unsnooze','pin','claude','archive','trash']` for an unmarked live note and shows `unclaude` for marked ones. `e2e/claude.spec.ts`: `For Claude marks the row and drag offers Not for Claude`; `Settings Connect shows a code` (against the sync e2e server).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `npx vitest run src/lib/ui` and `npx playwright test e2e/claude.spec.ts` (dev e2e port 4176) → PASS.
- [ ] **Step 5:** Commit `ui: for claude`.

### Task 7: End-to-end through the real server

**Files:**
- Test: `app/e2e/sync/claude.spec.ts` (runs under `npm run test:sync`, port 4175, local wrangler)

- [ ] **Step 1: Write the test** `mark, Claude replies, the note shows it`: mark a rich note with an image For Claude; poll the local server until `listWaiting` has it and its image exists; call the MCP `finish` tool directly over HTTP with a test OAuth token (minted the same way as Task 2's tests); trigger a sync; the note shows `Claude: …`, is archived and no longer marked; the server copy and image are gone.
- [ ] **Step 2:** `cd app && npm run test:sync` → the new test passes with the existing 15.
- [ ] **Step 3:** Full suite: `npx prettier --check .`, `npm run check`, `npx vitest run`, `npx playwright test`, `cd ../server && npm test` → all pass.
- [ ] **Step 4:** Commit `e2e: claude round trip`.

### Task 8: Go live (controller only, with Vivian)

Each step needs Vivian's go in the session.
- [ ] Create the KV namespace (`cd server && npx wrangler kv namespace create OAUTH_KV`), put its id in `wrangler.jsonc`, commit `server: oauth kv`.
- [ ] Apply migration remotely (`npm run db:migrate -- --remote`) and `npm run deploy` in `server/`.
- [ ] Release the app (version bump, `npm run deploy` in `app/`, push, tag) as usual.
- [ ] Vivian: Settings → Claude → Connect; in Claude → Settings → Connectors → Add custom connector with `https://notes-sync.notes-sync-server.workers.dev/mcp`; enter the code.
- [ ] Smoke test together: mark a note, ask Claude to check notes, see the reply arrive.
