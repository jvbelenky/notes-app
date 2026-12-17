# Usability Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Now with Keep, make snoozes short and visibly receding, give titles a real title look, and make leaving/finishing a note and naming a tag on the phone one obvious tap.

**Architecture:** The lifecycle rules stay pure functions in `model/lifecycle.ts` (Keep, snooze-at, "snoozed until", back labels, the Later split, the one-time Now conversion); `AppState` applies them; Svelte components only read them. "Kept" is stored as the existing `triage: 'now'` value with `triageDue` set to the next morning, so no schema change and older clients keep working.

**Tech Stack:** SvelteKit SPA (Svelte 5 runes), Vitest (unit + browser), Playwright (desktop + phone projects), Tauri 2 shell (no Rust changes).

**Spec:** `docs/superpowers/specs/2026-12-17-usability-pass-design.md` (amends `docs/superpowers/specs/2026-12-05-notes-app-design.md`). Mockups: https://claude.ai/artifact/WRRKSZ75Xoj2so8xGRPFdK, list variant A.

## Global Constraints

- No counts anywhere in the UI except the ⋯ word/character count. No explanatory text (no hints, legends, "tap to…"). "back Fri" is information and is allowed.
- A setting is either freely editable or doesn't exist.
- Tags are read only via the tree helpers (no raw `.parent`/`.group`), colours via `shownColor`, and `app.tags` is never mutated in place.
- Organising changes (Keep, snooze, conversion) never touch `editedAt`.
- "Next morning" is 09:00 local on the next calendar day (the existing `at9` rule).
- Later threshold: a snooze returning **more than** 7 days from now (exactly 7 days stays in the main list).
- Faded rows: snoozed ≈ 0.5 opacity; Later rows ≈ 0.45.
- Title: weight 700, ~32 px desktop / ~30 px phone, no border, grey placeholder "Untitled".
- Done controls: a checkmark only, `aria-label="Done"`, no visible word.
- Commits: laconic lowercase messages, no trailers. Never use or stop port 4173; e2e dev 4176, test:prod 4174, sync 4175.

## Review Focus

1. A kept note whose next morning passes while the app stays open must enter the stack without a reload (the list's minute tick). → Task 1 test `kept note is due at the next morning, not before`, Task 4 e2e `a kept note comes back the next morning`.
2. The Now conversion must run once: a note converted on one device and synced to another must not be pushed forward again. → Task 1 test `convertNow leaves converted and kept notes alone`.
3. Search and tag filters with snoozed notes: matches show faded in place, never in a Later group. → Task 4 e2e `search shows snoozed matches faded in place`.
4. ✓ on the phone right after typing (inside the save debounce) must keep the typing. → Task 6 e2e `done keeps typing made just before it`.
5. Back labels across a year end: a return next year shows the year. → Task 1 test `backLabel` cases.

---

### Task 1: Lifecycle rules for Keep, snooze, back labels and Later

**Files:**
- Modify: `app/src/lib/model/lifecycle.ts`
- Modify: `app/src/lib/ui/noteActions.ts` (snooze presets)
- Test: `app/src/lib/model/lifecycle.test.ts`, `app/src/lib/ui/noteActions.test.ts`

**Interfaces:**
- Produces (lifecycle.ts):
  - `morningAfter(now: number): number` — 09:00 local, next calendar day.
  - `answerKeep(n: Note, now: number): Partial<Note>` → `{ triage: 'now', triageDue: morningAfter(now) }`.
  - `answerSnooze(n: Note, at: number): Partial<Note>` → `{ triage: 'on', triageDue: at }` (ladder gone; `snoozeStep` never written).
  - `dueAt(n)`: `'now'` now returns `n.triageDue`; `isDue` drops its `triage !== 'now'` exclusion.
  - `snoozedUntil(n: Note, now: number): number | null` — `triageDue` when live, `triage === 'on'` and `triageDue > now`; else null.
  - `backLabel(at: number, now: number): string` — `'today'` same day; `'tomorrow'` next day; short weekday (`'Fri'`) 2–6 days ahead; else `'Mar 1'`, with the year (`'Jan 3, 2028'`) when not this year.
  - `LATER_MS = 7 * DAY`; `splitLater(notes: Note[], now: number): { main: Note[]; later: Note[] }` — `later` = notes with `snoozedUntil(n, now)! - now > LATER_MS`, sorted soonest first; `main` = the rest in input order.
  - `convertNow(n: Note, now: number): Partial<Note> | null` — for `triage === 'now'` notes whose `(fieldTimes.triageDue ?? 0) < (fieldTimes.triage ?? 0)` (put in Now by the old answer, which never set `triageDue`): `{ triageDue: morningAfter(now) }`; otherwise null.
  - Remove `SNOOZE_LADDER_DAYS`, `LADDER_LABELS`, `ladderLabel`, `answerNow`.
- Produces (noteActions.ts): `type SnoozeKey = 'tomorrow' | 'weekend' | 'week' | 'month'`; `snoozePresets(now)` returns `{ key: SnoozeKey; label: string; at: number }[]` in the order Tomorrow, This weekend, Next week, In a month; `presetAt(key: SnoozeKey, now: number): number`. "This weekend" = the next Saturday strictly after today, 09:00.

- [ ] **Step 1: Write the failing tests** (fixed local `now`, e.g. Thu 2026-12-17 15:00):
  - `answerKeep` sets `triage: 'now'` and `triageDue` = Fri 18 09:00; `kept note is due at the next morning, not before` (`isDue` false at 08:59, true at 09:00).
  - `answerSnooze(n, at)` sets exactly `{ triage: 'on', triageDue: at }`.
  - `snoozedUntil`: null for kept, new, archived, and `on` notes already due.
  - `backLabel`: same day → `'today'`; Fri 18 → `'tomorrow'`; Tue 22 → `'Tue'`; Thu 24 → `'Dec 24'`; 2027-01-03 → `'Jan 3, 2027'`.
  - `splitLater`: a snooze at exactly now+7 days stays in `main`; now+7 days+1 ms goes to `later`; `later` sorted by return; `main` order untouched.
  - `convertNow leaves converted and kept notes alone`: an old Now note (fieldTimes.triage 5, triageDue 0) converts; applying the patch with fieldTimes.triageDue stamped later then returns null; a note from `answerKeep` (both stamped equal) returns null.
  - `snoozePresets` on Thu: keys in order, weekend = Sat 19 09:00; on Sat: weekend = Sat 26.
- [ ] **Step 2:** `npx vitest run src/lib/model/lifecycle.test.ts src/lib/ui/noteActions.test.ts` → FAIL.
- [ ] **Step 3:** Implement the interfaces above. Move `at9` next to `morningAfter` if both files need it (export it from lifecycle.ts).
- [ ] **Step 4:** Run again → PASS. `npm run check` will fail in callers of removed names; that's Task 2's job, so only these test files must pass here.
- [ ] **Step 5: Commit** `git commit -m "lifecycle: keep, short snoozes, back labels"`

### Task 2: App state, triage answers and row swipes use Keep

**Files:**
- Modify: `app/src/lib/state/app.svelte.ts`, `app/src/lib/gestures/cardDrag.ts`, `app/src/lib/gestures/swipe.ts`, `app/src/lib/model/rowActions.ts`, `app/src/lib/ui/Triage.svelte`, `app/src/lib/ui/TriageCard.svelte`, `app/src/lib/db/boot.ts` (`bootApp`, where notes load)
- Test: `app/src/lib/state/*.test.ts` (existing AppState tests), `app/src/lib/model/rowActions.test.ts`, `app/e2e/triage.spec.ts`, `app/e2e/swipe.spec.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces: `Answer` with `'keep'` in place of `'now'`; `app.answer(id, 'keep')` (toast "Kept"); `app.answer(id, 'snooze')` snoozes to `presetAt(app.ui.snoozeLength, now)` (toast `Snoozed · tomorrow`, the preset label lower-cased); `UiState.snoozeLength: SnoozeKey` (default `'tomorrow'`, persisted like other UI keys); `FATE.r = { answer: 'keep', label: 'Keep', color: 'var(--t-orange)', icon: 'check' }`; row action `keep` replaces `now` (right swipe in Notes); the "Now row" actions are gone.
- On load, every note gets `convertNow` applied as one organising change with no toast and no undo entry.

- [ ] **Step 1: Write the failing tests:** AppState: `answer keep sets next morning`, `answer snooze uses the remembered length` (set `snoozeLength: 'week'` → Monday 09:00), `load converts old Now notes once`. rowActions: a kept note's right action is `keep`. e2e triage: swiping right shows the "Keep" stamp and the card leaves; the snooze stamp reads "Snooze · tomorrow". e2e swipe: right swipe on a list row says "Keep".
- [ ] **Step 2:** Run them → FAIL.
- [ ] **Step 3:** Implement; replace every remaining `'now'` answer/`ladderLabel` use (`grep -rn "'now'\|ladderLabel\|answerNow" src`). `triage: 'now'` as a stored value stays. Triage desktop buttons read Snooze, Let go, Skip, Tag, Keep.
- [ ] **Step 4:** `npx vitest run`, `npm run check`, `npx playwright test e2e/triage.spec.ts e2e/swipe.spec.ts` → PASS.
- [ ] **Step 5: Commit** `git commit -m "triage: keep replaces now"`

### Task 3: Choosing the snooze length

**Files:**
- Modify: `app/src/lib/ui/Triage.svelte`, `app/src/lib/ui/NoteMenu.svelte`
- Create: `app/src/lib/ui/SnoozePicker.svelte`
- Test: `app/e2e/triage.spec.ts`, `app/e2e/note.spec.ts`

**Interfaces:**
- Consumes: `snoozePresets`, `snoozeAt`, `UiState.snoozeLength`, `app.snoozeUntil(id, at)`.
- Produces: `SnoozePicker` (`{ onpick: (key: SnoozeKey) => void; ondate: (at: number) => void; onclose: () => void }`) listing the four presets with their dates, plus "Pick a date…" (native date input, `snoozeAt` rules). A popover on desktop (existing `popover` helper), a bottom sheet on the phone.
- Desktop: the Snooze button shows the current length under its word with ▾; the ▾ opens the picker. Phone: a "Snooze · tomorrow ▾" button beside Skip under the card opens it. Picking a preset sets `snoozeLength` and answers nothing. Picking a date snoozes the top card to that date and leaves `snoozeLength` alone.
- The ⋯ menu's "Snooze until…" shows the same four presets (it already reads `snoozePresets`).

- [ ] **Step 1: Write the failing e2e tests:** desktop: open ▾, pick "Next week", the button reads "next week", ← snoozes the card to next Monday (read the note's `triageDue` from IndexedDB, as `e2e-prod/smoke.spec.ts` does); phone: the control beside Skip opens the sheet, "This weekend" updates its label; picking a date snoozes the top card to that date and the label stays; ⋯ menu lists "This weekend".
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS; `npm run check`.
- [ ] **Step 5: Commit** `git commit -m "snooze: pick how long"`

### Task 4: The list: no Now box, snoozed notes recede

**Files:**
- Modify: `app/src/lib/ui/NoteList.svelte`, `app/src/lib/ui/NoteRow.svelte`, `app/src/lib/ui/ProjectBlob.svelte`, `app/src/lib/ui/NoteBar.svelte`
- Delete: `app/src/lib/ui/NowBox.svelte`
- Test: `app/e2e/list.spec.ts`

**Interfaces:**
- Consumes: `snoozedUntil`, `backLabel`, `splitLater`.
- Rows of snoozed live notes carry `data-snoozed` and fade (0.5); they show a clock and `backLabel(...)` beside the tag pills (compact rows: at the right end). Unfiltered Recent in Notes renders `splitLater(...).main`, then a "Later" heading and `later` rows (`data-later`, 0.45). Projects view, Archive, Trash, search and tag filters: no Later group; snoozed rows fade in place. NoteRow's `'now' in dataset` logic goes. NoteBar meta: `· back Fri` for a snoozed note (via `backLabel`); `· in Now` goes.

- [ ] **Step 1: Write the failing e2e tests** (seed notes with the dev hook `__seed`): no element with text "Now" heading the list; a note snoozed to tomorrow sits in last-edit order with `data-snoozed` and "back tomorrow"; one snoozed 10 days out is under "Later" after all others; two Later notes ordered by return; `search shows snoozed matches faded in place`; a kept note is not faded; `a kept note comes back the next morning` (advance the clock with `page.clock` past 09:00, triage dot appears without reload); the note bar shows "· back tomorrow".
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npx playwright test e2e/list.spec.ts` and the full `npx vitest run` → PASS.
- [ ] **Step 5: Commit** `git commit -m "list: snoozed notes recede"`

### Task 5: Titles look like titles

**Files:**
- Create: `app/src/lib/ui/NoteTitle.svelte`
- Modify: `app/src/lib/ui/NoteEditor.svelte`, `app/src/lib/ui/NoteBar.svelte`, `app/src/lib/ui/TriageEditor.svelte`
- Test: `app/e2e/note.spec.ts`, existing specs that use `[data-title]`

**Interfaces:**
- `NoteTitle` (`{ note: Note; onenter: () => void }`): an `<input>` (or single-line textarea) keeping `aria-label="Title"` and `data-title`, placeholder "Untitled", 700 weight, ~32 px desktop / ~30 px phone, no border; writes via `app.editContent(id, { title })`; Enter calls `onenter`, which focuses the body through the existing editor handle. Sits at the top of the note page in `NoteEditor`, above plain/rich text and above the board canvas. The bordered title field leaves `NoteBar`. `TriageEditor`'s title takes the same style.

- [ ] **Step 1: Write the failing e2e test:** the title field is inside `[data-main] .pane` (not the note bar), has no border (`border-top-width` 0), font-weight 700, font-size ≥ 28 px, placeholder "Untitled"; Enter in it moves focus to the note body; renaming from the list still updates it.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement; then run the whole e2e suite, since many specs locate `[data-title]`; fix selectors only where they depended on it being in the note bar.
- [ ] **Step 4:** `npx playwright test` → PASS.
- [ ] **Step 5: Commit** `git commit -m "titles: a real title"`

### Task 6: Leaving and finishing a note on the phone

**Files:**
- Modify: `app/src/lib/ui/App.svelte` (the `.fab`), `app/src/lib/ui/NoteBar.svelte` (`.back`), `app/src/lib/ui/TriageEditor.svelte` (`.te-done`)
- Create: `app/src/lib/gestures/edgeBack.ts` (+ `edgeBack.test.ts`)
- Test: `app/e2e/layout.spec.ts` or a new `app/e2e/done.spec.ts`

**Interfaces:**
- Phone note screen (`phone.current && screen === 'note'`): the round + becomes a round ✓ (`aria-label="Done"`, check icon only, same corner, above the tab bar and above the keyboard) that awaits `app.flush()` and then sets `screen` to `'list'`. The phone list screen keeps the +. Desktop unchanged.
- `NoteBar` back control on the phone: chevron plus the word "Notes", ≥ 44 px tall.
- `edgeBack(el: HTMLElement, onback: () => void): () => void` — a touch that starts within 24 px of the left edge and travels ≥ 80 px right, more horizontal than vertical, calls `onback`; anything else is ignored. Attached to the phone note screen.
- `TriageEditor`'s Done becomes the same round ✓ (check only, `aria-label="Done"`), same behaviour.

- [ ] **Step 1: Write the failing tests:** unit: `edgeBack` fires for a 10 px start/100 px travel and not for a 60 px start or a vertical drag. e2e phone: the note screen has a button named "Done" and no "New note"; `done keeps typing made just before it` (type, tap ✓ at once, the list row shows the text); an edge swipe returns to the list; the list still has "New note"; desktop still has "New note" and no "Done".
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `git commit -m "phone: done and back are obvious"`

### Task 7: Naming tags

**Files:**
- Modify: `app/src/lib/ui/TagSheet.svelte`, `app/src/lib/ui/TagCanvas.svelte` (and `TagInspector.svelte` if the sheet lives there)
- Test: `app/e2e/tags.spec.ts`

**Interfaces:**
- Phone `TagSheet`: a ✓ button (`aria-label="Done"`, check only) right of the name field, doing what Enter does (`commit()`).
- Desktop bug: the name field's `onblur` → `finish(id, value, true)` discards a fresh nameless tag. Leaving the field for a control inside the same tag's panel (swatches, custom colour, place chips) must not finish it: skip when `e.relatedTarget` is inside that panel. Closing the panel or selecting another tag with the name still empty still takes the tag back.

- [ ] **Step 1: Write the failing e2e tests:** desktop: "+ Tag", click a swatch before typing → the new tag still exists and the name field is still offered; type a name, Enter → tag saved in that colour; "+ Tag" then click empty canvas → the tag is gone. Phone: new tag, type a name, tap Done → saved.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `git commit -m "tags: done button, colour before name"`

### Task 8: Ship it (controller, with Vivian)

No subagent. Token sourced from `~/.cloudflare-token`, never printed; wrangler only from `server/` or with `--prefix ../server`.

- [ ] **Step 1:** Full suites: `npx vitest run`, `npm run check`, `npx prettier --check .`, `npx playwright test`, `npm run test:prod`, `npm run test:sync` (`app/`); `npx vitest run` (`server/`).
- [ ] **Step 2:** Add a one-line pointer at the top of the main spec's Triage section to the usability-pass spec (as nested tags did). Commit `docs: point to usability pass`.
- [ ] **Step 3:** With Vivian's go: merge to main, `npm run deploy` (`app/`), bump to `0.3.0` (`package.json`, `package-lock.json` ×2, `Cargo.toml`, `Cargo.lock` `name = "notes"` entry), commit `v0.3.0`, tag, push, watch the release run.
- [ ] **Step 4:** Hand checks with Vivian: Keep and the next-morning return; snooze picker on phone and desktop; the faded list and Later; the title; ✓ and edge swipe on the phone; colour-before-name on desktop.
