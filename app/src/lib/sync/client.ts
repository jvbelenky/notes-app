import type { InboxItem } from '../claude/apply';
import type { VersionKind } from '../model/types';

/** The server refused the token: stop syncing until it is set again. */
export class Refused extends Error {
	constructor(message = 'Refused') {
		super(message);
		this.name = 'Refused';
	}
}

/** The server could not be reached or failed: try again later. */
export class Offline extends Error {
	constructor(message = 'Offline', options?: ErrorOptions) {
		super(message, options);
		this.name = 'Offline';
	}
}

/** The server will not take what was sent (a 400 or 413): sending it again changes nothing. */
export class Rejected extends Offline {
	constructor(public status: number) {
		super(`HTTP ${status}`);
		this.name = 'Rejected';
	}
}

export type ItemKind = 'note' | 'tag';

/** An item as the server holds it; a tombstone's blob seals `{ deleted: true }`. */
export interface Row {
	kind: ItemKind;
	id: string;
	rev: number;
	seq: number;
	stamp: number;
	deleted: boolean;
	blob: string | null;
}

export interface PushItem {
	kind: ItemKind;
	id: string;
	baseRev: number;
	stamp: number;
	deleted: boolean;
	/** Sealed, a delete too: `{ deleted: true }`. */
	blob: string;
}

/** Refused with the server's row, or `error` when the server cannot take the item at all. */
export type PushResult =
	| { ok: true; rev: number; seq: number }
	| { ok: false; row: Row }
	| { ok: false; error: 'too-large' };

export interface Page {
	items: Row[];
	cursor: number;
	more: boolean;
}

export interface VersionBlob {
	id: string;
	noteId: string;
	createdAt: number;
	kind: VersionKind;
	blob: string;
}

/** A note as Claude reads it: in the clear, images named as uploaded (`1.jpg`, `board.png`). */
export interface ClaudeNoteBody {
	kind: 'plain' | 'rich' | 'board';
	title: string;
	body: string;
	tags: string[];
	images: string[];
}

export type ClaudeImageType = 'image/jpeg' | 'image/png';

/** What a claim of the inbox answers. */
export interface Claimed {
	items: InboxItem[];
	copies: string[] | null;
}

export interface Transport {
	claim(token: string): Promise<void>;
	pull(since: number): Promise<Page>;
	push(items: PushItem[]): Promise<PushResult[]>;
	putVersions(vs: VersionBlob[]): Promise<void>;
	versions(noteId: string): Promise<(VersionBlob & { dismissed: boolean })[]>;
	dismiss(id: string): Promise<void>;
	/** Stores an image's sealed bytes under its id; storing it again is harmless. */
	putImage(id: string, body: Uint8Array): Promise<void>;
	/** An image's sealed bytes, or null when the server has none. */
	getImage(id: string): Promise<ArrayBuffer | null>;
	/** Stores the readable copy of a note marked For Claude, over any before it. */
	putClaudeNote(id: string, copy: ClaudeNoteBody): Promise<void>;
	/** Removes a note's readable copy and its images; removing one not there is harmless. */
	deleteClaudeNote(id: string): Promise<void>;
	putClaudeImage(
		noteId: string,
		name: string,
		bytes: Uint8Array,
		type: ClaudeImageType
	): Promise<void>;
	/**
	 * The inbox items this device now holds (for a few minutes), oldest first, and the ids of the
	 * notes with a copy up (null from a server that does not say).
	 */
	claimInbox(device: string): Promise<Claimed>;
	/** Removes applied items from the inbox. */
	ackInbox(ids: string[]): Promise<void>;
	/** A one-time code for Claude's sign-in page. */
	pairClaude(): Promise<string>;
	/** Signs Claude out everywhere. */
	disconnectClaude(): Promise<void>;
	/**
	 * Removes all Claude can read or has queued, and signs it out: sync is being turned off.
	 * A server without that route (404) has nothing to wipe: done.
	 */
	wipeClaude(): Promise<void>;
}

export function httpTransport(baseUrl: string, token: string): Transport {
	const base = baseUrl.replace(/\/+$/, '');

	/** Sends a request; a 404 is answered null when `missingOk`, any other failure throws. */
	async function send(
		method: 'GET' | 'POST' | 'PUT' | 'DELETE',
		path: string,
		type: string | null,
		body: BodyInit | undefined,
		missingOk = false
	): Promise<Response | null> {
		const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
		if (type) headers['Content-Type'] = type;
		let res: Response;
		try {
			res = await fetch(base + path, { method, headers, body });
		} catch (cause) {
			throw new Offline('Offline', { cause });
		}
		if (res.status === 401) throw new Refused();
		if (missingOk && res.status === 404) return null;
		if (res.status === 400 || res.status === 413) throw new Rejected(res.status);
		if (!res.ok) throw new Offline(`HTTP ${res.status}`);
		return res;
	}

	async function call(
		method: 'GET' | 'POST' | 'PUT' | 'DELETE',
		path: string,
		body?: unknown
	): Promise<Response> {
		const json = body === undefined ? undefined : JSON.stringify(body);
		return (await send(method, path, json === undefined ? null : 'application/json', json))!;
	}

	const imagePath = (id: string) => `/v1/images/${encodeURIComponent(id)}`;
	const claudeNote = (id: string) => `/v1/claude/notes/${encodeURIComponent(id)}`;

	async function json<T>(res: Response): Promise<T> {
		try {
			return (await res.json()) as T;
		} catch (cause) {
			throw new Offline('Bad response', { cause });
		}
	}

	return {
		async claim(t) {
			await call('POST', '/v1/claim', { token: t });
		},
		async pull(since) {
			return json<Page>(await call('GET', `/v1/pull?since=${encodeURIComponent(since)}`));
		},
		async push(items) {
			return (await json<{ results: PushResult[] }>(await call('POST', '/v1/push', { items })))
				.results;
		},
		async putVersions(versions) {
			await call('POST', '/v1/versions', { versions });
		},
		async versions(noteId) {
			const res = await call('GET', `/v1/versions?note=${encodeURIComponent(noteId)}`);
			return (await json<{ versions: (VersionBlob & { dismissed: boolean })[] }>(res)).versions;
		},
		async dismiss(id) {
			await call('POST', '/v1/versions/dismiss', { id });
		},
		async putImage(id, body) {
			await send('PUT', imagePath(id), 'application/octet-stream', body as BodyInit);
		},
		async getImage(id) {
			const res = await send('GET', imagePath(id), null, undefined, true);
			if (!res) return null;
			try {
				return await res.arrayBuffer();
			} catch (cause) {
				throw new Offline('Bad response', { cause });
			}
		},
		async putClaudeNote(id, copy) {
			await call('PUT', claudeNote(id), copy);
		},
		async deleteClaudeNote(id) {
			await call('DELETE', claudeNote(id));
		},
		async putClaudeImage(noteId, name, bytes, type) {
			const path = `/v1/claude/images/${encodeURIComponent(noteId)}/${encodeURIComponent(name)}`;
			await send('PUT', path, type, bytes as BodyInit);
		},
		async claimInbox(device) {
			const r = await json<{ items: InboxItem[]; copies?: string[] }>(
				await call('POST', '/v1/claude/inbox/claim', { device })
			);
			return { items: r.items, copies: Array.isArray(r.copies) ? r.copies : null };
		},
		async ackInbox(ids) {
			await call('POST', '/v1/claude/inbox/ack', { ids });
		},
		async pairClaude() {
			return (await json<{ code: string }>(await call('POST', '/v1/claude/pair'))).code;
		},
		async disconnectClaude() {
			await call('POST', '/v1/claude/disconnect');
		},
		async wipeClaude() {
			// a 404: a server without Claude's side has nothing to wipe
			await send('POST', '/v1/claude/wipe', null, undefined, true);
		}
	};
}
