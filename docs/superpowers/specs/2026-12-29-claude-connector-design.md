# Claude connector — design

Amends `docs/superpowers/specs/2026-12-05-notes-app-design.md` (the main spec) where they differ. Roadmap item 6 in `docs/superpowers/plans/2026-12-07-core-app.md`.

## Intent

Vivian wants to hand a note to Claude — "Claude, go take care of this" — and have Claude do the work, using Vivian's other Claude connectors (Calendar, Gmail, Drive…), then report back in the note. Claude can also save new notes when asked ("put this in my notes"). It has to work from claude.ai, Claude desktop and the Claude phone app, not only on one computer: Vivian chose a **full (remote) connector** over a local one.

## Goals

- Mark any note **For Claude** on desktop or phone: plain, rich or board.
- Claude, connected once, sees the notes waiting for it, reads them (images included; a board as a picture plus its text), and can: reply in the note, finish it (archive), snooze it, and save brand-new notes.
- Everything not marked stays end-to-end encrypted exactly as today.

## Non-goals

- Claude searching or reading notes that were not marked.
- Claude rewriting a note's own text, changing tags, or touching anything but marked notes and the notes it creates. (Vivian chose the "medium" level; "wide" was declined.)
- Claude editing a board's existing shapes. It can only add its reply as a new sticky note.
- Notifications when Claude replies (roadmap item 8 covers notifications generally).

## Anti-goals

- Weakening encryption for notes Vivian didn't hand over. The server must never get the passphrase or the encryption key.
- Claude changing a note in a way Vivian can't see or undo. Every Claude change lands through the normal edit path, so History and Undo work.
- Repeated sign-ins. Connect once; it stays connected until disconnected.

## Constraints

- The sync server (`server/`, a Cloudflare Worker with D1 and R2) only stores ciphertext today; the app encrypts with a key derived from the passphrase (`app/src/lib/sync/crypto.ts`). The server can never decrypt.
- Claude custom connectors are remote MCP servers over HTTPS with OAuth sign-in. Claude keeps a refresh token, so sign-in happens once per Claude account (once more for Claude Code).
- Existing UI rules hold: no counts, no explanatory text, tags read via the tree helpers.
- Nothing remote (deploy, new Cloudflare resources such as a KV namespace, connector registration) without Vivian's go.

## Approaches considered

- **A. Readable copies of marked notes only — chosen.** Marking a note makes the app upload a second, readable copy of just that note. Claude's actions come back through the server as a queue; the app applies them to the real encrypted note. Cost, accepted by Vivian: a marked note is readable on the Cloudflare server while it is marked.
- **B. Give the server the key.** Claude could read and search everything; ends end-to-end encryption for all notes. Declined.
- **C. Local connector on the computer.** Nothing readable on the server, but only works in Claude Code / Claude desktop on that machine, not on the phone or claude.ai. Declined.

## How it works

### Marking (app)

- **For Claude** is a note action: in the desktop note bar's ⋯ menu, the phone ⋯ menu, and a **Claude** drag target among the bubbles (`bubbleActs.ts`), shown when some dragged note is unmarked. Marked notes offer **Not for Claude** instead.
- `forClaude: boolean` is a synced MetaField like `pinned` (`fieldTimes`, `merge.ts` META_FIELD_SET, `history.ts` META_KEYS; missing reads as false), so marking on the phone is seen on desktop.
- A marked note's row shows a small Claude mark (an icon at the right of the title line, beside the type icon). No text.
- While a note is marked, whichever device edits it re-uploads its readable copy after the normal save debounce, so Claude reads the current text, images and board. Unmarking, archiving, trashing or deleting the note removes the copy, its images and its board picture.
- On desktop, marking also offers to open Claude with a ready message via `claude://claude.ai/new?q=` ("Take care of my note “<title>”"), the deep link documented for Claude desktop. It prefills and does not send. On the phone Vivian opens Claude and says "check my notes" (no documented phone link for claude.ai chats). Whether marking opens Claude every time or only via a separate "Ask Claude" item is left to the builder; propose one in the plan.

### The readable copy (server)

- A new D1 table `claude_notes`: `note_id` (primary key), `title`, `kind` (`plain | rich | board`), `body` (Markdown: rich text converted with the app's existing Markdown serializer, plain text as is), `tags` (the note's tag names, flattened paths like `home/garden`, for context only), `updated_at`.
- Written by the app with the existing sync token: `PUT /v1/claude/notes/:id`, `DELETE /v1/claude/notes/:id`.
- **Images** (Vivian's call: included). The note's images are uploaded as readable copies to R2 under a separate `claude/<note_id>/` prefix, apart from the encrypted image store, and listed on the `claude_notes` row (`images`: names in body order). The body's Markdown refers to each by name where it sits. The app downscales each copy before upload so its long side is at most 1568 px (larger gains Claude nothing) and sends JPEG or PNG as fits. Removing the copy deletes the prefix.
- **Boards** (Vivian's call: included). A board's copy is a picture of the whole board, exported with tldraw's own image export (`editor.toImage`, PNG, same 1568 px cap, its own images and drawings included), plus its text: every shape's text, top to bottom then left to right, as Markdown lines in `body`. `kind` on the row says `board` so tools can say so. The picture is re-exported on the same debounce as text edits; exporting needs the board loaded, so a device refreshes it when the board was edited there.

### Claude's actions (server → app)

- A D1 table `claude_inbox`: `id`, `kind` (`reply | finish | snooze | create`), `note_id` (null for create), `payload` (JSON), `created_at`.
- The app reads it on every sync, applies each item as an ordinary local edit, then acknowledges and the server deletes it. **Exactly one device applies each item** (Claude's call): a device claims items before applying (`POST /v1/claude/inbox/claim` returns the items it now holds, with a lease of a few minutes); a second device gets none of them; an unacked item whose lease runs out can be claimed again. Acks go to `POST /v1/claude/inbox/ack`. The applying device also records applied inbox ids locally and skips repeats, for the rare lease expiry mid-apply.
- Applying:
  - **reply:** appends to the note's body a new paragraph block starting "Claude: " followed by the text (plain notes: a blank line, then the same). **On a board** the reply is a new sticky note with the same text, placed below the lowest shape, lined up with the leftmost, a gap of one sticky height (Claude's call: it never covers anything, and it's where you'd look last). It counts as an edit (History, sync, resets the snooze ladder like any edit).
  - **finish:** optional reply as above, then archive the note and unmark it.
  - **snooze:** optional reply, then snooze until the given date at 09:00 local (it does not move the ladder step), and unmark it (Claude's call: the task is handed back to Vivian; Claude can't see it until re-marked).
  - **create:** a new plain-text note with the given title and body, unmarked, untagged, arriving in the list like any new note (Claude's call: tag names on the server are encrypted, so Claude can't reliably pick tags).
- **A note taken back keeps the reply, drops the rest** (Vivian's call). If, when a device applies a finish or snooze, the note is no longer marked, is no longer live (archived, trashed or restored since), or was edited by Vivian after Claude queued the action, the reply still lands but the archive or snooze is skipped. A note deleted for good drops everything for it.
- Claude's view must reflect queued actions at once: a note with a queued finish or snooze is not listed as waiting, even before a device applies it.
- If no device is open, actions wait on the server until one is. That's acceptable.

### The connector (server)

- The Worker serves a remote MCP endpoint (Streamable HTTP) at `/mcp`. Cloudflare's `@cloudflare/workers-oauth-provider` (or an equivalent) handles OAuth; it needs a KV namespace (remote resource: Vivian's go).
- **Sign-in:** in Settings, a new **Claude** section with **Connect**, which shows a short one-time code (valid 10 minutes, single use), and **Disconnect**. The app gets the code from `POST /v1/claude/pair` using the sync token. Claude's sign-in page (served by the Worker) asks for that code; on success the Worker issues OAuth access and refresh tokens. Disconnect revokes all of them; Claude then has to sign in again.
- The sync token and the OAuth tokens are separate: Claude's tokens can only reach the `/mcp` tools, never `/v1/pull`, `/v1/push` or the ciphertext.
- **Tools** (names and exact shapes left to the builder, but this set):
  - `list_waiting` — marked notes not already finished/snoozed in the queue: id, title, tags, updated time.
  - `read_note(id)` — title, tags, kind, body, then its images (or the board picture) as image content.
  - `reply(id, text)`
  - `finish(id, reply?)`
  - `snooze(id, until_date, reply?)`
  - `save_note(title, body)`
- Tool descriptions tell Claude to reply with what it did, briefly, and to finish a task only when it's actually done.

## Open, left to the builder

- Markdown conversion details for rich text (lists, headings, links) and the reverse for replies (replies are plain text; rich notes get a plain paragraph).
- The OAuth library choice and token lifetimes (refresh tokens long-lived, access tokens short).
- Rate limits and size caps on the inbox (a note body and a reply each capped, e.g. 100 kB).
- Exact icons for the Claude mark and drag target.
- Tests: server tests for pairing, token scope (an OAuth token on `/v1/pull` gets 401), inbox ordering and ack; app tests for applying each inbox kind (board replies included), idempotency, image and board-picture upload, copy refresh on edit and removal on unmark/archive/trash; an e2e for mark → copy exists → simulated reply appears in the note.

## Calls made while writing (Claude's, for Vivian to check)

- Images and board pictures are downscaled to 1568 px on the long side before they're sent.
- Claude's replies are appended as a paragraph starting "Claude: "; on a board, as a sticky note below everything else.
- Snooze and finish both unmark the note.
- Notes Claude creates arrive untagged and unmarked.
- Marked notes show a small Claude icon on their row.
- Each Claude action is claimed by one device before it's applied, so a reply never lands twice.
