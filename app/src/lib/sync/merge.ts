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
	trashedAt: true,
	triage: true,
	triageDue: true,
	snoozeStep: true,
	conflict: true
};
export const META_FIELDS = Object.keys(META_FIELD_SET) as MetaField[];

type Content = Pick<Note, 'type' | 'title' | 'content'>;

const sameContent = (a: Content, b: Content) =>
	a.type === b.type && a.title === b.title && a.content === b.content;

/** Symmetric total order, so a tie resolves identically on both devices. */
const key = (v: unknown) => JSON.stringify(v);
const tieRemoteWins = (local: unknown, remote: unknown) => key(remote) >= key(local);

function clone(n: Note): Note {
	return { ...n, tags: [...n.tags], fieldTimes: { ...n.fieldTimes } };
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
		const takeRemote = rt !== lt ? rt > lt : tieRemoteWins(local[f], remote[f]);
		const src = takeRemote ? remote : local;
		setMeta(out, f, src[f]);
		const t = takeRemote ? rt : lt;
		if (t || f in src.fieldTimes) out.fieldTimes[f] = t;
	}
	if (loser) {
		out.conflict = loser.id;
		out.fieldTimes.conflict = ctx.now;
	}

	// A tombstone is sticky and beats any edit.
	out.deleted = local.deleted || remote.deleted;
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
