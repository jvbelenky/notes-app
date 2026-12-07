export type NoteType = 'plain' | 'rich' | 'whiteboard';
export type Triage = 'new' | 'on' | 'now';
export type MetaField =
	| 'tags'
	| 'order'
	| 'archived'
	| 'trashedAt'
	| 'triage'
	| 'triageDue'
	| 'snoozeStep';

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
	trashedAt: number | null;
	triage: Triage;
	triageDue: number;
	snoozeStep: number;
	deleted: boolean;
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
}

export type Place = 'live' | 'archived' | 'trashed' | 'gone';
