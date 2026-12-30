import { applyItem, type InboxItem } from '../claude/apply';
import { UNMARK_SKEW, UNMARKED_FOR, unmarkedAt } from '../claude/unmarked';
import { normNote, type Repo } from '../db/idb';
import type { MetaField, Note, NoteType, Tag, Version } from '../model/types';
import { contentEdit, newNote, orderBetween } from '../model/edits';
import { convertContent } from '../model/convert';
import * as life from '../model/lifecycle';
import { getEditor } from '../ui/editorHandle';
import * as tagRules from '../model/tags';
import * as tree from '../model/tree';
import { META_FIELDS as MERGED_FIELDS, sameSynced } from '../sync/merge';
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
	/** Snoozed notes in the list: faded in place, or tucked into a closed Snoozed group. */
	snoozedNotes: 'fade' | 'tuck';
	/** The Snoozed groups left open: 'recent', 'stream' or a project's tag id. */
	snoozedOpen: string[];
}

export type Answer =
	'keep' | 'snooze' | 'letGo' | 'restore' | 'trash' | 'untrash' | 'deleteForGood';

export type SyncStatus = 'off' | 'idle' | 'syncing' | 'offline' | 'refused';

/** A tag the server says is gone. */
export interface RemovedTag {
	id: string;
	deleted: true;
}

export type WriteListener = (key: string, local: boolean) => void;

/** A note's content as it was before an edit. */
export type Before = Pick<Note, 'type' | 'title' | 'content'>;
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
	showTypeIcon: true,
	snoozedNotes: 'fade',
	snoozedOpen: []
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
	/** Per note, the editedAt of the stored copy this tab's content grew from. */
	private baseAt = new Map<string, number>();
	/** Notes with content edits not yet handed to a write. */
	private unsaved = new Set<string>();
	private writes = new Set<Promise<void>>();
	/** Per note, its last conversion: what it held before and what the conversion made. */
	private conversions = new Map<string, { before: Before; made: Before }>();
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
		this.tags = tree.withGroupFlags(data.tags);
		for (const n of data.notes) this.baseAt.set(n.id, n.editedAt);
		const ui = { ...DEFAULT_UI } as Record<string, unknown>;
		for (const k of Object.keys(DEFAULT_UI)) {
			if (data.ui[k] !== undefined) ui[k] = data.ui[k];
		}
		if (ui.snoozedNotes !== 'fade' && ui.snoozedNotes !== 'tuck') ui.snoozedNotes = 'fade';
		if (!Array.isArray(ui.snoozedOpen)) ui.snoozedOpen = [];
		this.ui = ui as unknown as UiState;
		// old Now notes get a next-morning return before anything renders; no toast, no undo
		for (const n of this.notes) {
			const p = life.convertNow(n, now());
			if (!p) continue;
			Object.assign(n, p); // stamped by convertNow itself, at the old answer
			this.saveNote(n);
		}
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
			for (const k of META_FIELDS)
				fieldTimes[k as MetaField] = after(now, fieldTimes[k as MetaField]);
			Object.assign(n, { ...newNote(n.id, now), fieldTimes }); // resets conflict to null too
			this.history.forget(n.id);
			this.unsaved.add(n.id);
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
		const before: Before = { type: n.type, title: n.title, content: n.content };
		for (const fn of this.editListeners) {
			try {
				fn(id, before);
			} catch (e) {
				console.error(e);
			}
		}
		Object.assign(n, contentEdit(n, change, this.now()));
		this.unsaved.add(id);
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
		this.notes = notes.map(normNote);
		this.replaceTags(tags);
		for (const n of this.notes) {
			// swapped in whole: written as given, even over a note of the same id
			this.baseAt.delete(n.id);
			this.saveNote(n);
		}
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
		opts: { quiet?: boolean; losers?: Map<string, Version>; mark?: Set<string> } = {}
	): Promise<string[]> {
		// quiet: the data came from storage itself, so apply it to memory only
		const put = (op: (r: Repo) => Promise<void>, k: string) =>
			opts.quiet ? Promise.resolve() : this.write(op, k, false);
		// marked: merged into something the server lacks, so stored as to be pushed
		const remote = (k: string) => !opts.mark?.has(k);
		const kept: string[] = [];
		const writes: Promise<void>[] = [];
		for (const r of notes) {
			if (this.pendingSaves.has(r.id)) {
				kept.push(r.id);
				continue;
			}
			const n = this.note(r.id);
			// what this tab last read from storage: another tab may have stored more since
			const base = this.baseAt.get(r.id);
			// an old client's Now answer: converted here too, stamped as on load
			const c = structuredClone(r);
			Object.assign(c, life.convertNow(c, this.now()));
			if (n) Object.assign(n, c);
			else this.notes.push(c);
			this.baseAt.set(r.id, r.editedAt);
			this.unsaved.delete(r.id);
			const plain = $state.snapshot(this.note(r.id)!);
			// the other side's text goes in with the note, so neither is ever stored alone
			const version = opts.losers?.get(r.id);
			const over =
				opts.quiet || base === undefined ? undefined : { base, edited: true, now: this.now() };
			writes.push(
				put(async (repo) => {
					const stored = await repo.putNote(plain, {
						remote: remote(`note:${r.id}`),
						version,
						over
					});
					// another tab's text was kept: show what storage holds, unless typing began here
					const m = this.note(r.id);
					if (!m || sameSynced(stored, plain) || this.pendingSaves.has(r.id)) return;
					if (m.editedAt !== plain.editedAt) return;
					Object.assign(m, structuredClone(stored));
					this.baseAt.set(r.id, stored.editedAt);
				}, `note:${r.id}`)
			);
		}
		// a fresh array, never this.tags changed in place: tree indexes are keyed on the array
		const next = [...this.tags];
		for (const r of tags) {
			const i = next.findIndex((t) => t.id === r.id);
			if ('deleted' in r) {
				if (i >= 0) next.splice(i, 1);
				writes.push(put((repo) => repo.deleteTag(r.id, { remote: true }), `tag:${r.id}`));
				continue;
			}
			if (i >= 0) next[i] = structuredClone(r);
			else next.push(structuredClone(r));
			const plain = structuredClone(r);
			writes.push(
				put((repo) => repo.putTag(plain, { remote: remote(`tag:${r.id}`) }), `tag:${r.id}`)
			);
		}
		if (tags.length > 0) this.tags = tree.withGroupFlags(next);
		await Promise.all(writes);
		return kept;
	}

	/** For a note mid-typing: its content stays; each metadata field takes the newer side. */
	takeNewerMeta(other: Note): void {
		const n = this.note(other.id);
		if (!n) return;
		for (const f of MERGED_FIELDS) {
			if ((other.fieldTimes[f] ?? 0) > (n.fieldTimes[f] ?? 0)) {
				(n as unknown as Record<string, unknown>)[f] = structuredClone(other[f]);
				n.fieldTimes[f] = other.fieldTimes[f];
			}
		}
		if (other.deleted) n.deleted = true;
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
	 * Keeps the current content as a version, then edits the note to `v`.
	 * Resolves once the kept version is written.
	 */
	async restoreVersion(v: Version): Promise<void> {
		const n = this.note(v.noteId);
		if (!n) return;
		const before = { type: n.type, title: n.title, content: n.content };
		const kept: Version = {
			id: crypto.randomUUID(),
			noteId: n.id,
			createdAt: this.now(),
			kind: 'auto',
			...before,
			dismissed: false
		};
		const saved = life.isBlank(n) ? null : this.write((r) => r.putVersion(kept));
		const restored = { type: v.type, title: v.title, content: v.content };
		this.editContent(n.id, restored);
		await saved;
	}

	/**
	 * Keeps the current content as a conversion version (unless the note is blank), then edits
	 * the note to type `to`; undoConversion converts it back while nothing has changed since.
	 */
	convert(id: string, to: NoteType, opts: { content?: string } = {}): void {
		const n = this.note(id);
		if (!n) return;
		const before: Before = { type: n.type, title: n.title, content: n.content };
		if (!life.isBlank(n))
			this.write((r) =>
				r.putVersion({
					id: crypto.randomUUID(),
					noteId: id,
					createdAt: this.now(),
					kind: 'conversion',
					...before,
					dismissed: false
				})
			);
		const content = opts.content ?? convertContent(n, to).content;
		const made: Before = { type: to, title: n.title, content };
		this.editContent(id, { type: to, content });
		this.conversions.set(id, { before, made });
	}

	/** Undoes `id`'s last conversion; false when the note no longer holds what it made. */
	undoConversion(id: string): boolean {
		// an open board's change still in its save wait counts as typing over
		const ed = getEditor();
		if (ed?.noteId === id) ed.flush?.();
		const c = this.conversions.get(id);
		const n = this.note(id);
		// typed over since: undoing would lose that typing
		if (!c || !n || (Object.keys(c.made) as (keyof Before)[]).some((k) => n[k] !== c.made[k]))
			return false;
		this.conversions.delete(id);
		this.editContent(id, c.before);
		return true;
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
		this.organise(null, () => this.patch(id, { tags: [...tagIds] }));
	}

	toggleTag(id: string, tagId: string): void {
		const n = this.note(id);
		if (!n) return;
		const has = n.tags.includes(tagId);
		this.setTags(id, has ? n.tags.filter((t) => t !== tagId) : [...n.tags, tagId]);
	}

	/** Pins notes to the top of Recent, or unpins them; one step of history, no toast. */
	setPinned(ids: string | string[], pinned: boolean): void {
		const notes = this.many(typeof ids === 'string' ? [ids] : ids).filter(
			(n) => n.pinned !== pinned
		);
		if (notes.length === 0) return;
		const change = () => notes.forEach((n) => this.patch(n.id, { pinned }));
		if (this.batching) return change();
		this.history.record(this.snap());
		change();
		this.syncHistory();
	}

	/** Marks notes For Claude (live ones only), or unmarks them; one step of history, no toast. */
	setForClaude(ids: string | string[], on: boolean): void {
		const notes = this.many(typeof ids === 'string' ? [ids] : ids).filter(
			(n) => n.forClaude !== on && (!on || life.placeOf(n) === 'live')
		);
		if (notes.length === 0) return;
		const change = () => notes.forEach((n) => this.patch(n.id, { forClaude: on }));
		if (this.batching) return change();
		this.history.record(this.snap());
		change();
		this.syncHistory();
	}

	/**
	 * Applies what Claude did, as edits made here: a reply as a content edit (the text from before
	 * kept in History), a finish or snooze as organising, in one step of history. Each item is
	 * judged against its note as it was before the batch. An item lands only on a note marked
	 * For Claude, or unmarked here less than 7 days ago (`unmarked`: when, per note); a create
	 * always does. `edited` holds, per note, the editedAt Claude's last reply gave it. Returns
	 * that for each note replied to now, and the ids of items that failed (left out; the rest
	 * still land).
	 */
	applyClaude(
		items: InboxItem[],
		opts: { edited?: Record<string, number>; unmarked?: Record<string, number> } = {}
	): { edited: Record<string, number>; failed: string[] } {
		const { edited: claudeEditedAt = {}, unmarked = {} } = opts;
		const failed: string[] = [];
		// what an open board has not written yet is in the note first
		getEditor()?.flush?.();
		const now = this.now();
		const before = new Map<string, Note>();
		for (const { noteId } of items) {
			const n = noteId === null || before.has(noteId) ? undefined : this.noteSnapshot(noteId);
			if (n) before.set(n.id, n);
		}
		type Op =
			| { id: string; create: { title: string; content: string } }
			| { id: string; item: InboxItem; reply: boolean; meta: Partial<Note> };
		const ops: Op[] = [];
		// marked, or unmarked here lately and queued before that (give or take the clocks)
		const allowed = (id: string, createdAt: number) => {
			const n = before.get(id);
			if (!n) return false;
			if (n.forClaude && life.placeOf(n) === 'live') return true;
			// taken back (unmarked, archived, trashed): when, as this device saw it or as the note
			// says; a note never marked was never Claude's to answer
			const marked = n.forClaude || n.fieldTimes.forClaude !== undefined;
			const at = unmarked[id] ?? (marked ? unmarkedAt(n) : null);
			return at !== null && now - at <= UNMARKED_FOR && createdAt <= at + UNMARK_SKEW;
		};
		for (const item of items) {
			const id = item.noteId;
			try {
				if (item.kind !== 'create' && (id === null || !allowed(id, item.createdAt))) continue;
				const a = applyItem(
					id === null ? undefined : before.get(id),
					item,
					now,
					id === null ? undefined : claudeEditedAt[id]
				);
				if (a?.create) ops.push({ id: item.id, create: a.create });
				else if (a?.patch && id !== null) {
					const { content, editedAt: _at, ...meta } = a.patch;
					ops.push({ id, item, reply: content !== undefined, meta });
				}
			} catch (e) {
				console.warn("a change from Claude that can't be applied", e);
				failed.push(item.id);
			}
		}
		const edited: Record<string, number> = {};
		const one = (op: Op) => {
			if ('create' in op) {
				this.notes.push({ ...newNote(crypto.randomUUID(), now), ...op.create });
				this.saveContent(this.notes[this.notes.length - 1]);
				return;
			}
			const n = this.note(op.id);
			if (!n) return;
			if (op.reply) {
				// added to the note as it is now, so an earlier reply in the batch stays
				const r = applyItem($state.snapshot(n), { ...op.item, kind: 'reply' }, now);
				if (r?.patch?.content !== undefined) {
					this.keepVersion(n);
					this.editContent(op.id, { content: r.patch.content });
					edited[op.id] = n.editedAt;
				}
			}
			if (Object.keys(op.meta).length > 0) this.patch(op.id, op.meta);
		};
		const run = () => {
			for (const op of ops) {
				try {
					one(op);
				} catch (e) {
					console.warn("a change from Claude that can't be applied", e);
					failed.push('create' in op ? op.id : op.item.id);
				}
			}
		};
		const organising = ops.some((o) => 'meta' in o && Object.keys(o.meta).length > 0);
		if (organising) this.organise(null, run);
		else run();
		return { edited, failed };
	}

	reorder(id: string, above: string | null, below: string | null): void {
		const order = orderBetween(
			above === null ? null : (this.note(above)?.order ?? null),
			below === null ? null : (this.note(below)?.order ?? null)
		);
		this.organise(null, () => this.patch(id, { order }));
	}

	answer(id: string, a: Answer): void {
		const n = this.note(id);
		if (!n) return;
		const now = this.now();
		const patch: Partial<Note> =
			a === 'keep'
				? life.answerKeep(n, now)
				: a === 'snooze'
					? life.answerSnooze(n, life.ladderAt(n.snoozeStep, now))
					: a === 'letGo'
						? life.answerLetGo(n)
						: a === 'restore'
							? life.restore(n, now)
							: a === 'trash'
								? life.toTrash(n, now)
								: a === 'untrash'
									? life.untrash(n)
									: life.deleteForGood(n);
		// permanent deletion keeps its Undo toast; nothing else brings the note back
		this.organise(a === 'deleteForGood' ? 'Deleted' : null, () => this.patch(id, patch));
	}

	// ── several notes at once: each call is one step of history ──

	/** Archives the live notes among `ids`, or restores the archived ones. */
	answerMany(ids: string[], a: 'letGo' | 'restore'): void {
		const from = a === 'letGo' ? 'live' : 'archived';
		const notes = this.many(ids).filter((n) => life.placeOf(n) === from);
		if (notes.length === 0) return;
		const now = this.now();
		this.organise(null, () => {
			for (const n of notes)
				this.patch(n.id, a === 'letGo' ? life.answerLetGo(n) : life.restore(n, now));
		});
	}

	/**
	 * Sends notes dropped on one of the bubbles' targets: back from a snooze (as Keep does),
	 * to the Archive, or to the Trash. Notes it doesn't fit are left alone. No toast.
	 */
	sendMany(
		ids: string[],
		to: 'unsnooze' | 'pin' | 'unpin' | 'claude' | 'unclaude' | 'archive' | 'trash'
	): void {
		if (to === 'pin' || to === 'unpin') {
			const live = this.many(ids).filter((n) => life.placeOf(n) === 'live');
			this.setPinned(
				live.map((n) => n.id),
				to === 'pin'
			);
			return;
		}
		if (to === 'claude' || to === 'unclaude') {
			const live = this.many(ids).filter((n) => life.placeOf(n) === 'live');
			this.setForClaude(
				live.map((n) => n.id),
				to === 'claude'
			);
			return;
		}
		const now = this.now();
		const fits = (n: Note) =>
			to === 'unsnooze'
				? life.snoozedUntil(n, now) !== null
				: to === 'archive'
					? life.placeOf(n) === 'live'
					: life.placeOf(n) === 'live' || life.placeOf(n) === 'archived';
		const notes = this.many(ids).filter(fits);
		if (notes.length === 0) return;
		this.organise(null, () => {
			for (const n of notes)
				this.patch(
					n.id,
					to === 'unsnooze'
						? life.answerKeep(n, now)
						: to === 'archive'
							? life.answerLetGo(n)
							: life.toTrash(n, now)
				);
		});
	}

	/** Adds the tag to every note, or takes it off all when each already carries it itself. */
	tagMany(ids: string[], tagId: string): void {
		const notes = this.many(ids);
		if (notes.length === 0 || !this.tags.some((t) => t.id === tagId)) return;
		const off = notes.every((n) => n.tags.includes(tagId));
		this.organise(null, () => {
			for (const n of notes) {
				if (off) this.patch(n.id, { tags: n.tags.filter((t) => t !== tagId) });
				else if (!n.tags.includes(tagId)) this.patch(n.id, { tags: [...n.tags, tagId] });
			}
		});
	}

	/** Takes every tag off the notes, back to the Stream. */
	untagMany(ids: string[]): void {
		const notes = this.many(ids).filter((n) => n.tags.length > 0);
		if (notes.length === 0) return;
		this.organise(null, () => {
			for (const n of notes) this.patch(n.id, { tags: [] });
		});
	}

	/** Puts the notes between two neighbours, spread evenly, keeping their order among themselves. */
	reorderMany(ids: string[], above: string | null, below: string | null): void {
		const notes = this.many(ids).sort((a, b) => b.order - a.order);
		if (notes.length === 0) return;
		const at = (x: string | null) => (x === null ? null : (this.note(x)?.order ?? null));
		const hi = at(above);
		const lo = at(below);
		const k = notes.length;
		const orders: number[] = new Array(k);
		if (hi !== null && lo !== null) {
			for (let i = 0; i < k; i++) orders[i] = hi + ((lo - hi) * (i + 1)) / (k + 1);
		} else if (hi !== null) {
			let prev = hi;
			for (let i = 0; i < k; i++) prev = orders[i] = orderBetween(prev, null);
		} else {
			let next = lo;
			for (let i = k - 1; i >= 0; i--) next = orders[i] = orderBetween(null, next);
		}
		this.organise(null, () => notes.forEach((n, i) => this.patch(n.id, { order: orders[i] })));
	}

	snoozeUntil(id: string, at: number): void {
		const n = this.note(id);
		if (!n) return;
		this.organise(null, () => this.patch(id, life.answerSnooze(n, at)));
	}

	/** The note's next default snooze length, from its ladder: "tomorrow", "3 days", "1 week". */
	snoozeName(id: string): string {
		return life.ladderName(this.note(id)?.snoozeStep ?? 0);
	}

	nextStep(id: string): void {
		const n = this.note(id);
		if (!n) return;
		// only the step into permanent deletion keeps its Undo toast
		const gone = life.placeOf(n) === 'trashed' || life.placeOf(n) === 'gone';
		this.organise(gone ? 'Deleted' : null, () => this.patch(id, life.nextStep(n, this.now())));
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
			this.replaceTags(tree.deleteTags(this.tags, [], [id]).tags);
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

	/** Recolors only this tag; what is filed inside keeps its own color. */
	recolorTag(id: string, color: string): void {
		this.changeTags(() => this.tags.map((t) => (t.id === id ? { ...t, color } : t)));
	}

	/** Files a tag under another, or at the top level with null. */
	fileTag(id: string, into: string | null, at?: { px: number; py: number }): void {
		this.changeTags(() => tree.fileTag(this.tags, id, into, at));
	}

	/** Files a project into a group from the list, at the group's end. */
	fileProject(id: string, groupId: string): void {
		if (!tree.canFile(this.tags, id, groupId)) return;
		const order = tagRules.lastOrder(tree.childrenOf(this.tags, groupId));
		this.organise(null, () =>
			this.replaceTags(
				tree.fileTag(this.tags, id, groupId).map((t) => (t.id === id ? { ...t, order } : t))
			)
		);
	}

	/** Puts a project between two siblings (listed lowest order first). */
	reorderTag(id: string, above: string | null, below: string | null): void {
		const at = (x: string | null) =>
			x === null ? null : (this.tags.find((t) => t.id === x)?.order ?? null);
		// tags run lowest order first, the opposite of notes, so the neighbours swap
		const order = orderBetween(at(below), at(above));
		this.organise(null, () =>
			this.replaceTags(this.tags.map((t) => (t.id === id ? { ...t, order } : t)))
		);
	}

	/** Wraps tags in a new unnamed tag at their level. */
	nestTags(ids: string[]): Tag {
		const nestId = crypto.randomUUID();
		const depth = this.stepDepth();
		this.changeTags(() => tree.nestTags(this.tags, ids, nestId));
		this.addedTag = { id: nestId, version: this.history.version, depth };
		return this.tags.find((t) => t.id === nestId)!;
	}

	/** Moves each tag out of its parent into its grandparent. */
	takeOut(ids: string[]): void {
		this.changeTags(() => tree.takeOut(this.tags, ids));
	}

	/** Stores places inside a membrane (as shares of its radius); pair with a spotInside in one editTags. */
	placeInside(places: Map<string, { px: number; py: number }>): void {
		if (places.size === 0) return;
		this.changeTags(() =>
			this.tags.map((t) => {
				const p = places.get(t.id);
				return p ? { ...t, px: p.px, py: p.py } : t;
			})
		);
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
	 * Runs several tag changes as one step of history. A change that changes nothing
	 * leaves no step.
	 */
	editTags(change: () => void): void {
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
		this.history.record(this.snap());
		run();
		if (JSON.stringify(this.snap()) === before) {
			this.history.dropLast();
		}
		this.syncHistory();
	}

	deleteTags(ids: string[]): void {
		this.organise(null, () => {
			const { tags, notePatches } = tree.deleteTags(this.tags, this.notes, ids);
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

	/** The notes with these ids, each once, in the order given. */
	private many(ids: string[]): Note[] {
		return [...new Set(ids)].flatMap((id) => this.note(id) ?? []);
	}

	/** Keeps the note's content as it is now in History, unless it is blank. */
	private keepVersion(n: Note): void {
		if (life.isBlank(n)) return;
		const kept: Version = {
			id: crypto.randomUUID(),
			noteId: n.id,
			createdAt: this.now(),
			kind: 'auto',
			type: n.type,
			title: n.title,
			content: n.content,
			dismissed: false
		};
		this.write((r) => r.putVersion(kept));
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
	 * Records history, runs the change, and, with text, shows a toast with Undo (kept only for
	 * permanent deletion). The Undo only reverts this change: if history moved on since, it just
	 * clears the toast.
	 */
	private organise(text: string | null, change: () => void): void {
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
		if (text !== null) this.toast = { text, undo };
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
		const ft = n.fieldTimes;
		for (const k of Object.keys(p)) {
			if (META_FIELDS.has(k)) ft[k as MetaField] = after(now, ft[k as MetaField]);
		}
		// set together, never triageDue older than triage: a skewed clock must not leave a Keep
		// looking like an old Now answer (see convertNow)
		if ('triage' in p && 'triageDue' in p)
			ft.triageDue = Math.max(ft.triage ?? 0, ft.triageDue ?? 0);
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
		const before = new Map($state.snapshot(this.tags).map((t) => [t.id, t]));
		const now = this.now();
		// stamped before it is assigned, so no array already keyed in an index is changed
		const changed = new Set<string>();
		const stamped = tree.withGroupFlags(next).map((t) => {
			const old = before.get(t.id);
			before.delete(t.id);
			if (old && JSON.stringify(old) === JSON.stringify(t)) return t;
			changed.add(t.id);
			return { ...t, changedAt: after(now, Math.max(old?.changedAt ?? 0, t.changedAt ?? 0)) };
		});
		this.tags = stamped;
		for (const t of this.tags) if (changed.has(t.id)) this.saveTag(t);
		for (const id of before.keys()) this.write((r) => r.deleteTag(id), `tag:${id}`);
	}

	private saveNote(n: Note): void {
		this.saveLocal(n, false);
	}

	/** Saves a note after a content edit, which also marks its content for pushing. */
	private saveContent(n: Note): void {
		this.saveLocal(n, true);
	}

	/**
	 * Writes a note changed here over what is stored: if another tab (or its pull) stored other
	 * content since this tab's copy was read, that text is kept (see overStored), and what
	 * storage ends up holding comes back into this tab.
	 */
	private saveLocal(n: Note, content: boolean): void {
		const plain = $state.snapshot(n);
		const id = plain.id;
		// any typing so far goes with this write
		const edited = this.unsaved.delete(id) || content;
		const base = this.baseAt.get(id);
		// an edit (or a first write) is stored as it is: later writes grow from it
		if (edited || base === undefined) this.baseAt.set(id, plain.editedAt);
		const over = base === undefined ? undefined : { base, edited, now: this.now() };
		this.write(async (r) => {
			const stored = await r.putNote(plain, { content, over });
			const m = this.note(id);
			// written as given: nothing more to take in
			if (!m || sameSynced(stored, plain)) return;
			// stored content was kept: show it, unless typing here has started since
			if (
				stored.editedAt !== plain.editedAt &&
				m.editedAt === plain.editedAt &&
				!this.unsaved.has(id)
			) {
				m.type = stored.type;
				m.title = stored.title;
				m.content = stored.content;
				m.editedAt = stored.editedAt;
				this.baseAt.set(id, stored.editedAt);
			}
			this.takeNewerMeta(stored);
		}, `note:${id}`);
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

/** A stamp at `now`, but always after `prev`: an action taken after seeing a change beats it. */
const after = (now: number, prev: number | undefined) => Math.max(now, (prev ?? 0) + 1);

export const app = new AppState();
export default app;
