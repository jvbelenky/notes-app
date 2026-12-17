import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { openDB } from 'idb';
import { openRepo, type Repo } from '../db/idb';
import { addImage, setImageRepo } from './store';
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
		await v2.put('notes', note);
		await v2.put('versions', { ...version, pushed: true });
		v2.close();

		const r = await openRepo(name);
		expect(await r.getNote('n1')).toEqual(note);
		expect(await r.versionsOf('n1')).toEqual([version]);
		expect(await r.unpushedVersions()).toEqual([]);
		expect(await r.outbox()).toEqual([]);
		await r.putImage({ id: 'i1', hash: 'h', bytes: new ArrayBuffer(1), uploaded: false });
		expect((await r.imageByHash('h'))?.id).toBe('i1');
	});
});
