# Usability pass: Keep, quieter snoozes, titles, Done

Amends `docs/superpowers/specs/2026-12-05-notes-app-design.md` (the main spec) where they differ. Mockups: the "Notes usability variants" canvas (https://claude.ai/artifact/WRRKSZ75Xoj2so8xGRPFdK), list variant **A**.

## Why

Vivian's complaints after using 0.2.x day to day:

- **Snooze feels like "forever".** She mostly snoozes to mean "not today", but the ladder starts at 3 days and grows with each snooze (up to 6 months), and a snoozed note looks like any other in the list, so it reads as gone.
- **Now is a box she doesn't want.** She wants the notes she actively owes to stay in front of her as ordinary notes, and the ones she's put off to recede.
- **Titles don't look like titles.** The title is a small bordered field in the note bar; she wants the Notion/Substack look.
- **Leaving a note on the phone is awkward.** The back control is easy to miss, and the top-right "New note" button is not what she wants there.
- **She wants a Done button while typing,** on a note and when naming a new tag on the phone.
- **On desktop, picking a new tag's colour before naming it makes the tag vanish.** That's a bug.

## Goals

1. Right swipe in triage becomes **Keep**: the note leaves the stack, keeps its place in the list at full strength, and comes back to the stack every day.
2. The **Now box goes away**, everywhere.
3. **Snoozed notes recede**: faded in the list, with when they come back; long snoozes sink to a **Later** group in Recent.
4. **Snooze is short by default and easy to choose**: Tomorrow unless you pick otherwise.
5. **Titles look like titles**: a large bold line at the top of the note, no box.
6. **A ✓ button** (a checkmark, no word) on the phone note screen, and one beside the name field when making a tag on the phone.
7. **Getting out of a note on the phone is obvious**: a clear ‹ Notes, a swipe in from the left edge, and no New note button on the note screen.
8. Fix the desktop new-tag colour bug.

## Non-goals

- An Android APK (discussed: not on the roadmap; the PWA stays).
- Snooze reminders/notifications (discussed as a possible later feature, not part of this).
- Changing Let go, Skip or Tag in triage, the Archive, the Trash, or search.

## Anti-goals

- Anything that interrupts typing (the Done button never appears mid-word as an overlay over text being typed; it sits in the corner).
- Counts or explanatory text: the main spec's "no counts" and "no explanatory text" rules still hold. "back Fri" is information, like the snooze wait already shown.
- A kept note that silently stops coming back: Keep must keep asking daily.

## Decisions

### Triage

- **Answers become:** Snooze (←), Let go (↓), Tag (↑), Skip, **Keep (→)**. Keep replaces Now; the stamp while dragging says "Keep". Colour stays orange.
- **Keep:** the note leaves the stack and **is due again the next morning** (09:00 local, the same time the existing "Tomorrow" snooze preset uses), and every morning after while you keep answering Keep. It is **not** faded and not grouped: it sits in the list exactly where its last edit puts it.
- **Snooze length:** the triage snooze uses **the last length chosen**, starting at **Tomorrow**. The choices are the note menu's existing presets plus a weekend and a date: **Tomorrow, This weekend, Next week, In a month, Pick a date…** (one list, shared by triage and the ⋯ menu's "Snooze until…").
  - Desktop: the Snooze button shows the length under its word ("tomorrow ▾"); clicking ▾ opens the list. ← uses the current length.
  - Phone (swipe only, per the main spec): beside **Skip** under the card sits a small "Snooze · tomorrow ▾" control that opens the same list as a bottom sheet; a left swipe uses the current length. The drag stamp reads "Snooze · tomorrow".
  - The chosen length is remembered per device (UI state, like rail width).
- **The snooze ladder is retired.** `snoozeStep` is no longer read; leave the field in the data for older clients (Claude's call: no migration needed).
- **The ladder is back, shorter (Vivian's call, Dec 28).** Repeated snoozes kept returning "tomorrow", so the default length climbs again by `snoozeStep`: Tomorrow → 3 days → 1 week → 2 weeks → 1 month → 2 months → 3 months (then 3 months forever), landing at 09:00 local. Every snooze climbs a step; a length or date picked from the ▾ list (or the ⋯ menu) is used once and is no longer remembered as the default, but still climbs the ladder. Keep, restore and a content edit start it over; Skip leaves it. The Snooze button, the phone control and the drag stamp show the note's next length ("3 days"). This replaces the two bullets above on the remembered length and the retired ladder. A **Snoozed notes** setting (Fade / Tuck away) adds the option of moving every snoozed note into a closed "Snoozed" group at the bottom of Recent, and at the bottom of each project's own rows in Projects (search still shows them in place).
- **What enters the stack** (amends the main spec): every live note that is due, kept notes included. "Isn't in Now" no longer applies.

### The notes list (variant A)

- **No Now box.** Notes that were in Now become kept notes: due next morning (a one-time conversion on load, synced like any other organising change).
- **A note is "snoozed"** when it is live and its next return is in the future because of a Snooze (not a Keep). Snoozed rows show at reduced strength (about 50% opacity) with a clock and when they come back ("back tomorrow", "back Fri", "back Mar 1"). This replaces the main spec's "nothing in the notes list fades".
- **Recent view:** active and kept notes, plus snoozed notes coming back **within a week**, all in last-edit order. Snoozed notes coming back **later than a week** move to a **Later** group at the bottom, headed "Later", ordered by return date (soonest first), fainter still (about 45%). "Within a week" is Claude's call.
- **Projects (By tag) view:** snoozed rows fade in place; no Later group (Claude's call: blobs are spatial, so nothing moves out of them).
- **Row swipes** (amends the main spec's table): in Notes, swipe → is **Keep** (orange). The "A Now row" line goes away. Archive, Trash unchanged.
- **Note bar** shows "· back Fri" for a snoozed note; kept notes show nothing extra ("· in Now" goes away).
- When a snoozed note's return time passes, it simply stops being faded and enters the stack, as today.

### Titles

- The title becomes **the first line of the note page**: large and bold (about 30 px on phone, 32 px on desktop, weight 700), no border, above the tag/date line and the body, on desktop and phone. It replaces the bordered title field in the note bar. An empty title shows a grey **"Untitled"** placeholder (Claude's call, as Notion does; amends "no placeholder").
- Enter in the title moves to the body; it stays in sync with renaming from the list, as today. Plain, rich and board notes all get it (on a board it sits above the canvas).
- The triage in-place editor uses the same title style.

### Leaving a note on the phone, and Done

- **Top left: "‹ Notes"**, a larger, clearer back control (chevron plus the word), always present on the phone note screen.
- **Swipe in from the left edge** goes back to the list (Android's own back gesture keeps working too).
- **No New note button on the phone note screen.** New note stays on the list screen.
- **Done: a round ✓ button (no word) at the bottom right** of the phone note screen, above the keyboard while typing and above the tab bar otherwise. Tapping it saves (flushes pending typing) and goes back to the list. Desktop is unchanged: it keeps the floating + for New note at the bottom right (Claude's call: on desktop a note is always open beside the list, so there is nowhere to go "back" to).
- In the triage editor, the existing Done keeps its meaning (back to the stack) but takes the same round ✓ look.

### Tags

- **Phone, making a tag:** the name field in the tag sheet gets a **✓** button (a checkmark, no word) beside it, as in the canvas, doing what Enter does today.
- **Desktop bug:** with a brand-new, still-unnamed tag selected, choosing its colour (or its place) must keep the tag and its sheet open. Only closing the sheet, or moving to another tag, with the name still empty takes it back.

## Approaches considered (list)

- **A · Fade in place, long snoozes sink to Later** (chosen by Vivian): keeps the list's familiar order; only far-off notes move.
- B · Everything snoozed below a "Snoozed" line, by return date: clearest split, but short "not today" snoozes jump out of place.
- C · Snoozed notes shrink to one grey line, long ones fold into a closed Later row: most compact, but hides the note's text.

## Left to the builder

- How "kept" is stored. Constraint: kept and snoozed must be distinguishable (kept never fades), older clients may still be running for a while, and sync merges per field. Reusing the existing `triage: 'now'` value for "kept", with `triageDue` = next morning, is one way.
- Exact fade values, the edge-swipe threshold, the sheet animations.
- Where the snooze-length state lives and how the desktop ▾ menu is drawn, following the existing popover pattern.
- Tests for each decision above, including: Keep comes back the next morning; a Now note converts once; the Later threshold at exactly 7 days; the ✓ flushes pending typing before leaving; the desktop new-tag colour bug.
