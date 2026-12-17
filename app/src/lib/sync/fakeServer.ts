// In-memory stand-in for the sync worker (server/src/index.ts), with the same semantics.
import {
	Offline,
	Refused,
	type PushItem,
	type PushResult,
	type Row,
	type Transport,
	type VersionBlob
} from './client';

const DAY = 86_400_000;
const KEEP_NEWEST = 50;
/** As the worker: D1 rows top out at 2 MB. */
const MAX_BLOB = 1_900_000;
/** As the worker: the largest image body, and the ids it takes. */
const MAX_IMAGE = 12 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type StoredVersion = VersionBlob & { dismissed: boolean };

export interface FakeServer {
	/** A transport that sends `token`, like httpTransport(url, token). */
	connect(token: string): Transport;
	/** Current rows, by `kind:id`. */
	readonly items: Map<string, Row>;
	versionsOf(noteId: string): StoredVersion[];
	/** Sealed image bytes, by id. */
	readonly images: Map<string, Uint8Array>;
	/** Rows returned per pull. */
	pageSize: number;
	/** Fail the next push with Offline (a 500) right after committing this many of its items. */
	failPushAfter: number | null;
	/** Longest blob an item may carry; longer ones are answered `too-large`. */
	maxBlob: number;
}

export function fakeServer(opts: { pageSize?: number } = {}): FakeServer {
	const items = new Map<string, Row>();
	const versions = new Map<string, StoredVersion>();
	const images = new Map<string, Uint8Array>();
	let auth: string | null = null;
	let seq = 0;

	const copy = <T>(v: T): T => structuredClone(v);

	function pushOne(p: PushItem): PushResult {
		if (p.blob.length > server.maxBlob) return { ok: false, error: 'too-large' };
		const k = `${p.kind}:${p.id}`;
		const cur = items.get(k);
		if (cur && (cur.rev !== p.baseRev || cur.deleted)) return { ok: false, row: copy(cur) };
		const row: Row = {
			kind: p.kind,
			id: p.id,
			rev: cur ? p.baseRev + 1 : 1,
			seq: ++seq,
			stamp: p.stamp,
			deleted: p.deleted,
			blob: p.blob
		};
		items.set(k, row);
		return { ok: true, rev: row.rev, seq: row.seq };
	}

	function prune(noteId: string) {
		const mine = [...versions.values()]
			.filter((v) => v.noteId === noteId)
			.sort((a, b) => b.createdAt - a.createdAt);
		const newest = new Set(mine.slice(0, KEEP_NEWEST).map((v) => v.id));
		for (const v of mine) {
			const old = v.createdAt < Date.now() - 30 * DAY;
			const openConflict = v.kind === 'conflict' && !v.dismissed;
			if (old && !openConflict && !newest.has(v.id)) versions.delete(v.id);
		}
	}

	const server: FakeServer = {
		items,
		images,
		pageSize: opts.pageSize ?? 500,
		failPushAfter: null,
		maxBlob: MAX_BLOB,
		versionsOf: (noteId) =>
			copy([...versions.values()].filter((v) => v.noteId === noteId)).sort(
				(a, b) => b.createdAt - a.createdAt
			),
		connect(token) {
			const authorized = async () => {
				if (auth === null || auth !== token) throw new Refused();
			};
			return {
				async claim(t) {
					auth ??= t;
					if (auth !== t) throw new Refused();
				},
				async pull(since) {
					await authorized();
					const rows = [...items.values()]
						.filter((r) => r.seq > since)
						.sort((a, b) => a.seq - b.seq);
					const page = rows.slice(0, server.pageSize);
					return {
						items: copy(page),
						cursor: page.length ? page[page.length - 1].seq : since,
						more: rows.length > server.pageSize
					};
				},
				async push(batch) {
					await authorized();
					const results: PushResult[] = [];
					for (const p of batch) {
						results.push(pushOne(copy(p)));
						if (results.length === server.failPushAfter) {
							server.failPushAfter = null;
							throw new Offline('HTTP 500');
						}
					}
					return results;
				},
				async putVersions(vs) {
					await authorized();
					for (const v of vs)
						if (!versions.has(v.id)) versions.set(v.id, { ...copy(v), dismissed: false });
					for (const noteId of new Set(vs.map((v) => v.noteId))) prune(noteId);
				},
				async versions(noteId) {
					await authorized();
					return server.versionsOf(noteId);
				},
				async dismiss(id) {
					await authorized();
					const v = versions.get(id);
					if (v) v.dismissed = true;
				},
				async putImage(id, body) {
					await authorized();
					if (!UUID.test(id)) throw new Offline('HTTP 400');
					if (body.byteLength > MAX_IMAGE) throw new Offline('HTTP 413');
					images.set(id, body.slice());
				},
				async getImage(id) {
					await authorized();
					if (!UUID.test(id)) throw new Offline('HTTP 400');
					const b = images.get(id);
					return b ? b.slice().buffer : null;
				}
			};
		}
	};
	return server;
}
