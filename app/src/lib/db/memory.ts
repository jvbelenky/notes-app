import type { Note, SyncMeta, Tag } from '../model/types';
import { overStored } from '../sync/merge';
import {
	copySync,
	defaultSync,
	withProgress,
	newestFirst,
	newMark,
	normNote,
	normTag,
	publicVersion,
	type Repo,
	type StoredImage,
	type StoredVersion
} from './idb';

/** A repo with the same behaviour as IndexedDB's and no persistence. */
export function memoryRepo(): Repo {
	const notes = new Map<string, Note>();
	const tags = new Map<string, Tag>();
	const ui = new Map<string, unknown>();
	const outbox = new Map<string, number>();
	const versions = new Map<string, StoredVersion>();
	const images = new Map<string, StoredImage>();
	const byKey = <T>(m: Map<string, T>): T[] =>
		[...m.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v);
	let sync: SyncMeta = defaultSync();
	return {
		async loadAll() {
			return {
				notes: byKey(notes).map((n) => normNote(structuredClone(n))),
				tags: byKey(tags).map((t) => normTag(structuredClone(t))),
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
			let note = n;
			const keep = opts?.version ? [opts.version] : [];
			if (opts?.over) {
				const stored = notes.get(n.id);
				const { base, edited, now } = opts.over;
				const r = overStored(n, stored && normNote(stored), base, edited, now);
				note = r.note;
				if (r.loser) keep.push(r.loser);
			}
			notes.set(n.id, structuredClone(note));
			for (const v of keep) versions.set(v.id, { ...structuredClone(v), pushed: false });
			if (!opts?.remote) {
				const at = newMark();
				outbox.set(`note:${n.id}`, at);
				if (opts?.content) outbox.set(`content:${n.id}`, at);
			} else if (note !== n) outbox.set(`note:${n.id}`, newMark());
			return structuredClone(note);
		},
		async putTag(t, opts) {
			tags.set(t.id, structuredClone(t));
			if (!opts?.remote) outbox.set(`tag:${t.id}`, newMark());
		},
		async deleteTag(id, opts) {
			tags.delete(id);
			if (!opts?.remote) outbox.set(`tag:${id}`, newMark());
		},
		async putUi(key, value) {
			ui.set(key, structuredClone(value));
		},
		async outbox() {
			return [...outbox.keys()].sort();
		},
		async markDirty(key) {
			outbox.set(key, newMark());
		},
		async outboxMarks() {
			return new Map(outbox);
		},
		async clearDirty(key, ifUnchangedSince) {
			const at = outbox.get(key);
			if (at !== undefined && at <= ifUnchangedSince) outbox.delete(key);
		},
		async clearMark(key, mark) {
			if (outbox.get(key) === mark) outbox.delete(key);
		},
		async getSync() {
			return copySync({ ...defaultSync(), ...sync });
		},
		async putSync(m) {
			// a CryptoKey is kept by reference: it cannot be cloned in every environment
			sync = copySync(m);
		},
		async saveProgress(p, token) {
			const m = { ...defaultSync(), ...sync };
			if (m.state !== 'on' || m.token !== token) return false;
			sync = withProgress(m, p);
			return true;
		},
		async putVersion(v) {
			versions.set(v.id, { ...structuredClone(v), pushed: false });
		},
		async versionsOf(noteId) {
			return byKey(versions)
				.filter((v) => v.noteId === noteId)
				.map(publicVersion)
				.sort(newestFirst);
		},
		async unpushedVersions() {
			return byKey(versions)
				.filter((v) => !v.pushed)
				.map(publicVersion);
		},
		async markVersionPushed(id) {
			const v = versions.get(id);
			if (v) versions.set(id, { ...v, pushed: true });
		},
		async deleteVersion(id) {
			versions.delete(id);
		},
		async putImage(img) {
			images.set(img.id, { ...img });
		},
		async getImage(id) {
			const img = images.get(id);
			return img && { ...img };
		},
		async hasImage(id) {
			return images.has(id);
		},
		async imageByHash(hash) {
			const img = byKey(images).find((i) => i.hash === hash);
			return img && { ...img };
		},
		async unuploadedImages() {
			return byKey(images)
				.filter((i) => !i.uploaded)
				.map((i) => ({ ...i }));
		},
		async markImageUploaded(id) {
			const img = images.get(id);
			if (img) images.set(id, { ...img, uploaded: true });
		}
	};
}
