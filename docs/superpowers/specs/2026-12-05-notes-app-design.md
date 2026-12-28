# Notes App — Design

Date: 2026-12-05 · Status: approved by Vivian, 2026-12-07

## Intent

A personal, single-user notes app for Vivian, running on a Windows desktop and an Android phone, kept in sync. Primary job: **paste fairly transient text, edit it, send it somewhere else.** Long-term knowledge storage is secondary.

It should feel like Windows Snipping Tool: click the pinned taskbar icon, it's there instantly. "Notion/Evernote, but very dressed down and super fast."

## Goals

- Instant open from the Windows taskbar; instant note switching; zero typing lag.
- Sync between desktop and phone without the user thinking about it; full offline use on both.
- Clean, simple UI: chronological inbox-style list on the left, current note in the main pane.
- Three note types, each note in the lightest format that fits its content:
  - **Plain text** (default)
  - **Rich text** (occasional headings; inline images)
  - **Whiteboard** (tldraw-style canvas)
- A lifecycle that keeps only what still needs you in view: every note passes through **triage**, which sends it to **Now**, snoozes it, or lets it go to the **Archive**. The Archive is the searchable library of everything else.

## Non-goals (for now)

- Multi-user, sharing, collaboration, real-time co-editing.
- iOS, macOS, Linux desktop builds.
- Search beyond a simple filter of the list (see "Left to the builder").
- Templates, databases, blocks, AI, backlinks: anything that makes it Notion.

## Anti-goals (failure even if it "works")

- Any perceptible lag opening the app, switching notes, or typing.
- Plain notes paying the cost of heavy editors (tldraw must never load for a non-whiteboard note).
- Sync that blocks the UI or ever shows a spinner before a note can be edited.
- Feature creep in the UI: more chrome than a list, a note, and a few small controls.

## Constraints

- Windows desktop (Vivian's dev environment is WSL2; the Windows app must build for Windows).
- Android phone.
- Single user; one person, two devices.
- Free or near-free to run; nothing to babysit.
- tldraw licensing (current as of 2026-12): production use needs a license key; a free **hobby license** (non-commercial, reviewed on request, keeps the "made with tldraw" watermark) fits a personal app. Without a key the editor stops rendering after ~5 s in production. Keys are bound to allowed hosts, so the host the Tauri webview and PWA run on must be covered by the key.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (picked)** | One SvelteKit codebase. Windows: Tauri v2 shell (WebView2, ~10 MB) that stays resident after close so the taskbar click shows it instantly. Android: installed PWA with share target. | Two packaging targets, one app. Best "instant" feel on Windows. |
| B | PWA on both (installed from Edge on Windows). | Least work, but ~1 s cold start when Edge isn't running. Misses the Snipping Tool feel. |
| C | Native apps: C#/WinUI + Kotlin. | Marginally faster, two codebases, tldraw harder. Dropped. |

Vivian picked **A**, with **Cloudflare** for sync. SvelteKit was chosen because Vivian already uses it (illuminate-v2) and it produces small, fast bundles.

## Decided design

### Architecture

- **Local-first.** Each device stores all notes in IndexedDB. The UI reads and writes only local storage, and sync runs in the background.
- **Frontend:** SvelteKit as a static SPA (adapter-static), shared by both targets.
- **Windows shell:** Tauri v2. Pinned to the taskbar like a normal program. Closing the window hides it instead of quitting, so the next click is instant. It optionally launches at login, hidden.
- **Android:** installable PWA with a service worker for offline use and a Web Share Target so text can be shared *into* the app. Sharing *out* uses the Web Share API.
- **Sync backend:** Cloudflare Worker + D1 (note rows) + R2 (image blobs). The server only stores and relays; it never sees note contents (see Encryption).

### Sync model

- **Content** (text/board, title, type) is last-write-wins keyed on `edited_at`; **metadata** fields merge one by one, newest change wins per field (see "Calls made after review"), **with conflict copies so nothing is lost silently** (see Version history). Acceptable because it's one user on two devices, and concurrent edits to the same note are rare.
- Each note carries a `rev` counter, incremented by the server on every accepted write. A client pushes the `rev` its edit was based on. If the server's `rev` is newer, both devices edited the note since they last agreed: the newer edit wins as usual, and the other one is kept as a version marked `conflict`.
- Each note row holds: `id` (UUID made on the client), `type` (`plain | rich | whiteboard`), `content`, `title` (optional user-set name; empty means the list shows the note's first characters), `created_at`, `edited_at` (last content edit), a change time per metadata field, `tags` (tag ids), `archived` (bool), `order` (sort key for manual ordering), `triage` (`new | on | now`: never answered / snoozed / in Now), `triage_due` (when a snoozed note comes back; a new note is due 3 hours after `edited_at`, computed), `snooze_step` (0 to 6), `trashed_at` (time it went to the Trash, or empty), `rev` (server revision counter), `deleted` (tombstone). A tags table syncs the same way: `id`, `name`, `color`, `parent` (id of its supercategory, or empty), `group` (bool: this tag is a supercategory), `order` (position in the Projects list), `x`/`y` (position on the tag canvas).
- Clients push changed notes and pull everything since their last sync cursor. Sync runs on app focus, after edits (debounced), and periodically while the app is open.
- Images are uploaded to R2 by content hash, and notes reference them by URL/hash. They're cached locally for offline use.

### Version history

- **Snapshots:** a note's previous content is saved as a version when you pause typing (about a minute) or leave the note, at most one every few minutes per note. Conversions between note types and conflict losers are always saved.
- **Stored on the server** in a `versions` table (`note_id`, `rev`, `created_at`, `kind`: `auto | conversion | conflict`, encrypted content), so history survives losing a device and is visible on both. Images aren't copied; versions reference the same content-hashed images.
- **Retention:** 30 days or 50 versions per note, whichever keeps more; conflict copies are kept until you dismiss them. Storage is negligible against D1's free tier.
- **UI:**
  - A **History** entry in the note's menu opens a side panel listing versions by time, with a preview and **Restore**. Restoring is itself a new edit, so it can be undone.
  - When a conflict copy exists, the note shows a one-line banner, "Edited on two devices", with **Compare** (open that version) and **Dismiss**.

### Encryption

- **End-to-end:** note content, titles, tags (names, colors, structure), version contents and images are encrypted on the device before upload. The server sees only ids, timestamps, `rev`, sizes and tombstones.
- **One passphrase, two keys:** the passphrase you type once per device (already needed to set up sync) is stretched with a slow key-derivation function, then split into two independent keys: one to authenticate to the Worker, one to encrypt. The encryption key never leaves the device; it's stored as a non-extractable WebCrypto key (IndexedDB on Android, the same in the Tauri webview).
- **Cipher:** AES-GCM via WebCrypto, a fresh random nonce per write. Image dedupe uses a keyed hash, so equal images aren't visible as equal to the server.
- **The trade-off, accepted:** forget the passphrase and the server copy is unreadable; there's no reset. Local copies on each device are unaffected, and the Markdown export is the backup for this case.
- **No separate lock for sensitive notes:** with everything encrypted, a per-note lock isn't needed.

### Note types & auto-promotion

- New notes are **plain**: a bare `<textarea>`-class editor, as light as possible.
- **Plain → rich** happens automatically when an image is pasted, or when a line starts with `# ` (heading).
- **Rich → whiteboard** happens automatically when the user starts dragging an image/element freely (rather than as inline reordering).
- Automatic promotion only goes upward. **Ctrl+Z undoes a promotion.**
- **Manual conversion in either direction, one click:** a Plain / Rich / Board switch in the note's top bar.
  - Upgrading never loses anything. Plain → rich turns lines into paragraphs and `# ` lines into headings. → board puts the text in one text box, and each image becomes an image shape.
  - Downgrading keeps everything that can be expressed in the lighter type:
    - rich → plain writes Markdown-style text: `#` headings, `- ` / `1. ` lists, `> ` quotes, code blocks as-is, `---` dividers, footnotes as `[n]` markers with the notes listed at the end.
    - board → rich/plain turns text boxes into text, in reading order (top-to-bottom, then left-to-right). Images are kept when going to rich.
  - **If a downgrade would lose something** (images, inline formatting, drawings/arrows, positions on the board), an inline banner names exactly what will be dropped, with Convert / Cancel buttons.
  - If nothing would be lost, the conversion happens immediately.
  - Every conversion shows an **Undo** toast that restores the exact previous version.
  - **Splitting a card:** on a board, a text card with several lines has a scissors button. It splits the card into one card per heading section (or per line when there are no headings), laid out in a grid.
- **Rich-text toolbar (Substack-style):** sits flush under the note bar and stays in view while scrolling. It has a text-style menu (Normal, Heading 1–3, Code block); bold, italic, strikethrough and inline code; link (Ctrl+K), image and **footnote**; quote, bulleted list, numbered list and divider; undo/redo at the far right. Each button shows when it's active for the current selection.
- **Footnotes:** inserting one puts a numbered marker at the cursor and a matching entry in a list at the bottom of the note. Numbers stay in order as footnotes are added or removed. Clicking a marker jumps to its footnote.
- tldraw is a React component embedded in the Svelte app and **lazy-loaded only when a whiteboard note is opened.** The rich-text editor is also lazy-loaded.

### Lifecycle / Archive

- **The rule: a note stays out of the Archive only while it's still waiting on something from you.** That means it's new and not yet triaged, it's in Now, or it's snoozed. Everything else is in the Archive. There is no Persist flag and no automatic expiry: nothing archives itself, and nothing in the notes list fades or counts down. (The Trash's "gone in N days" is the one countdown, and it's deliberate.) (Vivian's call, replacing the earlier Persist + 30-day design: triage now does the job Persist did.)
- **Tags only organize.** Tagging or untagging never changes whether a note is live, archived or in triage.
- **The Archive is the library, not a bin.** Reference notes (the cabin wifi, a roadmap) live there once you've let them go. It's never auto-purged, and it's searched along with everything else (see UI: search reaches into the Archive).
- **The tag menu** sits at the right end of the note bar and is wide (about 300 px). Its first entry is the default, **Stream** (a grey bubble; picking it clears all tags), and an untagged note's tag button shows that grey Stream bubble. It then lists tags grouped under their supercategory, makes new tags with a palette color or any custom color, opens "Edit tags", and ends with "Move to Archive" / "Restore from Archive".
- **Archiving by hand** sets `archived = true`. It's available from:
  - an archive-box icon on a list row (shown on hover)
  - dragging a row onto Archive at the bottom of the list
  - Ctrl+E or Ctrl+D
  - the tag menu
  - triage (Let go) and the Now list (Done)
  - swiping a row left in the list (phone)

  Each shows a toast with Undo. Archiving the open note jumps to the next one. In the Archive view, the same icon and drop target restore notes.
- **Archiving never touches a note's tags.** An archived note keeps its projects, and the Archive has the same Recent | Projects switch as the main list: Recent is one list by last edit, Projects groups archived notes into their project blobs (and a Stream blob for untagged ones), showing only projects that have archived notes. Inside the Archive nothing can be reordered or filed; dragging a row onto "Notes" at the bottom restores it. A restored note goes straight back into its project.
- **Editing an archived note keeps it in the Archive** (Claude's call: updating a reference, like a changed password, shouldn't put it back on your plate). Restoring is the explicit way back (swipe right, the restore icon or Ctrl+E), and a restored note goes straight into the triage stack.
- **Swiping rows, right in the list** (Vivian's call, replacing a separate Archive stack, which felt awkward). On the phone, swipe a note row sideways to answer it without opening anything. The row fills with the answer's color and names it ("Archive", "Now"…) as you swipe, with a light tick once letting go would count. Releasing early snaps it back. Every answer has Undo.

  | Where | Swipe ← | Swipe → |
  |---|---|---|
  | Notes (Stream, projects, Recent, search) | Archive | Now |
  | A Now row | Done (archives it) | Snooze (back into the stack later; Claude's call) |
  | Archive (and archived search results) | Trash | Back: out of the Archive, straight into the triage stack |
  | Trash | Delete for good | Back to the Archive (Claude's call; Vivian didn't specify the Trash) |

  Colors: left is red everywhere. Right is orange for Now and Back, purple for a Now row's Snooze (matching Snooze in triage) and for the Trash's "back to the Archive".
- **Carry a note to the Tag zone for the tag bubbles.** Long-press still picks a note up to drag (reorder, file into a project, drop on Stream or the Archive tab), and letting go without moving still renames it. While a note is picked up, a large **Tag** zone (dashed blue, tag icon) slides in at the top of the screen. Carry the note into it and the floating tag bubbles open, with the note as a chip under the same finger, so you keep dragging straight into a bubble. On desktop there is no zone (Vivian's call): picking up a row opens the bubbles over the note pane at once, and the list beside them still takes its own drops (reorder, projects, Stream, the Archive tab). A picked group goes into the bubbles together. Along the bottom of the bubbles sit drop targets, **Unsnooze** (only for a snoozed note; same as triage's Keep), **Archive** and **Trash**, with no toast. In the bubbles a tag can be edited in place: "+ New" makes the tag with the note on it and opens a small editor (name, colors, Inside), right-click (long-press on the phone) opens it for any bubble, and a bubble dragged beside another reorders, into another nests. (Vivian's call: an earlier version used the long-press itself to open the bubbles, which cost the phone its drag-to-reorder.) Click-and-hold on a desktop row, without moving, also opens the bubbles.
- **The Trash is a recycling bin.** A **Trash** row sits at the end of the Archive list. Each note there shows "gone in N days". It can be put back into the Archive (it keeps its tags) or deleted for good right away, and there is an **Empty** button. Notes are deleted for good **30 days after they land in the Trash** (computed from `trashed_at`, like everything else here: no scheduled job). Deleting for good syncs as a tombstone and drops the note's versions and images. A note opened from the Trash shows a "Trash · gone in N days" pill.
  - Why 30 days and not "when storage runs low" (Claude's recommendation; Vivian was unsure): the Trash exists to catch mistakes, and you notice a mistake within days, not months. Text notes are tiny against D1's free storage, so a "when space runs out" rule would in practice mean never, and when it did fire it would delete old things at a moment you can't predict. If images ever push storage up, the app should warn and offer to empty the Trash rather than empty it quietly.

### Triage: getting notes back in front of you

> Now is replaced by Keep, snoozes are short and chosen, and snoozed notes recede: see `docs/superpowers/specs/2026-12-17-usability-pass-design.md`, which supersedes this section where they differ.

Why: once a note is sorted into a project, Vivian forgets it. Triage is the one place that brings notes back and asks what each one still needs. It's for blog-post stubs as much as small to-dos like answering an email, and it's also how quick scraps get cleared away.

- **What enters:** every note that isn't archived and isn't in Now. There is nothing to opt into.
- **First appearance: once a new note has been left alone for 3 hours** (no edits). Each edit restarts the wait. This keeps paste-edit-paste work from being interrupted by the stack asking about something made a minute ago; the next time the stack comes up, yesterday's scraps go to the Archive with one swipe each. (Vivian agreed on "after it's been left alone"; the 3 hours is Claude's call.)
- **The stack:** a **Triage** entry in the sidebar opens a card stack of the notes that are due, oldest due first. Each card shows the note's start, its project color, how long since it was last edited, and "new" if it has never been answered. Tapping a card steps into the note (see below). The entry shows a small dot when something is due, not a number (no counts anywhere).
- **Three answers per card, plus Tag and Skip:**

  | Answer | Phone | Desktop | What happens |
  |---|---|---|---|
  | Now ("yes, I'll follow up soon") | swipe → | → | Goes to the **Now** list at the top of the sidebar, always visible, until it's marked done or snoozed from there. |
  | Snooze ("not yet") | swipe ← | ← | Comes back later; each snooze in a row waits longer: 3 days → 1 week → 2 weeks → 1 month → 2 months → 4 months, then every 6 months. |
  | Let go ("archive, forget it") | swipe ↓ | ↓ | Archived now, with Undo. |
  | Tag | swipe ↑ | ↑ | Opens the tag bubbles (below). Not an answer: the card stays on top of the stack. |
  | Skip | Skip button | Space | Not now, this second. Goes to the back of the stack, stays due, and the snooze ladder doesn't move. |

  The directions follow dating apps: right means yes. There are buttons for all five as well, in the same left-to-right order as the gestures (Snooze, Let go, Skip, Tag, Now). There is no "done, keep it" answer: a note that's done and worth keeping is let go into the Archive, where it keeps its projects and stays searchable.
- **Tag bubbles: tagging by carrying the note into a project.** Swiping up past the line opens a space where every project floats as a colored bubble, gently bobbing; subprojects sit as smaller bubbles inside their supercategory's bubble. The card turns into a small chip riding just above your finger (so your thumb doesn't hide the target); the bubble under your finger swells, with a light tick, and letting go there tags the note: the bubble swallows the chip and the card comes back on top of the stack, now in that project's color. Letting go in open space changes nothing. A dashed **+ New** bubble takes a drop too and turns into a name field; Enter creates the project (next free palette color) and tags the note. Bubbles the note already belongs to show filled with a check.
  - **Tap mode:** the Tag button (or ↑ on desktop) opens the same bubbles without dragging. Tapping a bubble adds or removes that tag, and the space stays open for more, with the note shown at the bottom beside a **Done** button. Esc, ↑, Enter or a tap on empty space closes it.
  - **Tagging never answers the card.** It stays first in the stack, so the usual flow is: swipe up into a project, then swipe left, right or down.
  - With many projects (Claude's proposal, to settle when it comes up): bubbles shrink to fit, most recently used first, and the space scrolls.
- **On the phone triage sits above the tab bar, which never moves.** The Notes · Triage · Archive · Tags bar stays at the bottom on every screen (Vivian's call: the bar jumping or turning into answer buttons felt awkward), with Triage highlighted. The phone has no row of answer buttons: you answer by swiping. Under the card there's only a **Skip** button, since Skip has no swipe. The card fills the rest of the height. The desktop keeps its row of five buttons, each showing its key. Pull-to-refresh is disabled on this screen so a downward swipe can't reload the app.
- **The card shows its fate as you drag it, instead of written instructions.** As soon as a drag picks a direction, the card tints with that answer's color and a stamp grows in its middle: an icon, the answer and what it means ("Now", "Snooze · 2 months", "Let go", "Tag"). On desktop the matching answer button lights up too. The stamp fills in solid, with a light vibration, once letting go would count (for Tag, that's where the bubbles open); dragging back cancels it, and only a press that never moved counts as a tap. Each answer leaves differently: now slides off right, snooze off left, let go sinks and fades. Keys and buttons show the same stamp for a beat before the card leaves. Colors (Claude's call): now orange, snooze purple, let go red, tag blue.
- **The end of the stack** shows a check, "All clear" and a **Notes** button. Getting back to the notes takes one move: Enter, Space or any arrow key on desktop (Esc also works), or a swipe in any direction on the phone. The Notes tab is there too.
- **Stepping into a note from the stack:** tapping the card (Enter on desktop) grows it into an editor right there in triage, with the title and the note's text ready to type into. It doesn't leave triage for the normal note screen. A **Done** button sits at the bottom right (above the keyboard on the phone) and puts you back on the stack at the same card, now showing your edits. Esc or **Ctrl+S** does the same on desktop. Whiteboards show as boards: a small read-only board on the card, and the full board in the triage editor, where shapes can be moved like anywhere else. "‹ Notes" at the top left always goes to the notes list, editor or not. In the real app, Android's back gesture behaves like Done while editing and like "‹ Notes" on the stack (Claude's call).
- **The stack insists on itself on the phone:** while anything is due, opening the app, or coming back to it, lands on the stack instead of the list. The list then carries a loud black banner at the top ("Notes are waiting for you") until the stack is empty. The desktop shows the same banner but doesn't jump into triage on its own (Claude's call: on desktop you usually came to paste something).
- **Editing a note resets its snooze ladder** to the first step (Claude's call: working on it means it's alive again). It doesn't change when a snoozed note comes back.
- **The Now list** sits above Recent/Projects and is meant to be loud: an orange-outlined box headed with a lightning bolt and "NOW", holding rows in bold with an orange edge. Each row has **Done** (archives it) and **Snooze** (back into the stack later). Those buttons are desktop only (shown on hover). On the phone a Now row has no buttons at all (Vivian's call): swipe left for Done, right for Snooze. It is short by nature; if it grows past a handful, that's the signal, not something the app enforces.
- **Snooze from triage and the note-level Snooze are one thing:** both set when the note comes back. From triage it uses the ladder; from the note bar you pick a time. Either way the note comes back into the triage stack. The note bar shows "· snoozed, back in 2 weeks" (or "· in Now") after the date.

### UI

```
┌────────────────────────┬──────────────────────────────────────────────────┐
│ [search…]           <  │ ☰ [title    ] Dec 5  [¶|T|▦]  [docs ▾]             │
│ [Recent|Projects] [▭|≡]│ [Normal▾] B I S <> | 🔗 🖼 ¹ | ❝ • 1. ─   ↶ ↷  │
│ ▌Notes are waiting… ›  │──────────────────────────────────────────────────│
│ ╭ ⚡ NOW ────────────╮ │  (note content, focus ready)                     │
│ │ Email to Sam   ✓ ◷ │ │                                                  │
│ ╰────────────────────╯ │                                                  │
│ ╭ Stream ────────────╮ │                                                  │
│ │ ssh -L 8000:local… │ │                                                  │
│ ╰────────────────────╯ │                                                  │
│ PROJECTS         ⊞ +   │                                                  │
│ ╭ illuminate ────────╮ │                                                  │
│ │ ╭ export ╮         │ │                                                  │
│ │ Lamp layout…     ▦ │ │                                                  │
│ ╰────────────────────╯ │                                                  │
│ ( guv-calcs )          │                                                  │
│ Triage• Archive Tags ⚙ │                                              (+) │
└────────────────────────┴──────────────────────────────────────────────────┘
 ☰ outline   [▭|≡] expanded/compact rows   < hide list (› brings it back)     ( ) closed project pill
```

Mockup: `mockups/notes-ui.html` (published as an artifact). Decisions from Vivian's review of it:

- **Colors:** neutral white/grey, not beige.
- **Manual ordering lives only in the Projects view:** drag rows to reorder them within the Stream or a project, with a line showing where the row will land. Projects sorts by `order`, which starts as the creation time, so new notes land on top of the Stream. There, **editing a note doesn't move it**, so a dragged order sticks. A note in two projects has one position, used in both.
- **Recent, the Archive and search results are strictly time-ordered by last edit, newest first, and can't be rearranged** (rows can still be dragged onto Archive). Switching between Recent and Projects never changes either order. On the phone, a sideways swipe on a note answers it (see Lifecycle). A **long-press** picks up a row or project: move to drag it (same drop rules as desktop: reorder, file into a project, Stream to untag, the Archive tab, or the Tag zone for the bubbles), or let go without moving to rename. A vertical swipe still scrolls, and the list scrolls by itself when a dragged row nears its top or bottom edge.
- **Resizable split:** drag the edge between the list and the note. Double-click the edge to reset. Width is remembered. The list never scrolls sideways.
- **Row actions are small icons** (pencil = rename, box = archive), shown on hover and vertically centered in the row.
- **The settings gear** sits at the bottom of the list, beside Archive, on desktop. On the phone it moves to the top right, beside the screen title.
- **On the phone the footer is a tab bar** (Vivian found the small footer links hard to hit): four equal tabs, **Notes · Triage · Archive · Tags**, each an icon over a label, about 56 px tall, sitting above the gesture area. The current tab is in the accent color with a soft pill behind its icon; Triage carries a dot when something is due. The header title follows the tab (Notes, Archive, Trash). The + button floats above the bar.
- **Note bar, left to right:** a show-list button (only while the list is hidden), an **Outline** button, a blank title field with a visible border (no placeholder; it stays in sync with renaming from the list), the date (plus "· in Now" or "· snoozed, back in …" when that applies), the type switch, the tag menu, and a **⋯ note menu** at the far right (Vivian's call). The ⋯ menu holds the note-level actions that have no other home: History, Snooze until… (presets and a date), the text cleanups, Copy all and Share (the phone's way out; desktop also has them here), Move to Archive / Trash, and a quiet word and character count at the bottom. OCR appears both here (for the note's images) and on an image's own hover action. Nothing else is added to the bar.
- **Type switch is three icons** (plain ¶, rich T, board ▦), not words. Tab from the title field lands on it; left/right arrows change type (the same as clicking, so downgrade warnings still apply).
- **New note is a floating "+" button at the bottom-right** of the note pane, away from the note bar so a misclick can't jump to a new note. Ctrl+N does the same.
- **The list can be hidden** entirely, like Notion: a small `<` button at the top of the list hides it and the note takes the full width; a `›` button at the left of the note bar (or Ctrl+\\) brings it back.
- **Two list controls** under the search box, both remembered:
  - **Recent | Projects**, two views over the same notes. **Recent** is fully chronological and flat: every active note by last edit, newest first, tagged notes tinted in their tag's color and showing their tag bubbles. **Projects** is the Stream and project blobs (see Organization).
  - **Expanded | compact rows** (compact: one line per note, no date or tags).
- **Outline is not a list view.** It's a button in the note bar (greyed out when the note has no headings). It swaps the list for the current note's headings, with an × to go back; clicking a heading scrolls to it. If the list is hidden, it opens.
- **Note type shows as a small icon at the right end of a row's title line**: the same "T" (rich text) and four-panel (board) icons as the type switch in the note bar; plain notes show none. It replaces the earlier "rich" / "board" text tags. Right-aligned so titles stay lined up (Claude's call, following mail apps' attachment icons).
- **No explanatory text anywhere** (Vivian's call): no hint lines, legends, sub-captions or "tap to…" instructions. Buttons carry a word and, on desktop, their key; the fate stamp while you drag says what will happen; and the snooze wait ("2 weeks") stays because it's information, not instructions. Empty states are a word or two.
- **No counts anywhere:** not on Stream, projects, tags or the Archive.
- **Search reaches into the Archive.** Matches from live notes come first; archived matches follow under an "In the Archive" heading, greyed, still newest first. Opening one shows it with its Archived pill; it stays archived unless restored.
- **Tags are hidden until the search box is focused.** Then a row of tag bubbles appears under it to filter by; a chosen filter stays visible as a chip until cleared.
- **Tag colors:** one palette, **Sorbet** (saturated and bright); no palette choice. A tag stores either a palette slot or an arbitrary custom color, for when the slots run out. New tags get a slot no other tag uses yet.
- **Accent is black** (near-white in dark mode). Not a setting.
- **Settings rule: a setting is either freely editable or it doesn't exist.** What's left:
  - Theme: System (default) / Light / Dark.
  - Note text size: a slider, 11–24 px.
  - Date format: a free-form pattern (tokens `YYYY YY MMMM MMM MM M DD D dddd ddd HH H hh h mm ss A a`, `[text]` for literal text), with a live preview and a few example patterns to pick from. Default `MMM D, h:mm A`.
  - The note-type icon (on/off).
  - Fonts are the system font and aren't configurable.
- **Everything is color coded:** tagged rows are tinted with their tag's color, and project blobs are filled with theirs.
- **No explanatory text anywhere:** no descriptions in menus, no hints in settings, short empty states, a one-line conversion warning.
- **Tag bubbles are colored like Firefox tab groups:** a tinted fill, a hairline edge and text all in the tag's hue. The palette has blue, purple, cyan, orange, pink, green, red, yellow and gray, tuned separately for light and dark themes.
- **Rich-text toolbar:** a rounded, light-grey bar with icon buttons. Its order is the text-style menu | bold, italic, strikethrough, code | link, image | quote, bullets, numbers, divider, then undo/redo pushed to the far right. Active formats show as a raised white button in the accent color.
- **List rows have no date grouping** (no Today/Yesterday). Each row shows the first run of characters in the note (newlines collapsed, one line, ellipsis) and the **date and time** (not "time ago") underneath, plus that note's tags. There's no separate title and body.
- **Notes can be named, from the list itself.**
  - To rename: double-click a row, hover it and click Rename, or press F2 for the open note. On the phone, long-press the row and let go.
  - The name is edited in place in the row. Enter saves, Esc cancels.
  - A named row shows the name in semibold instead of the first characters. Clearing the name goes back to the first characters.
  - The filter box matches names too.
- **"Copy all" and "Share"** live in the ⋯ note menu on both devices; on desktop Ctrl+A, Ctrl+C works as usual.

### Organization: Stream, Projects, supercategories

> Tags now nest to any depth: see `docs/superpowers/specs/2026-12-14-nested-tags-design.md`, which supersedes this section where they differ.

Vivian's recurring problem: a general project tag grows too bulky and needs breaking into finer categories. Model picked: **two levels** — supercategories containing tags.

- **The Projects view has two parts.** **Stream** at the top holds untagged notes (the transient ones). It's a grey blob that opens and closes just like a project. **Projects** below shows each project as a **colored blob**:
  - closed, it's a pill in the project's color with just its name (no arrows or carets);
  - clicking it opens it: the blob grows down to hold its subprojects (nested blobs in their own color) and its notes, all on the project's color;
  - notes inside a blob don't repeat the tag bubble; the blob's color says where they are.
- **Projects are arranged by hand,** like Notion: drag a project to reorder it among its siblings, double-click (or the pencil on hover) to rename, the trash icon on hover to delete.
- **Dragging notes:** drop a note on a project to tag it; drop it on the Stream header to remove its tags; drop it on Archive to archive it.
- **A note can carry several tags** for now (Vivian was unsure; one-per-note can be enforced later).
- **Deleting** a project removes the tag from its notes (they fall back to Stream if it was their only tag). Deleting a supercategory keeps its subprojects, which move up a level. Every delete has Undo.
- **A new project that's cancelled** (Esc, or left without a name) simply disappears.
- **Undo/redo for organizing:** Ctrl+Z / Ctrl+Shift+Z (or Ctrl+Y) undo and redo tag and project changes, filing, reordering, triage answers and archive, whenever focus isn't in a text field (where the field's own undo applies). Toasts' Undo buttons use the same history. The tag editor has undo/redo buttons too.
- **On the phone the Tags tab is its own editor, not the canvas** (Vivian found the canvas small and awkward there). It shows the same thumb-sized bubbles as triage, still rather than bobbing, with subprojects inside their group's bubble. Tap a bubble to open a bottom sheet: a large name field, a row of big color dots, "In group" chips to file or unfile it, and Delete / Done. Dragging a tag into a group's bubble files it there; dragging it into open space takes it out. A dashed **+ Tag** bubble and a **+ Group** button make new ones (a new one left without a name disappears). Each change has Undo. The free-form canvas, Tidy and box-select stay desktop-only.
- **Leaving triage or the tag editor on desktop** is a large labeled **‹ Notes** button at the top left, showing its key (Esc), instead of a small X at the far right (Vivian found the X hard to reach). On the phone the tab bar does this job, so the button isn't shown there.
- **Tag editor ("Tags")** has a permanent home: a **Tags** button in the list footer, next to Archive and settings. It also opens from the Projects header and the tag menu. It's a full-pane canvas where supercategories are boxes and tags are bubbles.
  - **Nothing spawns on top of anything:** a new group or tag goes to the nearest empty spot (in view), and tags without a position are laid out in free space when the canvas opens.
  - **Creating:** "+ Group" / "+ Tag", or double-click empty canvas for a tag right there. New things open with their name field ready; Esc or leaving it blank takes them back.
  - **Names edit in place** (double-click, Enter, F2, or Rename).
  - **Filing:** drag a tag into a box to put it under that supercategory (it takes the group's color); drag it out onto empty canvas to ungroup it. **Drop a loose tag onto another loose tag** and the two become a new group, named on the spot.
  - **Selecting:** click; Shift/Ctrl-click to add; drag on empty canvas to box-select. Groups drag from anywhere on the box.
  - **Inspector** floats just under the selection: color swatches plus a custom color, Rename, Ungroup, Delete. With several tags: Group them, Delete.
  - **Tidy** re-lays everything out in free space (undoable).
  - Delete/Backspace deletes the selection; undo/redo buttons; Esc closes.
- **Future idea (not in v1):** a triage view for an overgrown tag — its notes on one side, its subcategories numbered 1–9 on the other, press a number to file the current note and move to the next.

Also decided (shown in the mockup):

- Archive at the bottom of the list (no count).
- **Opening the app** (Vivian's call):
  - **Desktop:** always comes back exactly where you left off: the same note, scroll and screen, whether from the tray, the taskbar or a cold start. Ctrl+N or + makes a new note. An untouched empty note is reused instead of piling up blanks.
  - **Phone:** opens on the triage stack when anything is due, otherwise on the notes list. Text or an image shared into the app from another app always opens as a new note.
- Shortcuts: Ctrl+N new note from anywhere in the app (triage, the tag editor, the bubbles included), Ctrl+S save and close the note you stepped into from triage, Ctrl+E archive/restore, Ctrl+D one step toward gone (live → Archive → Trash → deleted for good), Ctrl+\\ hide list, F2 rename, Esc closes menus. (In the browser mockup Alt+N / Alt+E / Alt+D also work, because browsers may claim Ctrl+N/E/D; the Tauri app can take them.)
- On the phone, the list and the note are separate screens instead of side by side.
- Visual style: understated, system fonts. Vivian's taste is "actually simple, not designer-minimalist."

### Editing and convenience features (picked after the feature review)

- **Text cleanups**, one click each, on the selection or the whole note: join hard-wrapped lines (PDF paste), trim stray spaces and blank lines, strip formatting, sort lines, remove duplicate lines, change case. Each is one undo step.
- **Find and replace** inside the note (Ctrl+F / Ctrl+H), with match case and whole word.
- **Word and character count** for the note, or for the selection when there is one, shown quietly in the note bar or footer.
- **Copy text out of an image (OCR):** on a pasted image, an action that copies its text or inserts it below. On desktop this uses Windows' built-in text recognition through Tauri. On the phone it uses an in-browser OCR library that's lazy-loaded the first time it's needed.
- **Checklists:** `- [ ] ` / `- [x] ` lines in plain notes and tick-box lists in rich notes. Ticking a box doesn't reorder the list.
- **Code-ish notes:**
  - Notes that look like shell commands or code show in a monospace font automatically.
  - Code blocks in rich notes get a copy button.
  - URLs become clickable links (Ctrl+click on desktop, so you can still edit them).
- **Snooze:** hide a note until a chosen time (presets plus a date). It then comes back into the triage stack (see Triage).
- **Select several notes at once:**
  - Desktop: Shift- or Ctrl-click rows.
  - Phone: a Select button in the list header, since long-press is already used for drag and rename.
  - Selected notes can be archived, tagged or moved to the Stream together, or dragged as a group.
- **Export everything** as a zip of Markdown files with an images folder, and a small sync status dot (in sync / syncing / offline).

- **Import from Notion** (one-off, desktop): pick Notion's "Markdown & CSV" export zip.
  - Each page becomes a note: plain if it's just text, rich if it has headings, images, links or formatting. Images are uploaded like pasted ones.
  - Page nesting maps onto the two levels: a top-level page with children becomes a supercategory, its child pages become tags under it, and deeper pages are filed under the nearest tag. A page with no children gets no project, only the `imported` tag.
  - The one database becomes a tag; each row becomes a note, with its properties as `Name: value` lines at the top.
  - Toggles, callouts and embeds become plain text or links; links between pages are rewritten to point at the imported notes where possible.
  - Imported notes go straight to the Archive (so a large import doesn't flood the stack), keep their Notion created/edited dates where the export has them, and carry an `imported` tag so the batch can be found or removed.
  - A summary at the end lists anything that didn't convert cleanly.

Not wanted: a global shortcut and clipboard-to-new-note (Vivian is indifferent).

## Calls made after review (Claude's, for Vivian to check)

- **What counts as an edit:** only changes to a note's content: its text or board, its title, and converting its type. These set `edited_at`, which drives Recent/Archive/search order, the 3-hour wait before a new note enters triage, and resetting the snooze ladder. Organising (tags, order, archive/trash, triage answers, snooze) never touches `edited_at`.
- **Sync merges per field, not per note.** Each note syncs as content (text/board, title, type) plus separate metadata fields (tags, order, archived, trashed_at, triage, triage_due, snooze_step), each with its own change time. Metadata fields merge independently, newest change wins per field. Only two devices changing the *content* since they last agreed makes a conflict copy. So answering triage on the phone while typing on the desktop never conflicts. This replaces the whole-row last-write-wins wording in Sync model where they differ.
- **A note can carry a supercategory tag directly** (e.g. tagged "illuminate" itself, not one of its subprojects), as the mockup does. Dropping a note on a group bubble's own area tags it with the group; dropping it on a subproject bubble inside tags it with the subproject.
- **The mockup still contains dead code for a dropped "Archive stack" mode** (`archstack`, answers keep / back / trash). Ignore it: the Archive uses row swipes (see Lifecycle).

- **Promotion triggers fire only on typing, never on pasted text.** Pasting text with `# ` lines (scripts, YAML, Markdown) leaves a note plain. Only a pasted *image* promotes on paste.
- **Copy all / Share output:** plain → the text as-is; rich → Markdown; whiteboard → a PNG image of the canvas.
- **Deleting goes through the Archive and then the Trash** (Vivian's call): deleting a live note archives it; deleting an archived note moves it to the Trash. See "The Trash" under Lifecycle.
- **PWA host:** a Cloudflare Pages site (e.g. `notes.jvivianbelenky.com` or a `*.pages.dev` subdomain). The tldraw hobby key must list it plus `tauri.localhost`.
- **Build order:** whiteboard comes last, so plain/rich/sync don't wait on tldraw approving the hobby key.
- **Windows builds:** use a GitHub Actions Windows runner, not cross-compiling from WSL2 (that's experimental).

## Left to the builder

- Choice of rich-text editor (TipTap/ProseMirror vs. lighter), as long as it's lazy-loaded and supports headings + inline images.
- How "free drag" is detected to trigger the whiteboard promotion, and how a rich note's content maps onto the initial canvas.
- Empty-note cleanup (don't sync or list notes that were never typed in).
- Sync cadence numbers, retry/backoff, cursor format.
- Tauri autostart and hide-on-close specifics; Windows installer/updater.
- Deployment of the PWA (e.g. Cloudflare Pages alongside the Worker).
- Key-derivation choice and parameters (Argon2id via WASM, or PBKDF2 with a high iteration count), and how a device is re-keyed if the passphrase is changed.
- Exact snapshot cadence and how the History panel previews whiteboard versions.
- Which OCR library to lazy-load on the phone.

## Still open

- Nothing blocking. One-vs-several tags per note stays "several" until it causes trouble.
