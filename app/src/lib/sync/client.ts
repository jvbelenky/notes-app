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
}

export function httpTransport(baseUrl: string, token: string): Transport {
	const base = baseUrl.replace(/\/+$/, '');

	/** Sends a request; a 404 is answered null when `missingOk`, any other failure throws. */
	async function send(
		method: 'GET' | 'POST' | 'PUT',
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

	async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> {
		const json = body === undefined ? undefined : JSON.stringify(body);
		return (await send(method, path, json === undefined ? null : 'application/json', json))!;
	}

	const imagePath = (id: string) => `/v1/images/${encodeURIComponent(id)}`;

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
		}
	};
}
