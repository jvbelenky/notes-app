import { boardText } from '../model/board';
import { imagesOf, parseDoc, toMarkdown, type PMNode } from '../model/rich';
import { ancestors } from '../model/tree';
import type { Note, Tag } from '../model/types';

export type ClaudeCopy = {
	kind: 'plain' | 'rich' | 'board';
	title: string;
	body: string;
	tags: string[];
	imageIds: string[];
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

/** Tag names as `parent/child` paths; tags that no longer exist are skipped. */
function tagPaths(note: Note, tags: Tag[]): string[] {
	return note.tags.flatMap((id) => {
		const t = tags.find((x) => x.id === id);
		return t ? [[...ancestors(tags, id), t].map((x) => x.name).join('/')] : [];
	});
}

export function claudeCopy(note: Note, tags: Tag[]): ClaudeCopy {
	const base = { title: note.title, tags: tagPaths(note, tags) };
	if (note.type === 'plain') return { kind: 'plain', ...base, body: note.content, imageIds: [] };
	if (note.type === 'whiteboard')
		return { kind: 'board', ...base, body: boardText(note.content), imageIds: [] };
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
	JSON.stringify([c.kind, c.title, c.body, c.tags, c.imageIds]);
