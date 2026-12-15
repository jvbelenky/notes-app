# Nested Tags — Design

Date: 2026-12-14 · Status: draft for Vivian's review

Changes the main spec (`2026-12-05-notes-app-design.md`). It replaces the two-level "supercategories containing tags" model in **Organization**, the tag-canvas and phone tag-editor bullets there, "a note can carry a supercategory tag directly" in **Calls made after review**, and "a subproject takes the group's color" wherever that's implied. Everything else in the main spec still holds.

## Intent

Vivian's recurring problem is a project tag that grows too bulky and needs breaking into finer categories. Two levels helped, but the finer categories grow bulky too. Tags should nest as deep as the work does. Nesting should feel physical: a tag bubble is dragged into another bubble's outline as if into a membrane, and dragged out again.

## Goals

- **One kind of thing.** There are no separate "groups". Any tag can hold notes, other tags, or both, at any depth.
- **Belonging runs up the chain** (Vivian's call). A note tagged `illuminate › export › pdf` counts as being in `export` and `illuminate` too, for filtering, search and the Projects view.
- **Nesting is visible everywhere a tag shows**, in a form that fits the space: membranes on the canvas, nested blobs in the list, ancestor dots on pills, a striped edge on note rows.
- **Umbrella tags recede.** The more levels a tag holds, the fainter its color, so the specific tags stand out (Vivian's call).

## Non-goals

- More than one parent per tag. A tag sits inside exactly one other tag, or at the top.
- Automatic organization (suggested parents, auto-grouping).
- Changing how notes are tagged: a note still carries any number of tags.

## Anti-goals

- Deep trees becoming unusable on the canvas, with everything shrunk to specks.
- Colors shifting while Vivian is merely rearranging, so a tag she knows by color suddenly looks different.
- An older build (the installed Windows app before it updates) corrupting or losing nesting it doesn't understand.
- More chrome. No tree-view panels, expand/collapse arrows or counts.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (picked)** | Nest freely. Each tag keeps its own color, faded by depth held. Membranes with zoom on the canvas, ancestor dots on pills, a striped edge on rows. | Every tag surface changes; the canvas needs zoom to stay usable deep down. |
| B | Blend a nested tag's color with its outer tags' colors. | Vivian tried it in a preview, then preferred fading umbrellas. Blending also muddies deep tags. |
| C | Hue families: everything under a top-level tag takes shades of its hue. | Easy project recognition, but sibling tags look alike. Not picked. |
| D | Onion borders (a ring per outer tag) on pills. | Mirrors membranes, but gets busy past three levels. Vivian tried it, then went back to dots. |
| E | Nested rectangles (a treemap) instead of circles. | Denser, but loses the membrane feel Vivian asked for. |

## Decided design

### Model

- A tag has `parent` (a tag id, or empty for the top level). The `group` flag goes away: a tag "is a group" just by having tags inside it.
- **No loops.** A tag can't be dropped into itself or any of its descendants; the drop simply doesn't take. Two devices can make a loop between them (A filed into B on one, B into A on the other). That's resolved the same way on every device, without writing anything: **the tag in the loop whose `changedAt` is oldest is treated as top-level** until it's moved again.
- **Filing no longer recolors.** A tag keeps its own color wherever it's moved. (Previously a tag filed into a group took the group's color.)
- **Deleting a tag** moves its tags up one level and untags its notes (they keep their other tags), with Undo, as today.
- **Existing data:** current groups become tags that contain tags, existing parent links are kept, and colors are unchanged. Nothing is lost.
- **`group` is still written, as "has tags inside"** (Claude's call). The new build never reads it, but it keeps it true exactly when a tag has children, so an older build still draws those tags as groups.
- **Positions:** `x`/`y` keep meaning top-level canvas coordinates for top-level tags. A nested tag stores its place inside its parent membrane in new fields `px`/`py`, relative to the membrane's center and in units of its radius, and its `x`/`y` are left as they were. The builder must check that a tag's unknown fields survive merge and storage.
- **Shipping with an older build around** (Claude's call): the web app and a Windows release go out together. The Windows app updates itself within 6 hours (or on its next start). Until it has, opening the Tags tab there can re-lay-out tags, which is harmless but may move bubbles. Nothing else in the old build rewrites nesting.

### Belonging and filtering

- A note "is in" a tag if it carries that tag or any tag nested inside it.
- Search's tag filter, the Projects view and the triage card's project color all follow that rule.
- Tagging a note with both a tag and one of its ancestors is allowed and harmless. The ancestor is redundant, and nothing removes it automatically.

### Color

- **Shown color = the tag's own color faded toward neutral grey by the number of levels it holds**: a leaf tag is full color, a tag holding only leaves one step faint, a tag holding tags that hold tags two steps, and so on. Each level keeps 62% of the color, multiplied per level (0.62, 0.38, 0.24 …), mixed in OKLCH toward the theme's neutral grey. That's the value Vivian saw in the preview. Palette slots are resolved to their per-theme values first, and custom colors fade the same way. Depth is counted on the tree after any loop is resolved.
- Counting levels rather than children means a tag doesn't change color when a sibling is filed into it, only when the depth beneath it changes.
- The shown color is used everywhere a tag's color appears: row tints, pills, blobs, bubbles, membranes and the bubbles' chips.

### Small spaces: pills and rows

- **Pills** (note bar, note rows, search filter chips, tag menu) show the tag's name with one small dot per outer tag, outermost first, in each tag's shown color.
- **Note rows** carry a striped left edge: one 4 px stripe per level of the tag that tints the row (its first tag, as today), outermost on the left.

### Notes list: Projects view

- Project blobs nest to any depth, each inside its parent's blob, with a small indent per level. Indenting stops after four levels so titles stay readable.
- A blob holds the notes that carry its own tag, then its child blobs. A note tagged `pdf` appears inside the `pdf` blob, which sits inside `export`, which sits inside `illuminate`. It is not listed again at each level: it's in `illuminate` by being inside its nested blob. A note carrying two tags appears in both blobs, with one position, as today.
- In the Archive, a blob shows when it or any blob inside it has archived notes.
- Opening, closing, renaming, reordering among siblings and deleting work at every level, as they do for projects today. Dropping a note on any blob tags it with that blob's tag.
- The Archive's Projects view follows the same rules.

### Tag canvas (desktop)

- Every tag is a bubble. A tag with tags inside becomes a **membrane**: a translucent circle enclosing its children, sized to fit them.
- **Filing:** drag a bubble and drop it inside another's outline, and it goes in. Drop it on empty space and it goes into whatever membrane contains that spot, or the top level if none. This replaces "drop a loose tag on a loose tag to make a group".
- **Zoom:** opening a membrane makes it fill the view. Its children become full-size, the tags it sits inside show as faint rims around it, and a breadcrumb at the top (`All tags › illuminate › export`) steps back to any level.
- **Stepping out:** clicking empty space outside the membrane you're in steps out one level, and so does Esc. Esc at the top level closes the tag editor, as today. Empty space inside the current membrane doesn't step out; double-clicking there makes a new tag inside it.
- New tags made while zoomed in go inside the current membrane. "+ Tag" and the "nothing spawns on top of anything" rule work at every level.
- Selection, box-select, the inspector, Tidy, rename, delete and undo/redo work as today, among the tags at the current level (children of the membrane you're in, or top-level tags). A selection never spans levels.
- The inspector's "Group them" (several tags selected) makes a new tag at the current level containing them, in the first selected tag's color, named on the spot. "Ungroup" becomes **Take out**, which moves the selection up one level; it isn't shown at the top level.
- A click on empty space outside the current membrane steps out and clears the selection. A drag there box-selects as today.

### Phone tag editor (Tags tab)

- The same nesting as bubbles inside bubbles, still rather than bobbing, with zoom: the breadcrumb at the top, and a tap on empty space outside the current bubble steps out.
- Dragging a bubble into another files it there; dragging it into open space files it at the current level.
- The bottom sheet's "In group" chips become **Inside** chips: every tag it could go into (all except itself and its descendants), plus **Top**.

### Notion import (Plan 6)

- Page nesting now maps onto tag nesting at full depth, instead of two levels.

### Triage tag bubbles

- Projects float as bubbles with their children inside, as today, to any depth.
- **Spring-loaded zoom:** holding the chip over a membrane for about half a second zooms into it, so deep tags can be reached in one drag. Letting go tags the note with the innermost bubble under the finger. Moving back out past the rim zooms out again.
- Tap mode zooms on tap and tags on tap of a bubble with nothing inside it. A tag that has children is tagged with a long-press (Claude's call; see Open questions).

### Tag menu (note bar)

- Tags list as an indented tree with ancestor dots, Stream first, as today. New tags can be made at the top level or inside the highlighted tag.

## Constraints

- Everything syncs as it does today: a tag's `parent`, `x`, `y`, `color`, `name` and `order` are its fields, merged per tag as today. No server change.
- The installed Windows app runs the older build until it updates. The new build must not write anything the old build mishandles. Nesting deeper than two levels must survive the old build unchanged: it may draw it oddly, but it must never rewrite it.
- No counts anywhere, no explanatory text, and every change has Undo, as in the main spec.

## Left to the builder

- How membrane sizes and child positions are computed and stored (for example, positions relative to the parent membrane), as long as they persist and sync and nothing spawns on top of anything.
- Zoom animation.
- How the phone's bubbles shrink to fit and scroll with many tags.
- The neutral grey used for fading in each theme.

## Open questions

- **What opens a membrane's zoom, given that clicks and taps already do things?** Today a desktop click selects a tag (for the inspector) and a phone tap opens its bottom sheet. Claude's proposal:
  - Desktop: double-click inside a child membrane (not on one of its own children) to zoom into it, with Enter on a selected membrane doing the same. Double-click on empty space in the membrane you're already in still makes a new tag there.
  - Phone: tap a bubble with tags inside to zoom, and long-press any bubble for its sheet. In the Tags tab, dragging starts on touch, so long-press is free there.
