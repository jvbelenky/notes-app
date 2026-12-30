import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { openDB } from 'idb';
import { defaultSync, openRepo, type Repo } from '../db/idb';
import { addImage, setImageRepo, storeImages } from './store';
import type { Note } from '../model/types';

let n = 0;
const uniqueName = () => `images-test-${++n}`;
const blob = (...bytes: number[]) => new Blob([new Uint8Array(bytes)], { type: 'image/png' });

let repo: Repo;
beforeEach(async () => {
	repo = await openRepo(uniqueName());
	setImageRepo(repo);
});

describe('image store', () => {
	it('same bytes, same id', async () => {
		const a = await addImage(blob(1, 2, 3));
		const b = await addImage(blob(1, 2, 3));
		expect(b).toBe(a);
		expect(await repo.unuploadedImages()).toHaveLength(1);
		const stored = await repo.getImage(a);
		expect(new Uint8Array(stored!.bytes)).toEqual(new Uint8Array([1, 2, 3]));
	});

	it('different bytes, new id', async () => {
		const a = await addImage(blob(1, 2, 3));
		const b = await addImage(blob(1, 2, 4));
		expect(b).not.toBe(a);
		expect(b).toMatch(/^[0-9a-f-]{36}$/);
	});

	it('unuploaded lists new images until marked', async () => {
		const a = await addImage(blob(1));
		const b = await addImage(blob(2));
		expect((await repo.unuploadedImages()).map((i) => i.id).sort()).toEqual([a, b].sort());
		await repo.markImageUploaded(a);
		expect((await repo.unuploadedImages()).map((i) => i.id)).toEqual([b]);
		expect((await repo.getImage(a))?.uploaded).toBe(true);
	});

	it('a failed save keeps the images stored before it, and says so', async () => {
		let puts = 0;
		setImageRepo({
			...repo,
			putImage: (img) =>
				++puts === 2 ? Promise.reject(new Error('Not saved')) : repo.putImage(img)
		});
		const r = await storeImages([blob(7), blob(8), blob(9)]);
		expect(r.saved).toBe(false);
		expect(r.ids).toHaveLength(2);
		expect((await repo.unuploadedImages()).map((i) => i.id).sort()).toEqual([...r.ids].sort());
	});

	it('all saved', async () => {
		const r = await storeImages([blob(5), blob(6)]);
		expect(r).toEqual({ ids: [expect.any(String), expect.any(String)], saved: true });
	});
});

describe('idb version 3', () => {
	it('DB upgrade from version 2 keeps notes and versions', async () => {
		const name = uniqueName();
		const note: Note = {
			id: 'n1',
			type: 'plain',
			content: 'kept',
			title: '',
			createdAt: 1,
			editedAt: 2,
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
			fieldTimes: {}
		};
		const version = {
			id: 'v1',
			noteId: 'n1',
			createdAt: 3,
			kind: 'conversion',
			type: 'plain',
			title: '',
			content: 'older',
			dismissed: false
		};
		// the schema version 2 shipped with
		const v2 = await openDB(name, 2, {
			upgrade(d) {
				d.createObjectStore('notes', { keyPath: 'id' });
				d.createObjectStore('tags', { keyPath: 'id' });
				d.createObjectStore('ui');
				d.createObjectStore('outbox');
				d.createObjectStore('sync');
				d.createObjectStore('versions', { keyPath: 'id' }).createIndex('noteId', 'noteId');
			}
		});
		const tag = {
			id: 't1',
			name: 'work',
			color: '#f00',
			parent: null,
			group: false,
			order: 0,
			x: null,
			y: null,
			changedAt: 4
		};
		const meta = { ...defaultSync(), cursor: 9, token: 'tok', state: 'on' as const };
		await v2.put('notes', note);
		await v2.put('versions', { ...version, pushed: true });
		await v2.put('tags', tag);
		await v2.put('ui', 300, 'railWidth');
		await v2.put('outbox', 5, 'note:n1');
		await v2.put('sync', meta, 'meta');
		v2.close();

		const r = await openRepo(name);
		expect(await r.getNote('n1')).toEqual(note);
		expect(await r.versionsOf('n1')).toEqual([version]);
		expect(await r.unpushedVersions()).toEqual([]);
		const all = await r.loadAll();
		expect(all.tags).toEqual([tag]);
		expect(all.ui).toEqual({ railWidth: 300 });
		expect(await r.outboxMarks()).toEqual(new Map([['note:n1', 5]]));
		expect(await r.getSync()).toEqual(meta);
		await r.putImage({ id: 'i1', hash: 'h', bytes: new ArrayBuffer(1), uploaded: false });
		expect((await r.imageByHash('h'))?.id).toBe('i1');
		expect((await r.unuploadedImages()).map((i) => i.id)).toEqual(['i1']);
		expect(await r.hasImage('i1')).toBe(true);
	});
});
