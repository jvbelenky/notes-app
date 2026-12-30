import { describe, expect, it } from 'vitest';
import type { Note, Tag } from '../model/types';
import { mergeNote, mergeTag, overStored, sameSynced } from './merge';
import { answerSnooze, convertNow } from '../model/lifecycle';

function note(over: Partial<Note> = {}): Note {
	return {
		id: 'n1',
		type: 'plain',
		content: 'base',
		title: 'T',
		createdAt: 1,
		editedAt: 10,
		tags: [],
		order: 0,
		archived: false,
		pinned: false,
		forClaude: false,
		trashedAt: null,
		triage: 'new',
		triageDue: 0,
		snoozeStep: 0,
		deleted: false,
		conflict: null,
		fieldTimes: {},
		...over
	};
}

function ctx(over: Partial<Parameters<typeof mergeNote>[2]> = {}) {
	let n = 0;
	return {
		localContentDirty: false,
		agreedEditedAt: 10 as number | null,
		now: 1000,
		newId: () => `v${++n}`,
		...over
	};
}

function tag(over: Partial<Tag> = {}): Tag {
	return {
		id: 't1',
		name: 'a',
		color: '#fff',
		parent: null,
		group: false,
		order: 0,
		x: null,
		y: null,
		changedAt: 10,
		...over
	};
}

describe('mergeNote', () => {
	it('local null takes remote as-is', () => {
		const r = note({ title: 'R' });
		const { note: m, loser } = mergeNote(null, r, ctx());
		expect(m).toEqual(r);
		expect(loser).toBeNull();
	});

	it('content on one side and tags on the other merge without conflict', () => {
		const local = note({ tags: ['x'], fieldTimes: { tags: 50 } });
		const remote = note({ content: 'new', editedAt: 20 });
		const { note: m, loser } = mergeNote(local, remote, ctx({ agreedEditedAt: 10 }));
		expect(m.content).toBe('new');
		expect(m.editedAt).toBe(20);
		expect(m.tags).toEqual(['x']);
		expect(m.conflict).toBeNull();
		expect(loser).toBeNull();
	});

	it('both edited content: newer wins, older is a conflict version', () => {
		const local = note({ type: 'rich', title: 'L', content: 'lc', editedAt: 15 });
		const remote = note({ title: 'R', content: 'rc', editedAt: 20 });
		const { note: m, loser } = mergeNote(local, remote, ctx({ localContentDirty: true }));
		expect(m.content).toBe('rc');
		expect(m.title).toBe('R');
		expect(m.type).toBe('plain');
		expect(m.editedAt).toBe(20);
		expect(loser).toEqual({
			id: 'v1',
			noteId: 'n1',
			createdAt: 15,
			kind: 'conflict',
			type: 'rich',
			title: 'L',
			content: 'lc',
			dismissed: false
		});
		expect(m.conflict).toBe('v1');
		expect(m.fieldTimes.conflict).toBe(1001);
	});

	it('board content conflict keeps the other board as a copy', () => {
		const board = (text: string) =>
			JSON.stringify({
				board: 1,
				doc: { store: { 'shape:a': { id: 'shape:a', text } }, schema: {} }
			});
		const local = note({ type: 'whiteboard', title: 'L', content: board('mine'), editedAt: 15 });
		const remote = note({ type: 'whiteboard', title: 'R', content: board('theirs'), editedAt: 20 });
		const { note: m, loser } = mergeNote(local, remote, ctx({ localContentDirty: true }));
		expect(m.type).toBe('whiteboard');
		expect(m.content).toBe(remote.content);
		expect(m.editedAt).toBe(20);
		expect(loser).toEqual({
			id: 'v1',
			noteId: 'n1',
			createdAt: 15,
			kind: 'conflict',
			type: 'whiteboard',
			title: 'L',
			content: local.content,
			dismissed: false
		});
		expect(m.conflict).toBe('v1');
	});

	it("the conflict stamp is after both sides' stamps, whatever the clock", () => {
		const local = note({ content: 'lc', editedAt: 15, fieldTimes: { conflict: 5000 } });
		const remote = note({ content: 'rc', editedAt: 20, fieldTimes: { conflict: 7000 } });
		const { note: m } = mergeNote(local, remote, ctx({ localContentDirty: true }));
		expect(m.fieldTimes.conflict).toBe(7001);
	});

	it('local newer: remote becomes the loser', () => {
		const local = note({ content: 'lc', editedAt: 30 });
		const remote = note({ content: 'rc', editedAt: 20 });
		const { note: m, loser } = mergeNote(local, remote, ctx({ localContentDirty: true }));
		expect(m.content).toBe('lc');
		expect(loser?.content).toBe('rc');
		expect(loser?.createdAt).toBe(20);
	});

	it('same content both sides is not a conflict', () => {
		const local = note({ content: 'same', editedAt: 15 });
		const remote = note({ content: 'same', editedAt: 20 });
		const { note: m, loser } = mergeNote(local, remote, ctx({ localContentDirty: true }));
		expect(loser).toBeNull();
		expect(m.conflict).toBeNull();
		expect(m.editedAt).toBe(20);
	});

	it('dirty local but remote unchanged since agreed is not a conflict', () => {
		const local = note({ content: 'lc', editedAt: 15 });
		const remote = note({ content: 'base', editedAt: 10 });
		const { note: m, loser } = mergeNote(local, remote, ctx({ localContentDirty: true }));
		expect(loser).toBeNull();
		expect(m.content).toBe('lc');
	});

	it('a dirty local edit wins over unchanged remote content even with a slower clock', () => {
		const local = note({ content: 'lc', editedAt: 5 });
		const remote = note({ content: 'base', editedAt: 10 });
		const { note: m, loser } = mergeNote(
			local,
			remote,
			ctx({ localContentDirty: true, agreedEditedAt: 10 })
		);
		expect(m.content).toBe('lc');
		expect(m.editedAt).toBe(10);
		expect(loser).toBeNull();
		expect(m.conflict).toBeNull();
	});

	it('metadata-only tie merges identically in both orders', () => {
		const x = note({ archived: true, order: 1, fieldTimes: { archived: 5, order: 5 } });
		const y = note({ archived: false, order: 2, fieldTimes: { archived: 5, order: 5 } });
		expect(mergeNote(x, y, ctx())).toEqual(mergeNote(y, x, ctx()));
	});

	it('not dirty: remote content wins even with an older editedAt', () => {
		const local = note({ content: 'base', editedAt: 10 });
		const remote = note({ content: 'lc', editedAt: 5 });
		const { note: m, loser } = mergeNote(local, remote, ctx({ agreedEditedAt: 10 }));
		expect(m.content).toBe('lc');
		expect(m.editedAt).toBe(5);
		expect(loser).toBeNull();
	});

	it('conflict with equal editedAt converges in both orders', () => {
		const a = note({ content: 'A', editedAt: 20 });
		const b = note({ content: 'B', editedAt: 20 });
		const c = ctx({ localContentDirty: true });
		expect(mergeNote(a, b, c).note.content).toBe(
			mergeNote(b, a, ctx({ localContentDirty: true })).note.content
		);
	});

	it('meta fields merge one by one', () => {
		const local = note({ archived: true, tags: [], fieldTimes: { archived: 50, tags: 10 } });
		const remote = note({ archived: false, tags: ['r'], fieldTimes: { archived: 20, tags: 40 } });
		const { note: m } = mergeNote(local, remote, ctx());
		expect(m.archived).toBe(true);
		expect(m.tags).toEqual(['r']);
		expect(m.fieldTimes).toMatchObject({ archived: 50, tags: 40 });
	});

	it('trash merges like other metadata', () => {
		const local = note({ content: 'mine', editedAt: 10 });
		const remote = note({ trashedAt: 99, fieldTimes: { trashedAt: 99 } });
		const { note: m } = mergeNote(local, remote, ctx({ localContentDirty: true }));
		expect(m.trashedAt).toBe(99);
		expect(m.content).toBe('mine');
	});

	it('tombstone wins over a later edit', () => {
		const local = note({ content: 'later', editedAt: 500 });
		expect(mergeNote(local, null, ctx()).note.deleted).toBe(true);
		expect(mergeNote(local, note({ deleted: true, editedAt: 5 }), ctx()).note.deleted).toBe(true);
		expect(mergeNote(note({ deleted: true }), note({ editedAt: 500 }), ctx()).note.deleted).toBe(
			true
		);
	});

	it('inputs are not mutated', () => {
		const local = note({ tags: ['a'], fieldTimes: { tags: 1 }, content: 'l', editedAt: 15 });
		const remote = note({ tags: ['b'], fieldTimes: { tags: 2 }, content: 'r', editedAt: 20 });
		const l = structuredClone(local);
		const r = structuredClone(remote);
		const res = mergeNote(local, remote, ctx({ localContentDirty: true }));
		mergeNote(local, null, ctx());
		expect(local).toEqual(l);
		expect(remote).toEqual(r);
		expect(res.note).not.toBe(local);
		expect(res.note.tags).not.toBe(remote.tags);
		expect(res.note.fieldTimes).not.toBe(remote.fieldTimes);
	});
});

describe('pinned', () => {
	/** A note as a client from before pins sends it: no pinned field at all. */
	const old = (over: Partial<Note> = {}) => {
		const { pinned: _p, ...rest } = note(over);
		return rest as Note;
	};

	it('merges like other metadata: the newer pin wins, on both sides', () => {
		const local = note({ pinned: true, fieldTimes: { pinned: 50 } });
		const remote = note({ pinned: false, fieldTimes: { pinned: 40 } });
		expect(mergeNote(local, remote, ctx()).note.pinned).toBe(true);
		expect(mergeNote(remote, local, ctx()).note.pinned).toBe(true);
		const unpinned = note({ pinned: false, fieldTimes: { pinned: 60 } });
		expect(mergeNote(local, unpinned, ctx()).note.pinned).toBe(false);
	});

	it('is not an edit: pinning on one side and typing on the other merge cleanly', () => {
		const local = note({ pinned: true, fieldTimes: { pinned: 50 } });
		const remote = note({ content: 'new', editedAt: 20 });
		const { note: m, loser } = mergeNote(local, remote, ctx({ agreedEditedAt: 10 }));
		expect(m).toMatchObject({ pinned: true, content: 'new', editedAt: 20 });
		expect(loser).toBeNull();
	});

	it("an older client's note, without the field, reads as unpinned", () => {
		expect(mergeNote(null, old(), ctx()).note.pinned).toBe(false);
		const { note: m } = mergeNote(note(), old(), ctx());
		expect(m.pinned).toBe(false);
		// the same data: nothing to push back over it
		expect(sameSynced(m, old())).toBe(true);
	});

	it("an older client's note keeps a pin made here", () => {
		const local = note({ pinned: true, fieldTimes: { pinned: 50 } });
		expect(mergeNote(local, old(), ctx()).note.pinned).toBe(true);
		const stored = { ...local, editedAt: 12 };
		expect(overStored(old(), stored, 10, false, 100).note.pinned).toBe(true);
	});

	it('overStored takes the newer stored pin', () => {
		const ours = note({ pinned: false, fieldTimes: { pinned: 5 } });
		const stored = note({ editedAt: 12, pinned: true, fieldTimes: { pinned: 9 } });
		expect(overStored(ours, stored, 10, false, 100).note.pinned).toBe(true);
	});
});

describe('overStored', () => {
	const id = () => 'v9';
	it('nothing stored in between: written as it is', () => {
		const ours = note({ content: 'mine', editedAt: 20 });
		expect(overStored(ours, note({ editedAt: 10 }), 10, true, 1000, id)).toEqual({
			note: ours,
			loser: null
		});
	});

	it('an edit over other stored text keeps both: ours on top, theirs a conflict', () => {
		const ours = note({ content: 'mine', editedAt: 20 });
		const stored = note({ content: 'theirs', editedAt: 15, fieldTimes: { conflict: 3000 } });
		const { note: n, loser } = overStored(ours, stored, 10, true, 1000, id);
		expect(n.content).toBe('mine');
		expect(n.editedAt).toBe(20);
		expect(n.conflict).toBe('v9');
		expect(n.fieldTimes.conflict).toBe(3001);
		expect(loser).toMatchObject({ id: 'v9', kind: 'conflict', content: 'theirs', createdAt: 15 });
	});

	it('no edit here: the stored content stays; metadata takes the newer side', () => {
		const ours = note({ archived: true, fieldTimes: { archived: 50 }, triage: 'now' });
		const stored = note({
			content: 'theirs',
			editedAt: 15,
			triage: 'on',
			fieldTimes: { triage: 60 },
			deleted: true
		});
		const { note: n, loser } = overStored(ours, stored, 10, false, 1000, id);
		expect(loser).toBe(null);
		expect([n.content, n.editedAt, n.archived, n.triage, n.deleted]).toEqual([
			'theirs',
			15,
			true,
			'on',
			true
		]);
	});

	it('same text both sides: no conflict', () => {
		const ours = note({ content: 'same', editedAt: 20 });
		const { loser } = overStored(ours, note({ content: 'same', editedAt: 15 }), 10, true, 1, id);
		expect(loser).toBe(null);
	});
});

describe('sameSynced', () => {
	it('tells content, metadata and their times apart, not a missing time from 0', () => {
		const a = note({ fieldTimes: { tags: 0 } });
		expect(sameSynced(a, note())).toBe(true);
		expect(sameSynced(a, note({ archived: true }))).toBe(false);
		expect(sameSynced(a, note({ fieldTimes: { tags: 1 } }))).toBe(false);
		expect(sameSynced(a, note({ editedAt: 11 }))).toBe(false);
	});
});

describe('mergeTag', () => {
	it('tags: newer changedAt wins; a newer delete removes; an older delete loses', () => {
		const l = tag({ name: 'local', changedAt: 10 });
		expect(mergeTag(l, tag({ name: 'remote', changedAt: 20 }), 0)?.name).toBe('remote');
		expect(mergeTag(l, tag({ name: 'remote', changedAt: 5 }), 0)?.name).toBe('local');
		expect(mergeTag(l, null, 20)).toBeNull();
		expect(mergeTag(l, null, 5)).toBe(l);
		expect(mergeTag(null, tag({ name: 'r' }), 0)?.name).toBe('r');
		expect(mergeTag(null, null, 5)).toBeNull();
	});

	it('a tag keeps its place inside its parent through a merge', () => {
		const remote = mergeTag(tag({ changedAt: 1 }), tag({ px: 0.3, py: 0.1, changedAt: 9 }), 0);
		expect(remote).toMatchObject({ px: 0.3, py: 0.1 });
		const local = tag({ px: 0.5, py: -0.2, changedAt: 9 });
		expect(mergeTag(local, tag({ changedAt: 3 }), 0)).toMatchObject({ px: 0.5, py: -0.2 });
	});

	it('tag tie converges in both orders', () => {
		const a = tag({ name: 'a', changedAt: 10 });
		const b = tag({ name: 'b', changedAt: 10 });
		expect(mergeTag(a, b, 0)).toEqual(mergeTag(b, a, 0));
	});
});

describe('old Now conversion across devices', () => {
	it('a stale device converting later keeps the newer snooze', () => {
		const old = note({ triage: 'now', triageDue: 0, fieldTimes: { triage: 5 } });
		const a = { ...old, ...convertNow(old, 100) };
		const snoozed = { ...a, ...answerSnooze(a, 9999), fieldTimes: { triage: 200, triageDue: 200 } };
		const b = { ...old, ...convertNow(old, 500) };
		const { note: m } = mergeNote(b, snoozed, ctx());
		expect([m.triage, m.triageDue]).toEqual(['on', 9999]);
		const { note: back } = mergeNote(snoozed, b, ctx());
		expect([back.triage, back.triageDue]).toEqual(['on', 9999]);
	});
});

describe('forClaude', () => {
	const old = (over: Partial<Note> = {}) => {
		const { forClaude: _f, ...rest } = note(over);
		return rest as Note;
	};

	it('forClaude merges like pinned and defaults false', () => {
		const local = note({ forClaude: true, fieldTimes: { forClaude: 50 } });
		const remote = note({ forClaude: false, fieldTimes: { forClaude: 40 } });
		expect(mergeNote(local, remote, ctx()).note.forClaude).toBe(true);
		expect(mergeNote(remote, local, ctx()).note.forClaude).toBe(true);
		const off = note({ forClaude: false, fieldTimes: { forClaude: 60 } });
		expect(mergeNote(local, off, ctx()).note.forClaude).toBe(false);
		// an older client's note, without the field, reads as false
		expect(mergeNote(null, old(), ctx()).note.forClaude).toBe(false);
		const { note: m } = mergeNote(note(), old(), ctx());
		expect(m.forClaude).toBe(false);
		expect(sameSynced(m, old())).toBe(true);
	});
});
