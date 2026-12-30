import type { MetaField, Note, Tag, Version } from '../model/types';

export interface MergeCtx {
	/** Local content has changes not yet agreed with the server. */
	localContentDirty: boolean;
	/** The editedAt both sides last held, or null if never synced. */
	agreedEditedAt: number | null;
	now: number;
	newId: () => string;
}

// Typed as a full record so adding a MetaField without listing it here is a compile error.
const META_FIELD_SET: Record<MetaField, true> = {
	tags: true,
	order: true,
	archived: true,
	pinned: true,
	forClaude: true,
	trashedAt: true,
	triage: true,
	triageDue: true,
	snoozeStep: true,
	conflict: true
};
export const META_FIELDS = Object.keys(META_FIELD_SET) as MetaField[];

/** What a field missing from an older client's note means. */
const META_DEFAULTS: Partial<Record<MetaField, unknown>> = { pinned: false, forClaude: false };
const metaOf = (n: Note, f: MetaField) => n[f] ?? META_DEFAULTS[f] ?? null;

type Content = Pick<Note, 'type' | 'title' | 'content'>;

const sameContent = (a: Content, b: Content) =>
	a.type === b.type && a.title === b.title && a.content === b.content;

/** Symmetric total order, so a tie resolves identically on both devices. */
const key = (v: unknown) => JSON.stringify(v);
const tieRemoteWins = (local: unknown, remote: unknown) => key(remote) >= key(local);

function clone(n: Note): Note {
	return {
		...n,
		pinned: n.pinned ?? false,
		forClaude: n.forClaude ?? false,
		tags: [...n.tags],
		fieldTimes: { ...n.fieldTimes }
	};
}

function setMeta<K extends MetaField>(n: Note, f: K, v: Note[K]) {
	n[f] = Array.isArray(v) ? ([...v] as Note[K]) : v;
}

export function mergeNote(
	local: Note | null,
	remote: Note | null,
	ctx: MergeCtx
): { note: Note; loser: Version | null } {
	if (!local) {
		if (!remote) throw new Error('mergeNote: nothing to merge');
		return { note: clone(remote), loser: null };
	}
	const out = clone(local);
	if (!remote) {
		out.deleted = true;
		return { note: out, loser: null };
	}

	// Content. Every merge is local-vs-server and the server serialises writes, so clocks are
	// only trusted when both sides really edited:
	//  (a) local not dirty: remote content wins outright.
	//  (b) dirty, remote unchanged since agreement: local wins; editedAt never goes backwards.
	//  (c) dirty, remote moved, content differs: conflict; newer editedAt stays in the note, the
	//      other side becomes the loser. Equal editedAt resolves by a symmetric order (not
	//      "remote wins", which would make two devices swap content instead of converging).
	//  (d) dirty, remote moved, same content: no conflict; take remote.
	let loser: Version | null = null;
	let remoteWins: boolean;
	let conflict = false;
	if (!ctx.localContentDirty) remoteWins = true;
	else if (remote.editedAt === ctx.agreedEditedAt) remoteWins = false;
	else if (sameContent(local, remote)) remoteWins = true;
	else {
		conflict = true;
		remoteWins =
			remote.editedAt !== local.editedAt
				? remote.editedAt > local.editedAt
				: tieRemoteWins(
						[local.type, local.title, local.content],
						[remote.type, remote.title, remote.content]
					);
	}
	const winner = remoteWins ? remote : local;
	out.type = winner.type;
	out.title = winner.title;
	out.content = winner.content;
	out.editedAt =
		ctx.localContentDirty && remote.editedAt === ctx.agreedEditedAt
			? Math.max(local.editedAt, remote.editedAt)
			: winner.editedAt;
	if (conflict) {
		const lost = remoteWins ? local : remote;
		loser = {
			id: ctx.newId(),
			noteId: local.id,
			createdAt: lost.editedAt,
			kind: 'conflict',
			type: lost.type,
			title: lost.title,
			content: lost.content,
			dismissed: false
		};
	}

	// Metadata: per field, newer time wins; ties resolve symmetrically as above.
	for (const f of META_FIELDS) {
		const lt = local.fieldTimes[f] ?? 0;
		const rt = remote.fieldTimes[f] ?? 0;
		const takeRemote = rt !== lt ? rt > lt : tieRemoteWins(metaOf(local, f), metaOf(remote, f));
		const src = takeRemote ? remote : local;
		setMeta(out, f, metaOf(src, f) as Note[MetaField]);
		const t = takeRemote ? rt : lt;
		if (t || f in src.fieldTimes) out.fieldTimes[f] = t;
	}
	if (loser) {
		out.conflict = loser.id;
		// after both sides' stamps, so a clock that lags cannot lose it
		out.fieldTimes.conflict =
			Math.max(ctx.now, local.fieldTimes.conflict ?? 0, remote.fieldTimes.conflict ?? 0) + 1;
	}

	// A tombstone is sticky and beats any edit.
	out.deleted = local.deleted || remote.deleted;
	return { note: out, loser };
}

/** Whether two copies of a note carry the same synced data (content, metadata, their times). */
export function sameSynced(a: Note, b: Note): boolean {
	if (!sameContent(a, b) || a.editedAt !== b.editedAt || !!a.deleted !== !!b.deleted) return false;
	return META_FIELDS.every(
		(f) =>
			key(metaOf(a, f)) === key(metaOf(b, f)) && (a.fieldTimes[f] ?? 0) === (b.fieldTimes[f] ?? 0)
	);
}

/**
 * A tab's copy of a note, written over what storage holds now. `base` is the editedAt of the
 * stored copy the tab's content grew from, and `edited` whether the tab changed that content
 * since. If something else (another tab, or a pull in another tab) stored other content in
 * between, it is not overwritten: the tab's own edit stays on top and the stored text becomes a
 * conflict version; with no edit here the stored content stays. Metadata: newer field wins.
 */
export function overStored(
	ours: Note,
	stored: Note | undefined,
	base: number,
	edited: boolean,
	now: number,
	newId: () => string = () => crypto.randomUUID()
): { note: Note; loser: Version | null } {
	if (!stored || stored.editedAt === base) return { note: ours, loser: null };
	const out = clone(ours);
	let loser: Version | null = null;
	if (!edited) {
		out.type = stored.type;
		out.title = stored.title;
		out.content = stored.content;
		out.editedAt = stored.editedAt;
	} else if (!sameContent(ours, stored)) {
		loser = {
			id: newId(),
			noteId: ours.id,
			createdAt: stored.editedAt,
			kind: 'conflict',
			type: stored.type,
			title: stored.title,
			content: stored.content,
			dismissed: false
		};
	}
	for (const f of META_FIELDS) {
		const st = stored.fieldTimes[f] ?? 0;
		if (st > (ours.fieldTimes[f] ?? 0)) {
			setMeta(out, f, metaOf(stored, f) as Note[MetaField]);
			out.fieldTimes[f] = st;
		}
	}
	if (loser) {
		out.conflict = loser.id;
		out.fieldTimes.conflict =
			Math.max(now, ours.fieldTimes.conflict ?? 0, stored.fieldTimes.conflict ?? 0) + 1;
	}
	out.deleted = ours.deleted || stored.deleted;
	return { note: out, loser };
}

/** remote === null means the server holds a delete, stamped remoteStamp. */
export function mergeTag(local: Tag | null, remote: Tag | null, remoteStamp: number): Tag | null {
	if (!local) return remote ? { ...remote } : null;
	if (!remote) return remoteStamp > local.changedAt ? null : local;
	if (remote.changedAt !== local.changedAt) {
		return remote.changedAt > local.changedAt ? { ...remote } : local;
	}
	return tieRemoteWins(local, remote) ? { ...remote } : local;
}
