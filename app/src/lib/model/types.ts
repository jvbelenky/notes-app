export type NoteType = 'plain' | 'rich' | 'whiteboard';
export type Triage = 'new' | 'on' | 'now';
export type MetaField =
	| 'tags'
	| 'order'
	| 'archived'
	| 'pinned'
	| 'forClaude'
	| 'trashedAt'
	| 'triage'
	| 'triageDue'
	| 'snoozeStep'
	| 'conflict';

export interface Note {
	id: string;
	type: NoteType;
	content: string;
	title: string;
	createdAt: number;
	editedAt: number;
	tags: string[];
	order: number;
	archived: boolean;
	/** Kept at the top of Recent; organising, never an edit. Old notes lack it: read as false. */
	pinned: boolean;
	/** Marked for Claude: a readable copy goes to the server. Old notes lack it: read as false. */
	forClaude: boolean;
	trashedAt: number | null;
	triage: Triage;
	triageDue: number;
	snoozeStep: number;
	deleted: boolean;
	/** Id of a conflict version holding the other side's content, or null. */
	conflict: string | null;
	fieldTimes: Partial<Record<MetaField, number>>;
}

export interface Tag {
	id: string;
	name: string;
	color: string;
	parent: string | null;
	group: boolean;
	order: number;
	x: number | null;
	y: number | null;
	/** Place inside its parent's blob, as a fraction of its radius; null until placed. */
	px?: number | null;
	py?: number | null;
	/** When this tag last changed on this device or was merged; stamped by AppState. */
	changedAt: number;
}

export type Place = 'live' | 'archived' | 'trashed' | 'gone';

export type VersionKind = 'auto' | 'conversion' | 'conflict';

export interface Version {
	id: string;
	noteId: string;
	createdAt: number;
	kind: VersionKind;
	type: NoteType;
	title: string;
	content: string;
	dismissed: boolean;
}

export interface SyncMeta {
	cursor: number;
	revs: Record<string, number>;
	/** The editedAt both sides last held, per note. */
	agreed: Record<string, number>;
	/** editedAts pushed per note whose answer has not come back: the server may hold them. */
	sent: Record<string, number[]>;
	token: string | null;
	key: CryptoKey | null;
	state: 'off' | 'on' | 'refused';
}
