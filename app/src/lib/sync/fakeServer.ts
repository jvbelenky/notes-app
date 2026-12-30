// In-memory stand-in for the sync worker (server/src/index.ts), with the same semantics.
import type { InboxItem } from '../claude/apply';
import {
	type ClaudeImageType,
	type ClaudeNoteBody,
	Offline,
	Refused,
	Rejected,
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
/** As the worker's Claude routes (server/src/claude.ts). */
const MAX_TEXT = 100_000;
const MAX_CLAUDE_IMAGE = 5 * 1024 * 1024;
const LEASE = 5 * 60_000;
const CLAIM_LIMIT = 100;
const SEGMENT = /^[A-Za-z0-9._-]{1,128}$/;

type Leased = InboxItem & { leasedTo: string | null; leaseUntil: number };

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
	/** Readable copies of notes marked For Claude, by note id. */
	readonly claudeNotes: Map<string, ClaudeNoteBody>;
	/** Their images, by `noteId/name`. */
	readonly claudeImages: Map<string, { bytes: Uint8Array; type: ClaudeImageType }>;
	/** What Claude did, waiting for a device, oldest first. */
	readonly inbox: InboxItem[];
	/** Queues an item as Claude's tools would; returns its id. */
	enqueue(item: Omit<InboxItem, 'id' | 'createdAt'> & { id?: string; createdAt?: number }): string;
	/** The live pairing code, if any, and how many times Claude was disconnected. */
	readonly claude: { code: string | null; disconnects: number; wipes: number };
	/** The clock for inbox leases. */
	now: () => number;
}

export function fakeServer(opts: { pageSize?: number } = {}): FakeServer {
	const items = new Map<string, Row>();
	const versions = new Map<string, StoredVersion>();
	const images = new Map<string, Uint8Array>();
	const claudeNotes = new Map<string, ClaudeNoteBody>();
	const claudeImages = new Map<string, { bytes: Uint8Array; type: ClaudeImageType }>();
	const inbox: Leased[] = [];
	const claude = { code: null as string | null, disconnects: 0, wipes: 0 };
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

	const segment = (v: string) => {
		if (!SEGMENT.test(v)) throw new Rejected(400);
		return v;
	};
	const publicItem = ({ leasedTo: _t, leaseUntil: _u, ...i }: Leased): InboxItem => copy(i);

	const server: FakeServer = {
		items,
		images,
		claudeNotes,
		claudeImages,
		get inbox() {
			return inbox.map(publicItem);
		},
		claude,
		now: () => Date.now(),
		enqueue(item) {
			const id = item.id ?? crypto.randomUUID();
			inbox.push({
				...copy(item),
				id,
				createdAt: item.createdAt ?? server.now(),
				leasedTo: null,
				leaseUntil: 0
			});
			return id;
		},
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
					if (!UUID.test(id)) throw new Rejected(400);
					if (body.byteLength > MAX_IMAGE) throw new Rejected(413);
					images.set(id, body.slice());
				},
				async getImage(id) {
					await authorized();
					if (!UUID.test(id)) throw new Rejected(400);
					const b = images.get(id);
					return b ? b.slice().buffer : null;
				},
				async putClaudeNote(id, c) {
					await authorized();
					segment(id);
					if (!['plain', 'rich', 'board'].includes(c.kind)) throw new Rejected(400);
					if (c.body.length > MAX_TEXT) throw new Rejected(413);
					c.images.forEach(segment);
					claudeNotes.set(id, copy(c));
				},
				async deleteClaudeNote(id) {
					await authorized();
					segment(id);
					claudeNotes.delete(id);
					for (const k of [...claudeImages.keys()])
						if (k.startsWith(`${id}/`)) claudeImages.delete(k);
				},
				async putClaudeImage(noteId, name, bytes, type) {
					await authorized();
					segment(noteId);
					segment(name);
					if (type !== 'image/jpeg' && type !== 'image/png') throw new Rejected(400);
					if (bytes.byteLength > MAX_CLAUDE_IMAGE) throw new Rejected(413);
					claudeImages.set(`${noteId}/${name}`, { bytes: bytes.slice(), type });
				},
				async claimInbox(device) {
					await authorized();
					const t = server.now();
					const own = inbox.filter((i) => i.leasedTo === device && i.leaseUntil > t);
					const free = inbox
						.filter((i) => i.leasedTo === null || i.leaseUntil <= t)
						.slice(0, CLAIM_LIMIT);
					for (const i of [...own, ...free]) {
						i.leasedTo = device;
						i.leaseUntil = t + LEASE;
					}
					return {
						items: inbox.filter((i) => i.leasedTo === device && i.leaseUntil > t).map(publicItem),
						copies: [...claudeNotes.keys()].sort()
					};
				},
				async ackInbox(ids) {
					await authorized();
					for (let i = inbox.length - 1; i >= 0; i--)
						if (ids.includes(inbox[i].id)) inbox.splice(i, 1);
				},
				async pairClaude() {
					await authorized();
					claude.code = Math.random().toString(36).slice(2, 10).toUpperCase();
					return claude.code;
				},
				async disconnectClaude() {
					await authorized();
					claude.disconnects++;
				},
				async wipeClaude() {
					await authorized();
					claudeNotes.clear();
					claudeImages.clear();
					inbox.length = 0;
					claude.code = null;
					claude.wipes++;
					claude.disconnects++;
				}
			};
		}
	};
	return server;
}
