# Nested Tags Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tags nest to any depth as one kind of thing, belong up the chain, fade by levels held, and show their nesting on every tag surface.

**Architecture:** A pure tree module (`model/tree.ts`) owns every structural rule (resolved parents with loop-breaking, ancestors, descendants, levels below, filing, nesting, deleting, the legacy `group` flag) and the shown color. `model/membranes.ts` owns membrane geometry. Each UI surface (Projects list, tag menu, pills/rows, desktop canvas, phone Tags tab, triage bubbles) is then rewired onto those two modules, one task each. No server change.

**Tech Stack:** SvelteKit 2 SPA, Svelte 5 runes, Vitest (node + browser), Playwright, Tauri 2 shell (Rust).

**Spec:** `docs/superpowers/specs/2026-12-14-nested-tags-design.md`, amending `docs/superpowers/specs/2026-12-05-notes-app-design.md`.

## Global Constraints

- One kind of tag. No UI or logic reads `Tag.group`; only `model/tree.ts` writes it, true exactly when a tag has children.
- A note is in a tag if it carries that tag or any tag nested inside it.
- No loops: a tag can't be filed into itself or a descendant; the drop doesn't take. A loop arriving by sync is broken without writing anything: the tag in the loop with the oldest `changedAt` is treated as top-level (ties: smallest `id`).
- Filing never recolors. Recoloring a tag changes only that tag.
- Deleting a tag moves its child tags up one level (to the deleted tag's parent) and untags its notes, with Undo.
- Shown color = own color mixed in OKLCH toward the theme's neutral grey, keeping `0.62^levelsBelow` of the color (100%, 62%, 38%, 24% …).
- Pills show one dot per outer tag, outermost first, in each tag's shown color. Note rows show one 4 px stripe per level of the row's tint tag, outermost on the left.
- Projects list indent stops after 4 levels.
- `x`/`y` stay top-level canvas coordinates; a nested tag's place is `px`/`py`, relative to its parent membrane's center, in units of that membrane's radius. A nested tag's `x`/`y` are never rewritten.
- Copy: `All tags` (breadcrumb root), `Inside`, `Top`, `Take out`, `Group them`. No counts, no explanatory text anywhere. Every change has Undo.
- Commits: laconic lowercase messages, no trailers.
- Never use or stop port 4173. Run wrangler only from `server/` or with `npx --prefix ../server`.

## Review Focus

1. **A synced loop (A in B on one device, B in A on another):** every surface still renders and nothing spins; both devices show the same top-level tag. Test in Task 1 (`resolvedParents` breaks a two-tag and a three-tag loop) and Task 7 (canvas renders a loop).
2. **A parent deleted on another device while a child sits inside it:** the child shows at top level (dangling parent = top) and keeps its `px`/`py` harmlessly. Test in Task 1.
3. **Old build writes:** a tag object written by the old build has no `px`/`py`; the new build must place such a nested tag rather than crash or stack it at the center. Test in Task 6.
4. **Tag filter on an umbrella whose own tag no note carries:** search and the Projects view still list the descendants' notes. Test in Task 3.
5. **Dragging a tag onto its own descendant in the Projects list or the phone Tags tab:** no drop marker, nothing changes. Test in Tasks 4 and 8.

---

### Task 1: Tree model

**Files:**
- Create: `app/src/lib/model/tree.ts`, `app/src/lib/model/tree.test.ts`
- Modify: `app/src/lib/model/types.ts` (Tag), `app/src/lib/model/tags.ts` (remove `fileTag`, `groupTags`, `deleteTags`, `childrenOf`, `topTags`; keep `PALETTE`, `lastOrder`, `nextColor`, `cssColor`), `app/src/lib/state/app.svelte.ts` (tag actions), every importer of the removed functions
- Test: `app/src/lib/model/tree.test.ts`, `app/src/lib/state/app.svelte.test.ts`, `app/src/lib/sync/merge.test.ts`

**Interfaces:**
- Produces, in `model/types.ts`: `Tag` gains `px?: number | null; py?: number | null`. `group` stays in the type (written only by tree.ts).
- Produces, in `model/tree.ts` (all pure, `tags: Tag[]` first):
  - `resolvedParents(tags): Map<string, string | null>`: parent per tag after loop-breaking; dangling parents become `null`.
  - `parentOf(tags, id): string | null`, `childrenOf(tags, id: string | null): Tag[]` (by `order`; `null` = top level), `ancestors(tags, id): Tag[]` (outermost first, excluding `id`), `descendantIds(tags, id): Set<string>` (excluding `id`), `levelsBelow(tags, id): number` (leaf = 0).
  - `canFile(tags, id, into: string | null): boolean`.
  - `fileTag(tags, id, into: string | null, at?: { px: number; py: number }): Tag[]`: returns `tags` unchanged when `!canFile`; never touches `color`, `x`, `y`.
  - `nestTags(tags, ids: string[], newId: string): Tag[]`: new tag at the selection's shared parent, color and `order` of `ids[0]`, name `''`.
  - `takeOut(tags, ids: string[]): Tag[]`: each moves to its grandparent; no-op for top-level ids.
  - `deleteTags(tags, notes, ids): { tags: Tag[]; notePatches: Map<string, Partial<Note>> }`: children move to the deleted tag's parent.
  - `withGroupFlags(tags): Tag[]`: sets `group` to "has children" on every tag whose flag is wrong; leaves others identical (same object).
- Produces, on `AppState`: `fileTag(id, into: string | null, at?)`, `nestTags(ids): Tag`, `takeOut(ids)`, `recolorTag(id, color)` (only that tag). Every tag mutation runs through `withGroupFlags` before it is stored.

- [ ] **Step 1: Write the failing tests** in `tree.test.ts`:

```ts
const T = (id: string, parent: string | null, changedAt = 1, extra: Partial<Tag> = {}): Tag =>
	({ id, name: id, color: 'blue', parent, group: false, order: 0, x: null, y: null, changedAt, ...extra });

test('ancestors run outermost first', () => {
	const tags = [T('a', null), T('b', 'a'), T('c', 'b')];
	expect(ancestors(tags, 'c').map((t) => t.id)).toEqual(['a', 'b']);
	expect([...descendantIds(tags, 'a')].sort()).toEqual(['b', 'c']);
	expect([levelsBelow(tags, 'a'), levelsBelow(tags, 'b'), levelsBelow(tags, 'c')]).toEqual([2, 1, 0]);
});
test('a synced loop is broken at its oldest tag', () => {
	const two = [T('a', 'b', 5), T('b', 'a', 3)];
	expect(resolvedParents(two).get('b')).toBeNull();
	expect(resolvedParents(two).get('a')).toBe('b');
	const three = [T('a', 'c', 9), T('b', 'a', 2), T('c', 'b', 7)];
	expect(resolvedParents(three).get('b')).toBeNull();
});
test('a dangling parent counts as top level', () => {
	expect(parentOf([T('a', 'gone')], 'a')).toBeNull();
});
test('no filing into itself or a descendant', () => {
	const tags = [T('a', null), T('b', 'a'), T('c', 'b')];
	expect(canFile(tags, 'a', 'c')).toBe(false);
	expect(fileTag(tags, 'a', 'a')).toBe(tags);
	expect(canFile(tags, 'c', 'a')).toBe(true);
});
test('filing keeps color and x/y', () => {
	const tags = [T('a', null, 1, { color: 'pink' }), T('b', null, 1, { x: 40, y: 50 })];
	const b = fileTag(tags, 'b', 'a', { px: 0.2, py: -0.1 }).find((t) => t.id === 'b')!;
	expect(b).toMatchObject({ parent: 'a', color: 'blue', x: 40, y: 50, px: 0.2, py: -0.1 });
});
test('deleting moves children up one level', () => {
	const tags = [T('a', null), T('b', 'a'), T('c', 'b')];
	expect(deleteTags(tags, [], ['b']).tags.find((t) => t.id === 'c')!.parent).toBe('a');
});
test('take out moves to the grandparent', () => {
	const tags = [T('a', null), T('b', 'a'), T('c', 'b')];
	expect(takeOut(tags, ['c']).find((t) => t.id === 'c')!.parent).toBe('a');
	expect(takeOut(tags, ['a'])).toEqual(tags);
});
test('group them nests at the shared level in the first color', () => {
	const tags = [T('p', null), T('a', 'p', 1, { color: 'green', order: 3 }), T('b', 'p')];
	const out = nestTags(tags, ['a', 'b'], 'n');
	expect(out.find((t) => t.id === 'n')).toMatchObject({ parent: 'p', color: 'green', order: 3 });
	expect(out.filter((t) => t.parent === 'n').map((t) => t.id).sort()).toEqual(['a', 'b']);
});
test('group flag means has children', () => {
	const out = withGroupFlags([T('a', null), T('b', 'a', 1, { group: true })]);
	expect(out.map((t) => t.group)).toEqual([true, false]);
});
```

Add to `merge.test.ts`: `mergeTag` of a remote tag with `px: 0.3, py: 0.1` keeps both; a local tag with `px` merged against an older remote keeps `px`. Add to `app.svelte.test.ts`: `recolorTag` on a parent leaves its children's colors unchanged; a tag written through `AppState` and read back from the repo keeps `px`/`py`.

- [ ] **Step 2: Run** `npx vitest run src/lib/model/tree.test.ts src/lib/sync/merge.test.ts src/lib/state` → FAIL (module missing).
- [ ] **Step 3: Implement `model/tree.ts`** and move callers onto it. Loop-breaking: walk each tag's parent chain; on revisiting a tag, take the cycle's members, pick min `changedAt` (then min `id`), map it to `null`, repeat until no cycles. Everything else in tree.ts reads `resolvedParents`, never `t.parent`.
- [ ] **Step 4: Run** `npx vitest run && npm run check` → all pass, 0 errors.
- [ ] **Step 5: Commit** `git commit -m "tags: one tree model"`

### Task 2: Shown color

**Files:**
- Modify: `app/src/lib/model/tree.ts`, `app/src/app.css`, every `cssColor(` call site in `app/src/lib/ui` (33 today)
- Test: `app/src/lib/model/tree.test.ts`, `app/e2e/tags.spec.ts`

**Interfaces:**
- Consumes: `levelsBelow` (Task 1), `cssColor` (tags.ts).
- Produces: `FADE = 0.62`; `keep(levels: number): number` = `Math.round(100 * FADE ** levels)`; `shownColor(tags, id): string` = `color-mix(in oklch, ${cssColor(color)} ${keep}%, var(--fade))`, plain `cssColor(color)` when `levels === 0`. `app.css` defines `--fade` per theme (light and dark, Claude's pick of a neutral grey for each).

- [ ] **Step 1: Failing tests:** `keep(0..3)` → `[100, 62, 38, 24]`; `shownColor` of a leaf is `'var(--t-blue)'`; of a tag one level up contains `62%` and `var(--fade)`; a custom `#123456` tag fades the same way. e2e `tags.spec.ts`: `'an umbrella tag is fainter than its leaf'`: make tag `a` with child `b`, compare computed row-tint background colors of a note in `a` vs one in `b` (chroma of `a`'s is lower).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**, then replace every UI `cssColor(t.color)` with `shownColor(app.tags, t.id)` (color swatches in pickers keep `cssColor`).
- [ ] **Step 4: Run** `npx vitest run && npx playwright test e2e/tags.spec.ts` → pass.
- [ ] **Step 5: Commit** `git commit -m "tags: umbrellas fade"`

### Task 3: Belonging up the chain

**Files:**
- Modify: `app/src/lib/ui/NoteList.svelte` (`tagIds`), `app/src/lib/ui/TriageCard.svelte` (project color)
- Test: `app/src/lib/model/search.test.ts`, `app/e2e/list.spec.ts`

**Interfaces:**
- Consumes: `descendantIds`, `ancestors`, `shownColor`.
- Produces: `inTag(tags, note, tagId): boolean` in tree.ts; NoteList's filter passes `[tagFilter, ...descendantIds(tagFilter)]`. Triage card color = shown color of the note's first tag (unchanged rule, new color function).

- [ ] **Step 1: Failing tests:** `inTag` true for a note tagged with a grandchild, false for a sibling's note. e2e `'filtering by an umbrella lists notes of tags deep inside it'`: tags `a › b › c`, note tagged only `c`, filter by `a` → note listed (Review Focus 4).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `npx vitest run && npx playwright test e2e/list.spec.ts` → pass.
- [ ] **Step 5: Commit** `git commit -m "tags: belong up the chain"`

### Task 4: Projects view to any depth

**Files:**
- Modify: `app/src/lib/ui/ProjectBlob.svelte`, `app/src/lib/ui/NoteList.svelte`, `app/src/lib/gestures/drops.ts`
- Test: `app/e2e/list.spec.ts`, `app/e2e/drag.spec.ts`

**Interfaces:**
- Consumes: `childrenOf`, `canFile`, `fileTag` (AppState), `descendantIds`.
- Produces: `ProjectBlob` takes `depth: number` and renders its own notes, then `childrenOf(tag.id)` as nested `ProjectBlob`s with `depth + 1`; indent is `min(depth, 4) × --indent`. `drops.ts` `markProject`: middle half of any blob = drop-into when `canFile(dragged, blob)`; top/bottom quarter = reorder only among siblings (same resolved parent).

- [ ] **Step 1: Failing e2e tests:** `'projects nest three deep'` (a › b › c, note in c shows inside c's blob inside b's inside a's, and only once); `'indent stops after four levels'` (depth 5 and 6 blobs have the same left offset as depth 4); `'archive shows an umbrella when only a descendant has archived notes'`; `'dragging a project into its own descendant does nothing'` (Review Focus 5); `'dragging a project into another nests it'`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** Rename, open/close, delete and drop-note-to-tag stay as they are and must work at every depth.
- [ ] **Step 4: Run** `npx playwright test e2e/list.spec.ts e2e/drag.spec.ts` → pass.
- [ ] **Step 5: Commit** `git commit -m "projects: nest to any depth"`

### Task 5: Pills, row edges, tag menu

**Files:**
- Create: `app/src/lib/ui/TagPill.svelte`
- Modify: `app/src/lib/ui/NoteRow.svelte`, `app/src/lib/ui/NoteBar.svelte`, `app/src/lib/ui/NoteList.svelte` (filter chips), `app/src/lib/ui/TagMenu.svelte`
- Test: `app/e2e/tags.spec.ts`, `app/e2e/note.spec.ts`

**Interfaces:**
- Consumes: `ancestors`, `shownColor`, `childrenOf`, `AppState.addTag`.
- Produces: `TagPill` props `{ tag: Tag }`: name plus one `.dot` per ancestor (outermost first), each `style:--c={shownColor(...)}`. NoteRow renders `.edge` with one 4 px `span` per member of `[...ancestors(first), first]`. TagMenu renders the tree depth-first with indent per level, Stream first; "new tag" creates at top level, or inside the highlighted tag when one is highlighted (highlight = keyboard focus or hover).

- [ ] **Step 1: Failing e2e tests:** `'a pill shows a dot per outer tag'` (tag c in a › b: two `.dot`s, colors equal the shown colors of a then b); `'a row edge has a stripe per level'` (three spans); `'the tag menu lists nested tags as a tree'` (c indented under b under a); `'a new tag from the menu goes inside the highlighted tag'`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** the two spec files → pass.
- [ ] **Step 5: Commit** `git commit -m "tags: ancestor dots and striped edges"`

### Task 6: Membrane geometry

**Files:**
- Create: `app/src/lib/model/membranes.ts`, `app/src/lib/model/membranes.test.ts`

**Interfaces:**
- Consumes: `childrenOf`, `levelsBelow`.
- Produces:
  - `LEAF_R = 34` (px, a leaf bubble's radius at scale 1); `radiusOf(tags, id): number`: leaf = `LEAF_R`; membrane = smallest radius enclosing its children at their `px`/`py` plus `PAD = 14`, never below `1.6 × largest child radius`.
  - `placeChildren(tags, id): Map<string, { px: number; py: number }>`: every child's position; children with null/missing `px`/`py` get a free spot (no overlap with siblings, fully inside the rim); existing positions are kept.
  - `spotInside(tags, id, at: { px: number; py: number }, r: number): { px: number; py: number }`: nearest free spot to `at` for a new or dropped child of radius `r`.
  - `membraneAt(tags, level: string | null, point: Point, centers: Map<string, Point>): string | null`: innermost membrane containing `point`, or `level`.

- [ ] **Step 1: Failing tests:** `radiusOf` leaf = 34; a membrane with three leaves encloses all three (`hypot(px,py)·R + r ≤ R` for each); `placeChildren` gives non-overlapping circles for 8 children with no positions; a child with missing `px`/`py` (old-build write) is placed, not left at 0,0 on top of a sibling (Review Focus 3); `spotInside` avoids an occupied spot; `membraneAt` returns the innermost of two nested membranes.
- [ ] **Step 2: Run** `npx vitest run src/lib/model/membranes.test.ts` → FAIL. **Step 3: Implement.** **Step 4: Run** → pass.
- [ ] **Step 5: Commit** `git commit -m "tags: membrane geometry"`

### Task 7: Desktop canvas: membranes, zoom, stepping out

**Files:**
- Modify: `app/src/lib/ui/TagCanvas.svelte`, `app/src/lib/ui/TagInspector.svelte`
- Test: `app/e2e/tags.spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 6.
- Produces: canvas state `level: string | null` (the membrane in view; `null` = all tags). Breadcrumb `All tags › … › level`, each crumb a button setting `level`.

Behavior (from the spec, decided):
- At `level`, draw `childrenOf(level)` full size; each child with children draws as a membrane with its own children inside (recursively, scaled), ancestors of `level` as faint rims.
- Drag a bubble: drop target = `membraneAt(point)`; if `canFile`, `fileTag(id, target, spotInside(...))`; else the drop doesn't take. Dropping on empty space at the current level just moves it (`x`/`y` at top level, `px`/`py` inside a membrane).
- Double-click inside a child membrane (not on one of its children) or Enter on a selected membrane → `level = that id`. Double-click on empty space at the current level → new tag there, inside `level`.
- Click (no drag) on empty space outside the current membrane → `level = parentOf(level)` and clear the selection. Drag there box-selects. Esc → step out; Esc at `null` closes the editor as today.
- Selection, box-select, Tidy, rename, delete, undo/redo act only on `childrenOf(level)`. Inspector: several selected → `Group them` (`AppState.nestTags`, rename field opens on the new tag); `Take out` shown only when `level !== null`.
- "+ Tag" creates inside `level` at `spotInside`.

- [ ] **Step 1: Failing e2e tests:** `'dropping a bubble inside another nests it'`; `'dropping a tag into its own child does nothing'`; `'double-click a membrane zooms in and the breadcrumb steps back'`; `'clicking outside the membrane steps out one level'`; `'Esc steps out, then closes'`; `'a new tag while zoomed goes inside'`; `'group them and take out'`; `'a synced loop still renders'` (seed tags a↔b via the repo, canvas shows one of them at top level, Review Focus 1).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `npx playwright test e2e/tags.spec.ts` → pass.
- [ ] **Step 5: Commit** `git commit -m "canvas: membranes and zoom"`

### Task 8: Phone Tags tab

**Files:**
- Modify: `app/src/lib/ui/TagSheet.svelte`
- Test: `app/e2e/tags.spec.ts` (phone project), `app/e2e/touch.ts` helpers as needed

**Interfaces:**
- Consumes: Tasks 1, 2, 6; the same `level` + breadcrumb pattern as Task 7.

Behavior: bubbles inside bubbles, still; breadcrumb on top. Tap a bubble with children → zoom into it. Long-press (500 ms, no movement) any bubble → its bottom sheet. Tap on empty space outside the current bubble → step out. Drag a bubble into another → `fileTag` if `canFile`; into open space → files at the current level. Sheet: `In group` chips become `Inside` chips — `Top` plus every tag except itself and `descendantIds` of it, current parent pressed.

- [ ] **Step 1: Failing e2e tests (phone):** `'tap zooms into a bubble with tags inside'`; `'long-press opens the sheet'`; `'tap outside steps out'`; `'Inside chips leave out the tag and its descendants'`; `'dragging a bubble into its own child does nothing'` (Review Focus 5).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → pass.
- [ ] **Step 5: Commit** `git commit -m "phone tags: nest and zoom"`

### Task 9: Triage bubbles

**Files:**
- Modify: `app/src/lib/ui/TagSpace.svelte`, `app/src/lib/gestures/drops.ts` (chip)
- Test: `app/e2e/bubbles.spec.ts`, `app/e2e/triage.spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 6.
- Produces: `TagSpace` state `level`. `HOLD_ZOOM = 500` ms.

Behavior: tops float as today, children inside, any depth. Drag mode: chip held over a membrane `HOLD_ZOOM` ms → `level` = that membrane; chip moved out past the current rim → step out; release → tag with the innermost bubble under the finger. Tap mode: tap a bubble with children → zoom; tap a leaf → tag; long-press a bubble with children → tag with it.

- [ ] **Step 1: Failing e2e tests:** `'holding the chip over a membrane zooms in'`; `'releasing tags with the innermost bubble'`; `'moving out past the rim zooms out'`; `'tap mode: tap zooms, tap a leaf tags, long-press tags a parent'`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** the two spec files → pass.
- [ ] **Step 5: Commit** `git commit -m "triage: nested bubbles"`

### Task 10: Ship (controller, with Vivian)

**Files:**
- Modify: `app/src-tauri/src/lib.rs` (log each updater step at `info`: checked/none, downloaded, waiting for hidden, installing), version files (`package.json`, `Cargo.toml`, `Cargo.lock`, `package-lock.json`) → `0.1.2`
- Modify: `docs/superpowers/specs/2026-12-05-notes-app-design.md` (point Organization at the nested-tags spec)

- [ ] **Step 1:** Full suites: `npx vitest run`, `npm run check`, `npx prettier --check .`, `npx playwright test`, `npm run test:prod`, `npm run test:sync` → all pass. Windows type-check with the stub compilers (`cargo check --target x86_64-pc-windows-msvc`) → 0 errors.
- [ ] **Step 1a: Guard for Plan 4.** `PlainEditor` and `TriageEditor` open a note whose `type` isn't `plain` read-only (`readonly` textarea; no `editContent`). Test first: e2e seeds a `rich` note with JSON content, types into it, and the content is unchanged. Commit `editor: other types read-only`.
- [ ] **Step 2: Old-build check:** seed a 3-deep tree with `px`/`py`, load it in a build of `v0.1.1` (`git worktree` at the tag, `npm run build`, preview on a free port other than 4173), open Projects and Tags, then read the tags back: `parent`, `px`, `py` unchanged.
- [ ] **Step 3:** With Vivian's go-ahead: merge, push, `npm run deploy`, tag `v0.1.2`, watch the release.
- [ ] **Step 4: Commit** `git commit -m "v0.1.2"`
