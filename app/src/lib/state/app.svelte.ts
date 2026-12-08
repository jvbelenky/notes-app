import type { Repo } from '../db/idb';
import type { MetaField, Note, NoteType, Tag, Version } from '../model/types';
import { contentEdit, newNote, orderBetween } from '../model/edits';
import * as life from '../model/lifecycle';
import * as tagRules from '../model/tags';
import { createHistory, META_KEYS, snapshot, type Snapshot } from './history';

export interface UiState {
	currentId: string | null;
	view: 'notes' | 'archive' | 'trash';
	screen: 'list' | 'note' | 'triage' | 'tags';
	listView: 'recent' | 'projects';
	compact: boolean;
	railWidth: number;
	railHidden: boolean;
	expanded: string[];
	theme: 'system' | 'light' | 'dark';
	textSize: number;
	dateFormat: string;
	showTypeIcon: boolean;
}

export type Answer =
	'now' | 'snooze' | 'letGo' | 'restore' | 'trash' | 'untrash' | 'deleteForGood' | 'done';

export type SyncStatus = 'off' | 'idle' | 'syncing' | 'offline' | 'refused';

/** A tag the server says is gone. */
export interface RemovedTag {
	id: string;
	deleted: true;
}

export type WriteListener = (key: string, local: boolean) => void;

/** A note's content as it was before an edit. */
export type Before = Pick<Note, 'type' | 'title' | 'content' | 'editedAt'>;
export type EditListener = (id: string, before: Before) => void;
export type UiListener = (key: keyof UiState) => void;

/** The server's versions while syncing; neither call throws. */
export interface VersionServer {
	versions(noteId: string): Promise<Version[]>;
	dismiss(id: string): Promise<void>;
}

export interface Toast {
	text: string;
	undo?: () => void;
}

const DEFAULT_UI: UiState = {
	currentId: null,
	view: 'notes',
	screen: 'list',
	listView: 'recent',
	compact: false,
	railWidth: 280,
	railHidden: false,
	expanded: [],
	theme: 'system',
	textSize: 15,
	dateFormat: 'MMM D, h:mm A',
	showTypeIcon: true
};

/** Fields stamped in fieldTimes: the undoable ones, plus conflict, which undo leaves alone. */
const META_FIELDS = new Set<string>([...META_KEYS.filter((k) => k !== 'deleted'), 'conflict']);
const SAVE_DELAY = 300;

export class AppState {
	notes = $state<Note[]>([]);
	tags = $state<Tag[]>([]);
	ui = $state<UiState>({ ...DEFAULT_UI });
	toast = $state<Toast | null>(null);
	canUndo = $state(false);
	canRedo = $state(false);
	sync = $state({ status: 'off' as SyncStatus });

	/** The tag made last: `version` after making it, `depth` of history before. */
	private addedTag: { id: string; version: number; depth: number } | null = null;
	/** Told `note:<id>` / `tag:<id>` after each write lands (quiet remote ones excepted). */
	private writeListeners = new Set<WriteListener>();
	private editListeners = new Set<EditListener>();
	private uiListeners = new Set<UiListener>();
	/** Set while sync is set up: History asks it for versions only the server holds. */
	versionServer: VersionServer | null = null;
	private batching = false;
	private batchDepth = 0;
	private repo: Repo | null = null;
	private now: () => number = Date.now;
	private history = createHistory();
	private pendingSaves = new Map<string, ReturnType<typeof setTimeout>>();
	private writes = new Set<Promise<void>>();
	/** Counts writes started, so a reader can tell whether any began while it was reading. */
	writeSeq = 0;

	/**
	 * Calls `fn` with each write's key once it lands, and whether it was a local change (one
	 * marked for pushing) rather than a remote one. Returns a function that stops it.
	 */
	addWriteListener(fn: WriteListener): () => void {
		this.writeListeners.add(fn);
		return () => this.writeListeners.delete(fn);
	}

	/** Calls `fn` on each content edit, as it happens, with the content from before it. */
	addEditListener(fn: EditListener): () => void {
		this.editListeners.add(fn);
		return () => this.editListeners.delete(fn);
	}

	/** Calls `fn` with each ui key set. */
	addUiListener(fn: UiListener): () => void {
		this.uiListeners.add(fn);
		return () => this.uiListeners.delete(fn);
	}

	async init(repo: Repo, now: () => number = Date.now): Promise<void> {
		this.repo = repo;
		this.now = now;
		const data = await repo.loadAll();
		this.notes = data.notes;
		this.tags = data.tags;
		const ui = { ...DEFAULT_UI } as Record<string, unknown>;
		for (const k of Object.keys(DEFAULT_UI)) {
			if (data.ui[k] !== undefined) ui[k] = data.ui[k];
		}
		this.ui = ui as unknown as UiState;
		for (const id of life.expiredTrash(this.notes, now())) {
			const n = this.note(id)!;
			Object.assign(n, life.deleteForGood(n));
			this.saveNote(n);
		}
	}

	createNote(): Note {
		let n = this.notes.find((x) => life.placeOf(x) === 'live' && life.isBlank(x));
		if (n) {
			// a reused blank note is new again: on top of the Stream, untagged, fresh to triage
			const now = this.now();
			const fieldTimes = { ...n.fieldTimes };
			for (const k of META_FIELDS) fieldTimes[k as MetaField] = now;
			Object.assign(n, { ...newNote(n.id, now), fieldTimes }); // resets conflict to null too
			this.history.forget(n.id);
		} else {
			this.notes.push(newNote(crypto.randomUUID(), this.now()));
			n = this.notes[this.notes.length - 1];
		}
		this.saveNote(n);
		this.setUi('currentId', n.id);
		return n;
	}

	editContent(id: string, change: { content?: string; title?: string; type?: NoteType }): void {
		const n = this.note(id);
		if (!n) return;
		const before: Before = {
			type: n.type,
			title: n.title,
			content: n.content,
			editedAt: n.editedAt
		};
		for (const fn of this.editListeners) {
			try {
				fn(id, before);
			} catch (e) {
				console.error(e);
			}
		}
		Object.assign(n, contentEdit(n, change, this.now()));
		clearTimeout(this.pendingSaves.get(id));
		this.pendingSaves.set(
			id,
			setTimeout(() => {
				this.pendingSaves.delete(id);
				this.saveContent(n);
			}, SAVE_DELAY)
		);
	}

	/** Resolves once every write in flight has landed (or failed). */
	async settled(): Promise<void> {
		while (this.writes.size > 0) await Promise.all(this.writes);
	}

	/** Writes debounced edits now and waits for every write in flight. */
	async flush(): Promise<void> {
		for (const [id, timer] of this.pendingSaves) {
			clearTimeout(timer);
			const n = this.note(id);
			if (n) this.saveContent(n);
		}
		this.pendingSaves.clear();
		await Promise.all(this.writes);
	}

	/** Dev/e2e only: swaps in a whole data set and persists it. */
	seed(notes: Note[], tags: Tag[]): void {
		for (const old of this.notes) {
			if (!notes.some((n) => n.id === old.id))
				this.saveNote({ ...$state.snapshot(old), deleted: true });
		}
		this.notes = notes;
		this.replaceTags(tags);
		for (const n of this.notes) this.saveNote(n);
		if (!this.notes.some((n) => n.id === this.ui.currentId)) this.setUi('currentId', null);
	}

	// ── sync ──────────────────────────────────────────────────────

	/** A plain copy of a note as it is now, including unsaved typing. */
	noteSnapshot(id: string): Note | undefined {
		const n = this.note(id);
		return n && $state.snapshot(n);
	}

	tagSnapshot(id: string): Tag | undefined {
		const t = this.tags.find((x) => x.id === id);
		return t && $state.snapshot(t);
	}

	/**
	 * Swaps in items merged with the server, as they are: no history, no restamping, not marked
	 * for pushing. A note with a pending save is left alone (its typing stays on screen and is
	 * pushed once saved). Resolves once written, with the ids of the notes left alone.
	 */
	async applyRemote(
		notes: Note[],
		tags: (Tag | RemovedTag)[],
		opts: { quiet?: boolean } = {}
	): Promise<string[]> {
		// quiet: the data came from storage itself, so apply it to memory only
		const put = (op: (r: Repo) => Promise<void>, k: string) =>
			opts.quiet ? Promise.resolve() : this.write(op, k, false);
		const kept: string[] = [];
		const writes: Promise<void>[] = [];
		for (const r of notes) {
			if (this.pendingSaves.has(r.id)) {
				kept.push(r.id);
				continue;
			}
			const n = this.note(r.id);
			if (n) Object.assign(n, structuredClone(r));
			else this.notes.push(structuredClone(r));
			const plain = $state.snapshot(this.note(r.id)!);
			writes.push(put((repo) => repo.putNote(plain, { remote: true }), `note:${r.id}`));
		}
		for (const r of tags) {
			const i = this.tags.findIndex((t) => t.id === r.id);
			if ('deleted' in r) {
				if (i >= 0) this.tags.splice(i, 1);
				writes.push(put((repo) => repo.deleteTag(r.id, { remote: true }), `tag:${r.id}`));
				continue;
			}
			if (i >= 0) this.tags[i] = structuredClone(r);
			else this.tags.push(structuredClone(r));
			const plain = structuredClone(r);
			writes.push(put((repo) => repo.putTag(plain, { remote: true }), `tag:${r.id}`));
		}
		await Promise.all(writes);
		return kept;
	}

	// ── versions ──────────────────────────────────────────────────

	/** Versions kept on this device, newest first. */
	async localVersions(noteId: string): Promise<Version[]> {
		return (await this.repo?.versionsOf(noteId)) ?? [];
	}

	/** Versions the server holds, when syncing; [] otherwise. */
	async serverVersions(noteId: string): Promise<Version[]> {
		return (await this.versionServer?.versions(noteId)) ?? [];
	}

	/**
	 * Keeps the current content as a version, then edits the note to `v`; the toast's Undo
	 * edits it back. Resolves once the kept version is written.
	 */
	async restoreVersion(v: Version): Promise<void> {
		const n = this.note(v.noteId);
		if (!n) return;
		const before = { type: n.type, title: n.title, content: n.content };
		const kept: Version = {
			id: crypto.randomUUID(),
			noteId: n.id,
			createdAt: n.editedAt,
			kind: 'auto',
			...before,
			dismissed: false
		};
		const saved = life.isBlank(n) ? null : this.write((r) => r.putVersion(kept));
		const restored = { type: v.type, title: v.title, content: v.content };
		this.editContent(n.id, restored);
		// typed over since: Undo would lose that typing, so it only closes the toast
		const undo = () => {
			const now = this.note(n.id);
			if (
				now &&
				(Object.keys(restored) as (keyof typeof restored)[]).every((k) => now[k] === restored[k])
			)
				this.editContent(n.id, before);
			else if (this.toast?.undo === undo) this.toast = null;
		};
		this.toast = { text: 'Restored', undo };
		await saved;
	}

	/** Puts the other side's copy away: marked dismissed here and on the server. */
	async dismissConflict(noteId: string): Promise<void> {
		const id = this.note(noteId)?.conflict;
		if (!id) return;
		this.patch(noteId, { conflict: null });
		const v = (await this.localVersions(noteId)).find((x) => x.id === id);
		// written again, it is pushed again, and the push tells the server too
		if (v && !v.dismissed) await this.write((r) => r.putVersion({ ...v, dismissed: true }));
		await this.versionServer?.dismiss(id);
	}

	// ── organising ────────────────────────────────────────────────

	setTags(id: string, tagIds: string[]): void {
		const n = this.note(id);
		if (!n) return;
		const text = tagIds.length < n.tags.length ? 'Untagged' : 'Tagged';
		this.organise(text, () => this.patch(id, { tags: [...tagIds] }));
	}

	toggleTag(id: string, tagId: string): void {
		const n = this.note(id);
		if (!n) return;
		const has = n.tags.includes(tagId);
		this.setTags(id, has ? n.tags.filter((t) => t !== tagId) : [...n.tags, tagId]);
	}

	reorder(id: string, above: string | null, below: string | null): void {
		const order = orderBetween(
			above === null ? null : (this.note(above)?.order ?? null),
			below === null ? null : (this.note(below)?.order ?? null)
		);
		this.organise('Moved', () => this.patch(id, { order }));
	}

	answer(id: string, a: Answer): void {
		const n = this.note(id);
		if (!n) return;
		const now = this.now();
		const [patch, text]: [Partial<Note>, string] =
			a === 'now'
				? [life.answerNow(n), 'In Now']
				: a === 'snooze'
					? [life.answerSnooze(n, now), `Snoozed · ${life.ladderLabel(n)}`]
					: a === 'letGo'
						? [life.answerLetGo(n), 'Archived']
						: a === 'done'
							? [life.answerLetGo(n), 'Done']
							: a === 'restore'
								? [life.restore(n, now), 'Restored']
								: a === 'trash'
									? [life.toTrash(n, now), 'Trashed']
									: a === 'untrash'
										? [life.untrash(n), 'Back in Archive']
										: [life.deleteForGood(n), 'Deleted'];
		this.organise(text, () => this.patch(id, patch));
	}

	snoozeUntil(id: string, at: number): void {
		const n = this.note(id);
		if (!n) return;
		this.organise('Snoozed', () => this.patch(id, life.snoozeUntil(n, at)));
	}

	nextStep(id: string): void {
		const n = this.note(id);
		if (!n) return;
		const text = { live: 'Archived', archived: 'Trashed', trashed: 'Deleted', gone: 'Deleted' }[
			life.placeOf(n)
		];
		this.organise(text, () => this.patch(id, life.nextStep(n, this.now())));
	}

	emptyTrash(): void {
		const trashed = this.notes.filter((n) => life.placeOf(n) === 'trashed');
		if (trashed.length === 0) return;
		this.organise('Trash emptied', () => {
			for (const n of trashed) this.patch(n.id, life.deleteForGood(n));
		});
	}

	// ── tags ──────────────────────────────────────────────────────

	addTag(t: Partial<Tag> & { name: string; group?: boolean }): Tag {
		const tag: Tag = {
			id: crypto.randomUUID(),
			color: tagRules.nextColor(this.tags),
			parent: null,
			group: false,
			order: tagRules.lastOrder(this.tags),
			x: null,
			y: null,
			changedAt: 0,
			...t
		};
		const depth = this.stepDepth();
		this.changeTags(() => [...this.tags, tag]);
		this.addedTag = { id: tag.id, version: this.history.version, depth };
		return this.tags.find((x) => x.id === tag.id)!;
	}

	/**
	 * Takes back a tag (or a group) made last and left unnamed, with every change
	 * since, leaving no toast and nothing that could bring it back. A group made by
	 * grouping lets its tags go again.
	 */
	discardNewTag(id: string): void {
		// only roll history back while the making is still in it; undoing past it forgets it
		const made =
			this.addedTag?.id === id && this.tags.some((t) => t.id === id) ? this.addedTag : null;
		this.addedTag = null;
		const before = made ? this.history.dropTo(made.depth) : null;
		if (before) this.travel(before);
		else {
			this.replaceTags(this.tags.filter((t) => t.id !== id));
			this.history.clearRedo();
		}
		this.toast = null;
		this.syncHistory();
	}

	/** Naming a tag just made is part of making it: one step of history. */
	renameTag(id: string, name: string): void {
		const next = () => this.tags.map((t) => (t.id === id ? { ...t, name } : t));
		if (this.isFresh(id)) this.replaceTags(next());
		else this.changeTags(next);
	}

	/** Recoloring a group recolors the tags filed in it. */
	recolorTag(id: string, color: string): void {
		this.changeTags(() =>
			this.tags.map((t) => (t.id === id || t.parent === id ? { ...t, color } : t))
		);
	}

	fileTag(id: string, groupId: string | null): void {
		this.changeTags(() => tagRules.fileTag(this.tags, id, groupId));
	}

	/** Files a project into a group from the list, at the group's end. */
	fileProject(id: string, groupId: string): void {
		const order = tagRules.lastOrder(tagRules.childrenOf(this.tags, groupId));
		this.organise('Moved', () =>
			this.replaceTags(
				tagRules.fileTag(this.tags, id, groupId).map((t) => (t.id === id ? { ...t, order } : t))
			)
		);
	}

	/** Puts a project between two siblings (listed lowest order first). */
	reorderTag(id: string, above: string | null, below: string | null): void {
		const at = (x: string | null) =>
			x === null ? null : (this.tags.find((t) => t.id === x)?.order ?? null);
		// tags run lowest order first, the opposite of notes, so the neighbours swap
		const order = orderBetween(at(below), at(above));
		this.organise('Moved', () =>
			this.replaceTags(this.tags.map((t) => (t.id === id ? { ...t, order } : t)))
		);
	}

	groupTags(ids: string[]): Tag {
		const groupId = crypto.randomUUID();
		const depth = this.stepDepth();
		this.changeTags(() => tagRules.groupTags(this.tags, ids, groupId));
		this.addedTag = { id: groupId, version: this.history.version, depth };
		return this.tags.find((t) => t.id === groupId)!;
	}

	/** null takes it off the canvas, to be laid out again in free space. */
	moveTagOnCanvas(id: string, x: number | null, y: number | null): void {
		this.changeTags(() => this.tags.map((t) => (t.id === id ? { ...t, x, y } : t)));
	}

	/** Lays out tags that had no place; not a change of its own, so nothing to undo. */
	placeTags(at: Record<string, { x: number; y: number }>): void {
		if (Object.keys(at).length === 0) return;
		this.replaceTags(this.tags.map((t) => (at[t.id] ? { ...t, ...at[t.id] } : t)));
	}

	/**
	 * Runs several tag changes as one step of history; with text, a toast offers
	 * Undo. A change that changes nothing leaves no step and no toast.
	 */
	editTags(text: string | null, change: () => void): void {
		if (this.batching) return change();
		const before = JSON.stringify(this.snap());
		this.batchDepth = this.history.depth;
		const run = () => {
			this.batching = true;
			try {
				change();
			} finally {
				this.batching = false;
			}
		};
		if (text !== null) this.organise(text, run);
		else {
			this.history.record(this.snap());
			run();
		}
		if (JSON.stringify(this.snap()) === before) {
			this.history.dropLast();
			if (text !== null) this.toast = null;
		}
		this.syncHistory();
	}

	deleteTags(ids: string[]): void {
		this.organise('Deleted', () => {
			const { tags, notePatches } = tagRules.deleteTags(this.tags, this.notes, ids);
			this.replaceTags(tags);
			for (const [id, p] of notePatches) this.patch(id, p);
		});
	}

	// ── history ───────────────────────────────────────────────────

	undo(): boolean {
		const moved = this.travel(this.history.undo(this.snap()));
		if (this.addedTag && this.history.depth <= this.addedTag.depth) this.addedTag = null;
		return moved;
	}

	redo(): boolean {
		return this.travel(this.history.redo(this.snap()));
	}

	setUi<K extends keyof UiState>(k: K, v: UiState[K]): void {
		this.ui[k] = v;
		this.write((r) => r.putUi(k, $state.snapshot(this.ui[k])));
		for (const fn of this.uiListeners) {
			try {
				fn(k);
			} catch (e) {
				console.error(e);
			}
		}
	}

	// ── internals ─────────────────────────────────────────────────

	private note(id: string): Note | undefined {
		return this.notes.find((n) => n.id === id);
	}

	private snap(): Snapshot {
		return snapshot($state.snapshot(this.notes), $state.snapshot(this.tags));
	}

	/** History's depth before the step being made now. */
	private stepDepth(): number {
		return this.batching ? this.batchDepth : this.history.depth;
	}

	private isFresh(id: string): boolean {
		return this.addedTag?.id === id && this.addedTag.version === this.history.version;
	}

	private syncHistory(): void {
		this.canUndo = this.history.canUndo;
		this.canRedo = this.history.canRedo;
	}

	/**
	 * Records history, runs the change, and shows a toast with Undo. The Undo
	 * only reverts this change: if history moved on since, it just clears the toast.
	 */
	private organise(text: string, change: () => void): void {
		if (this.batching) return change();
		this.history.record(this.snap());
		change();
		this.syncHistory();
		const version = this.history.version;
		// Compare the closure, not the toast: $state hands back a proxy of the
		// object, but functions are stored as-is.
		const undo = () => {
			if (this.history.version === version) this.undo();
			else if (this.toast?.undo === undo) this.toast = null;
		};
		this.toast = { text, undo };
	}

	private changeTags(next: () => Tag[]): void {
		if (this.batching) return this.replaceTags(next());
		this.history.record(this.snap());
		this.replaceTags(next());
		this.syncHistory();
	}

	/** Applies an organising patch, stamping fieldTimes for each MetaField it sets. */
	private patch(id: string, p: Partial<Note>): void {
		const n = this.note(id);
		if (!n) return;
		const now = this.now();
		Object.assign(n, p);
		for (const k of Object.keys(p)) {
			if (META_FIELDS.has(k)) n.fieldTimes[k as MetaField] = now;
		}
		this.saveNote(n);
	}

	private travel(s: Snapshot | null): boolean {
		if (!s) return false;
		this.replaceTags(s.tags.map((t) => ({ ...t })));
		for (const n of this.notes) {
			const meta = s.notes[n.id];
			if (!meta) continue;
			const changed: Partial<Note> = {};
			for (const k of META_KEYS) {
				if (JSON.stringify(n[k]) !== JSON.stringify(meta[k])) {
					(changed as Record<string, unknown>)[k] = k === 'tags' ? [...meta.tags] : meta[k];
				}
			}
			if (Object.keys(changed).length > 0) this.patch(n.id, changed);
		}
		this.syncHistory();
		return true;
	}

	/** Swaps in a new tag list and persists only what changed. */
	private replaceTags(next: Tag[]): void {
		const before = new Map($state.snapshot(this.tags).map((t) => [t.id, JSON.stringify(t)]));
		const now = this.now();
		this.tags = next;
		for (const t of this.tags) {
			if (before.get(t.id) !== JSON.stringify(t)) {
				t.changedAt = now;
				this.saveTag(t);
			}
			before.delete(t.id);
		}
		for (const id of before.keys()) this.write((r) => r.deleteTag(id), `tag:${id}`);
	}

	private saveNote(n: Note): void {
		const plain = $state.snapshot(n);
		this.write((r) => r.putNote(plain), `note:${n.id}`);
	}

	/** Saves a note after a content edit, which also marks its content for pushing. */
	private saveContent(n: Note): void {
		const plain = $state.snapshot(n);
		this.write((r) => r.putNote(plain, { content: true }), `note:${n.id}`);
	}

	private saveTag(t: Tag): void {
		const plain = $state.snapshot(t);
		this.write((r) => r.putTag(plain), `tag:${t.id}`);
	}

	/** Fire-and-forget write; a failure shows its "Not saved" message. Resolves either way. */
	private write(op: (r: Repo) => Promise<void>, key?: string, local = true): Promise<void> {
		if (!this.repo) return Promise.resolve();
		this.writeSeq++;
		const p = op(this.repo).then(
			() => {
				if (!key) return;
				for (const fn of this.writeListeners) {
					try {
						fn(key, local);
					} catch (e) {
						console.error(e);
					}
				}
			},
			() => {
				this.toast = { text: 'Not saved' };
			}
		);
		this.writes.add(p);
		p.finally(() => this.writes.delete(p));
		return p;
	}
}

export const app = new AppState();
export default app;
