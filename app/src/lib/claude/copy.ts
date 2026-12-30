import { boardText } from '../model/board';
import { imagesOf, parseDoc, toMarkdown, type PMNode } from '../model/rich';
import { snippet } from '../model/search';
import { ancestors } from '../model/tree';
import type { Note, Tag } from '../model/types';

export type ClaudeCopy = {
	kind: 'plain' | 'rich' | 'board';
	title: string;
	body: string;
	tags: string[];
	imageIds: string[];
	/** A board's: a hash of its content, so a move with no new text still sends a new picture. */
	shapes?: string;
};

/** The doc with each image shown as the text `[image N]`, N by first appearance in `ids`. */
function numbered(n: PMNode, ids: string[], parent: string | null): PMNode {
	if (n.type === 'image') {
		const src = typeof n.attrs?.src === 'string' ? n.attrs.src.replace(/^img:/, '') : '';
		const text: PMNode = { type: 'text', text: `[image ${ids.indexOf(src) + 1}]` };
		return parent === 'paragraph' || parent === 'heading'
			? text
			: { type: 'paragraph', content: [text] };
	}
	if (!Array.isArray(n.content)) return n;
	return {
		...n,
		content: n.content.map((c) => (c && typeof c === 'object' ? numbered(c, ids, n.type) : c))
	};
}

/** A short hash of `s` (53-bit cyrb53), for telling content apart, not for secrecy. */
function hash(s: string): string {
	let h1 = 0xdeadbeef;
	let h2 = 0x41c6ce57;
	for (let i = 0; i < s.length; i++) {
		const c = s.charCodeAt(i);
		h1 = Math.imul(h1 ^ c, 2654435761);
		h2 = Math.imul(h2 ^ c, 1597334677);
	}
	h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
	h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
	return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Tag names as `parent/child` paths; tags that no longer exist are skipped. */
function tagPaths(note: Note, tags: Tag[]): string[] {
	return note.tags.flatMap((id) => {
		const t = tags.find((x) => x.id === id);
		return t ? [[...ancestors(tags, id), t].map((x) => x.name).join('/')] : [];
	});
}

export function claudeCopy(note: Note, tags: Tag[]): ClaudeCopy {
	// untitled: named as the notes list names it
	const base = { title: note.title.trim() || snippet(note), tags: tagPaths(note, tags) };
	if (note.type === 'plain') return { kind: 'plain', ...base, body: note.content, imageIds: [] };
	if (note.type === 'whiteboard')
		return {
			kind: 'board',
			...base,
			body: boardText(note.content),
			imageIds: [],
			shapes: hash(note.content)
		};
	const doc = parseDoc(note.content);
	const imageIds = imagesOf(doc);
	return {
		kind: 'rich',
		...base,
		body: toMarkdown(numbered(doc, imageIds, null)),
		imageIds
	};
}

/** A stable string to tell whether a copy changed. */
export const copyKey = (c: ClaudeCopy): string =>
	JSON.stringify([c.kind, c.title, c.body, c.tags, c.imageIds, ...(c.shapes ? [c.shapes] : [])]);
