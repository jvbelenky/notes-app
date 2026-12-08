import type { Note, SyncMeta, Tag } from '../model/types';
import {
	defaultSync,
	newestFirst,
	normNote,
	normTag,
	publicVersion,
	type Repo,
	type StoredVersion
} from './idb';

/** A repo with the same behaviour as IndexedDB's and no persistence. */
export function memoryRepo(): Repo {
	const notes = new Map<string, Note>();
	const tags = new Map<string, Tag>();
	const ui = new Map<string, unknown>();
	const outbox = new Map<string, number>();
	const versions = new Map<string, StoredVersion>();
	let sync: SyncMeta = defaultSync();
	return {
		async loadAll() {
			return {
				notes: [...notes.values()].map((n) => normNote(structuredClone(n))),
				tags: [...tags.values()].map((t) => normTag(structuredClone(t))),
				ui: Object.fromEntries(ui)
			};
		},
		async getNote(id) {
			const n = notes.get(id);
			return n && normNote(structuredClone(n));
		},
		async getTag(id) {
			const t = tags.get(id);
			return t && normTag(structuredClone(t));
		},
		async putNote(n, opts) {
			notes.set(n.id, structuredClone(n));
			if (!opts?.remote) outbox.set(`note:${n.id}`, Date.now());
		},
		async putTag(t, opts) {
			tags.set(t.id, structuredClone(t));
			if (!opts?.remote) outbox.set(`tag:${t.id}`, Date.now());
		},
		async deleteTag(id, opts) {
			tags.delete(id);
			if (!opts?.remote) outbox.set(`tag:${id}`, Date.now());
		},
		async putUi(key, value) {
			ui.set(key, structuredClone(value));
		},
		async outbox() {
			return [...outbox.keys()];
		},
		async markDirty(key) {
			outbox.set(key, Date.now());
		},
		async clearDirty(key, ifUnchangedSince) {
			const at = outbox.get(key);
			if (at !== undefined && at <= ifUnchangedSince) outbox.delete(key);
		},
		async getSync() {
			return { ...defaultSync(), ...sync };
		},
		async putSync(m) {
			// a CryptoKey is kept by reference: it cannot be cloned in every environment
			sync = { ...m, revs: { ...m.revs }, agreed: { ...m.agreed } };
		},
		async putVersion(v) {
			versions.set(v.id, { ...structuredClone(v), pushed: false });
		},
		async versionsOf(noteId) {
			return [...versions.values()]
				.filter((v) => v.noteId === noteId)
				.map(publicVersion)
				.sort(newestFirst);
		},
		async unpushedVersions() {
			return [...versions.values()].filter((v) => !v.pushed).map(publicVersion);
		},
		async markVersionPushed(id) {
			const v = versions.get(id);
			if (v) versions.set(id, { ...v, pushed: true });
		},
		async deleteVersion(id) {
			versions.delete(id);
		}
	};
}
