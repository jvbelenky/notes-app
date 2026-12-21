import { imageNode, imagesOf, toPlain, type PMNode } from './rich';

export type SeedItem =
	| { kind: 'text'; doc: PMNode; x: number; y: number; w: number }
	| { kind: 'image'; src: string; x: number; y: number; w: number; h: number };

export type BoardItem = {
	id: string;
	kind: 'text' | 'note' | 'image' | 'shape';
	type: string;
	x: number;
	y: number;
	w: number;
	h: number;
	doc: PMNode | null;
	src: string | null;
};

export type Board = { form: 'seed' | 'doc' | 'bad'; items: BoardItem[] };

export const ROW_PX = 24;
/** How far right of a block's content an image must be dropped to leave the text for a board. */
export const FREE_PX = 96;

/** Whether a drop at `x` is beside a block (past its content by FREE_PX) and still in the column. */
export function isFreeDrop(contentRight: number, columnRight: number, x: number): boolean {
	return x >= contentRight + FREE_PX && x <= columnRight;
}
const LINE_PX = 26;
const NOTE_PX = 200;

type Rec = Record<string, unknown>;
const isRec = (x: unknown): x is Rec => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (x: unknown, d = 0): number => (typeof x === 'number' && Number.isFinite(x) ? x : d);
const bad: Board = { form: 'bad', items: [] };

const isDoc = (x: unknown): x is PMNode => isRec(x) && x.type === 'doc';

function lines(d: PMNode | null): number {
	if (!d) return 1;
	try {
		return Math.max(1, toPlain(d).split('\n').length);
	} catch {
		return 1;
	}
}

function fromSeed(seed: unknown[]): Board | null {
	const items: BoardItem[] = [];
	for (const [i, s] of seed.entries()) {
		if (!isRec(s)) return null;
		const id = `seed:${i}`;
		if (s.kind === 'text' && isDoc(s.doc)) {
			const w = num(s.w, 480);
			items.push({
				id,
				kind: 'text',
				type: 'text',
				x: num(s.x),
				y: num(s.y),
				w,
				h: lines(s.doc) * LINE_PX,
				doc: s.doc,
				src: null
			});
		} else if (s.kind === 'image' && typeof s.src === 'string') {
			items.push({
				id,
				kind: 'image',
				type: 'image',
				x: num(s.x),
				y: num(s.y),
				w: num(s.w),
				h: num(s.h),
				doc: null,
				src: s.src
			});
		} else return null;
	}
	return { form: 'seed', items };
}

function fromDoc(doc: unknown): Board | null {
	if (!isRec(doc) || !isRec(doc.store)) return null;
	const store = doc.store;
	const pageOf = (s: Rec) => {
		let x = num(s.x);
		let y = num(s.y);
		let parent = s.parentId;
		for (
			let hops = 0;
			typeof parent === 'string' && parent.startsWith('shape:') && hops < 50;
			hops++
		) {
			const p = store[parent];
			if (!isRec(p)) break;
			x += num(p.x);
			y += num(p.y);
			parent = p.parentId;
		}
		return { x, y };
	};
	const items: BoardItem[] = [];
	for (const [key, r] of Object.entries(store)) {
		if (!isRec(r) || r.typeName !== 'shape') continue;
		const props = isRec(r.props) ? r.props : {};
		const type = typeof r.type === 'string' ? r.type : '';
		const kind =
			type === 'text' ? 'text' : type === 'note' ? 'note' : type === 'image' ? 'image' : 'shape';
		const scale = num(props.scale, 1);
		const rich = isDoc(props.richText) ? props.richText : null;
		let src: string | null = null;
		if (kind === 'image' && typeof props.assetId === 'string') {
			const a = store[props.assetId];
			const ap = isRec(a) && isRec(a.props) ? a.props : null;
			// tldraw only takes some URL schemes, so a board's doc holds `asset:img:<id>`
			if (ap && typeof ap.src === 'string') src = ap.src.replace(/^asset:(?=img:)/, '');
		}
		const w = kind === 'note' ? NOTE_PX * scale : num(props.w) * scale;
		const h =
			kind === 'note'
				? NOTE_PX * scale
				: kind === 'text'
					? lines(rich) * LINE_PX * scale
					: num(props.h) * scale;
		const { x, y } = pageOf(r);
		items.push({
			id: typeof r.id === 'string' ? r.id : key,
			kind,
			type,
			x,
			y,
			w,
			h,
			doc: rich,
			src
		});
	}
	return { form: 'doc', items };
}

/** A board's content read without tldraw: a seed, a doc, or `bad` (never rewritten). */
export function parseBoard(content: string): Board {
	if (content === '') return { form: 'seed', items: [] };
	let v: unknown;
	try {
		v = JSON.parse(content);
	} catch {
		return bad;
	}
	if (!isRec(v) || v.board !== 1) return bad;
	if (Array.isArray(v.seed)) return fromSeed(v.seed) ?? bad;
	if ('doc' in v) return fromDoc(v.doc) ?? bad;
	return bad;
}

export function seedContent(items: SeedItem[]): string {
	return JSON.stringify({ board: 1, seed: items });
}

/** Rows (tops within ROW_PX of the row's first) top to bottom, each left to right. */
export function readingOrder<T extends { x: number; y: number }>(items: T[]): T[] {
	const byTop = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
	const rows: T[][] = [];
	let top = 0;
	for (const it of byTop) {
		const row = rows[rows.length - 1];
		if (row && it.y - top <= ROW_PX) row.push(it);
		else {
			rows.push([it]);
			top = it.y;
		}
	}
	return rows.flatMap((r) => r.sort((a, b) => a.x - b.x));
}

/** A card's text; a damaged card gives none rather than throwing. */
function cardText(d: PMNode): string | null {
	try {
		return toPlain(d);
	} catch {
		return null;
	}
}

export function boardText(content: string): string {
	const b = parseBoard(content);
	if (b.form === 'bad') return content;
	return readingOrder(b.items)
		.map((i) => (i.doc ? cardText(i.doc) : null))
		.filter((t) => t !== null)
		.join('\n');
}

export function boardImages(content: string): string[] {
	const ids: string[] = [];
	for (const i of readingOrder(parseBoard(content).items)) {
		if (i.kind !== 'image' || !i.src) continue;
		const id = i.src.replace(/^img:/, '');
		if (!ids.includes(id)) ids.push(id);
	}
	return ids;
}

/**
 * The nodes and marks tldraw 5.7.0's text shapes can hold: `tipTapDefaultExtensions` in
 * node_modules/tldraw/dist-esm/lib/utils/text/richText.mjs (StarterKit without blockquote,
 * codeBlock and horizontalRule, plus Highlight, TaskList and TaskItem). board/schema.test.ts
 * checks them against tldraw's own schema.
 */
export const TL_NODES: ReadonlySet<string> = new Set([
	'doc',
	'paragraph',
	'text',
	'hardBreak',
	'heading',
	'bulletList',
	'orderedList',
	'listItem',
	'taskList',
	'taskItem'
]);
export const TL_MARKS: ReadonlySet<string> = new Set([
	'bold',
	'italic',
	'strike',
	'code',
	'underline',
	'link',
	'highlight'
]);

const TEXTBLOCKS = new Set(['paragraph', 'heading']);
const ITEMS = new Set(['listItem', 'taskItem']);
const kidsOf = (n: PMNode): PMNode[] =>
	Array.isArray(n.content) ? n.content.filter((c) => isRec(c)) : [];
const marksOf = (n: PMNode) =>
	Array.isArray(n.marks) ? n.marks.filter((m) => isRec(m) && TL_MARKS.has(m.type)) : [];
const textNode = (text: string, marks: PMNode['marks'] = []): PMNode =>
	marks.length ? { type: 'text', text, marks } : { type: 'text', text };
const para = (content: PMNode[]): PMNode =>
	content.length ? { type: 'paragraph', content } : { type: 'paragraph' };

/**
 * A rich doc as a tldraw text card's content: what tldraw shows is kept, images are dropped, and
 * every other block becomes paragraphs of its plain text (`> ` quotes, code lines, `---`), with
 * footnote refs as `[n]` and the footnotes as `[n] text` paragraphs at the end.
 */
export function forBoardText(doc: PMNode): PMNode {
	const refs = new Map<string, number>();
	const number = (n: PMNode) => {
		if (n.type === 'footnoteRef') {
			const id = String(n.attrs?.id);
			if (!refs.has(id)) refs.set(id, refs.size + 1);
		}
		kidsOf(n).forEach(number);
	};
	number(doc);
	const ref = (n: PMNode) => `[${refs.get(String(n.attrs?.id)) ?? 0}]`;
	// footnote refs as their text, so toPlain numbers them as the whole doc does
	const withRefs = (n: PMNode): PMNode =>
		n.type === 'footnoteRef'
			? textNode(ref(n))
			: Array.isArray(n.content)
				? { ...n, content: kidsOf(n).map(withRefs) }
				: n;
	const plainLines = (n: PMNode): string[] =>
		toPlain({ type: 'doc', content: [withRefs(n)] }).split('\n');

	const inline = (c: PMNode): PMNode[] => {
		if (c.type === 'text')
			return typeof c.text === 'string' && c.text ? [textNode(c.text, marksOf(c))] : [];
		if (c.type === 'hardBreak') return [{ type: 'hardBreak' }];
		if (c.type === 'footnoteRef') return [textNode(ref(c))];
		if (c.type === 'image') return [];
		const text = plainLines({ type: 'paragraph', content: [c] }).join(' ');
		return text ? [textNode(text)] : [];
	};

	const block = (n: PMNode): PMNode[] => {
		if (n.type === 'image' || n.type === 'footnotes') return [];
		if (TEXTBLOCKS.has(n.type)) {
			const content = kidsOf(n).flatMap(inline);
			const { content: _, ...rest } = n;
			return [content.length ? { ...rest, content } : rest];
		}
		if (TL_NODES.has(n.type) && n.type !== 'text' && n.type !== 'hardBreak') {
			const content = kidsOf(n).flatMap(block);
			// a list item must start with a paragraph
			if (ITEMS.has(n.type) && content[0]?.type !== 'paragraph') content.unshift(para([]));
			return [{ ...n, content }];
		}
		if (n.type === 'codeBlock') {
			const code = kidsOf(n)
				.map((c) => (typeof c.text === 'string' ? c.text : ''))
				.join('');
			const marks = TL_MARKS.has('code') ? [{ type: 'code' }] : [];
			return code.split('\n').map((l) => para(l ? [textNode(l, marks)] : []));
		}
		const lines = plainLines(n);
		if (lines.length === 1 && lines[0] === '') return [];
		return lines.map((l) => para(l ? [textNode(l)] : []));
	};

	const content = kidsOf(doc).flatMap(block);
	const notes = new Map<string, string>();
	for (const box of kidsOf(doc).filter((n) => n.type === 'footnotes'))
		for (const f of kidsOf(box))
			notes.set(
				String(f.attrs?.id),
				kidsOf(f)
					.map((p) => plainLines(p).join(' '))
					.join(' ')
			);
	const tail = [...refs].filter(([id]) => notes.has(id));
	if (tail.length) {
		content.push(para([]));
		for (const [id, k] of tail) content.push(para([textNode(`[${k}] ${notes.get(id)}`)]));
	}
	if (!content.length) content.push(para([]));
	return { type: 'doc', content };
}

const COL_X = 520;
const IMG_W = 320;
const IMG_H = 240;

/**
 * A rich doc as a board's seed: all its text in one card at (0, 0), its images in a column at
 * x 520, 24 apart. `placed` puts that image at (520, y) and stacks the others without it.
 */
export function richToSeed(
	doc: PMNode,
	placed?: { src: string; y: number },
	sizes?: (id: string) => { w: number; h: number } | undefined
): SeedItem[] {
	const out: SeedItem[] = [];
	const text = forBoardText(doc);
	if (toPlain(text) !== '') out.push({ kind: 'text', doc: text, x: 0, y: 0, w: 480 });
	// 320 wide; the height follows the image's own shape when it is known
	const fit = (id: string) => {
		const n = sizes?.(id);
		return n && n.w > 0 && n.h > 0 ? Math.max(1, Math.round((IMG_W * n.h) / n.w)) : IMG_H;
	};
	let y = 0;
	let found: string | null = null;
	for (const id of imagesOf(doc)) {
		const src = `img:${id}`;
		if (placed && src === placed.src) {
			found = id;
			continue;
		}
		const h = fit(id);
		out.push({ kind: 'image', src, x: COL_X, y, w: IMG_W, h });
		y += h + ROW_PX;
	}
	if (placed && found !== null)
		out.push({ kind: 'image', src: placed.src, x: COL_X, y: placed.y, w: IMG_W, h: fit(found) });
	return out;
}

/** The marks the rich editor has (rich/editor.ts); board/schema.test.ts checks them. */
export const RICH_MARKS: ReadonlySet<string> = new Set([
	'bold',
	'italic',
	'strike',
	'code',
	'link'
]);
const RICH_LEVEL = 3;

/**
 * A card's blocks as the rich editor can hold them: marks it lacks are dropped, deeper headings
 * become level 3, and blocks tldraw doesn't make become paragraphs of their text. `changed`
 * hears when any of that happened.
 */
function forRich(blocks: PMNode[], changed: () => void): PMNode[] {
	const inline = (c: PMNode): PMNode[] => {
		if (c.type === 'hardBreak') return [{ type: 'hardBreak' }];
		if (c.type !== 'text') {
			changed();
			const t = cardText({ type: 'doc', content: [{ type: 'paragraph', content: [c] }] }) ?? '';
			return t ? [textNode(t)] : [];
		}
		if (typeof c.text !== 'string' || !c.text) return [];
		const all = Array.isArray(c.marks) ? c.marks : [];
		const kept = all.filter((m) => isRec(m) && RICH_MARKS.has(m.type));
		if (kept.length !== all.length) changed();
		return [textNode(c.text, kept)];
	};
	const block = (n: PMNode): PMNode[] => {
		if (TEXTBLOCKS.has(n.type)) {
			const content = kidsOf(n).flatMap(inline);
			const { content: _, ...rest } = n;
			let out: PMNode = content.length ? { ...rest, content } : rest;
			if (n.type === 'heading' && num(n.attrs?.level, 1) > RICH_LEVEL) {
				changed();
				out = { ...out, attrs: { ...n.attrs, level: RICH_LEVEL } };
			}
			return [out];
		}
		if (TL_NODES.has(n.type) && !['doc', 'text', 'hardBreak'].includes(n.type)) {
			const content = kidsOf(n).flatMap(block);
			if (ITEMS.has(n.type) && content[0]?.type !== 'paragraph') content.unshift(para([]));
			return [{ ...n, content }];
		}
		changed();
		const t = cardText({ type: 'doc', content: [n] }) ?? '';
		return t.split('\n').map((l) => para(l ? [textNode(l)] : []));
	};
	return blocks.flatMap(block);
}

/**
 * A board as a rich doc, in reading order, and what that flattens. `dropped` is true when an
 * image this build can't keep (not `img:`) or a damaged card was left out; `formatting` when
 * a card held formatting the rich editor lacks (tldraw's highlight and underline).
 */
export function boardToDoc(b: Board): {
	doc: PMNode;
	drawings: boolean;
	positions: boolean;
	dropped: boolean;
	formatting: boolean;
} {
	const blocks: PMNode[] = [];
	let dropped = false;
	let formatting = false;
	let held = 0;
	for (const i of readingOrder(b.items)) {
		if (i.kind === 'image') {
			if (i.src?.startsWith('img:')) {
				blocks.push(imageNode(i.src.slice('img:'.length)));
				held++;
			} else dropped = true;
		} else if (i.doc) {
			const t = cardText(i.doc);
			if (t === null) dropped = true;
			else if (t !== '') {
				blocks.push(...forRich(kidsOf(i.doc), () => (formatting = true)));
				held++;
			}
		}
	}
	if (!blocks.length) blocks.push({ type: 'paragraph' });
	return {
		doc: { type: 'doc', content: blocks },
		drawings: b.items.some((i) => i.kind === 'shape'),
		positions: held >= 2,
		dropped,
		formatting
	};
}

const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);
const docOf = (blocks: PMNode[]): PMNode => ({ type: 'doc', content: blocks });
const hasText = (n: PMNode): boolean =>
	cardText(docOf([n])) !== null && cardText(docOf([n])) !== '';

/** A doc as separate docs, one per heading section, or with no headings one per line. */
export function splitParts(doc: PMNode): PMNode[] {
	const blocks = kidsOf(doc);
	let parts: PMNode[];
	if (blocks.some((b) => b.type === 'heading')) {
		const sections: PMNode[][] = [];
		for (const b of blocks) {
			if (b.type === 'heading' || !sections.length) sections.push([b]);
			else sections[sections.length - 1].push(b);
		}
		parts = sections.filter((s) => s.some(hasText)).map(docOf);
	} else {
		const out: PMNode[] = [];
		const walk = (n: PMNode) => {
			if (LISTS.has(n.type)) kidsOf(n).forEach(walk);
			else if (ITEMS.has(n.type)) {
				const own = kidsOf(n).filter((c) => !LISTS.has(c.type));
				if (own.some(hasText)) out.push(docOf(own));
				kidsOf(n)
					.filter((c) => LISTS.has(c.type))
					.forEach(walk);
			} else if (hasText(n)) out.push(docOf([n]));
		};
		blocks.forEach(walk);
		parts = out;
	}
	return parts.length < 2 ? [doc] : parts;
}

/** Positions for cards in `ceil(√n)` columns from `origin`, a column as wide as its widest card. */
export function gridOf(
	sizes: { w: number; h: number }[],
	origin: { x: number; y: number },
	gap = 24
): { x: number; y: number }[] {
	const cols = Math.ceil(Math.sqrt(sizes.length));
	const colW: number[] = [];
	const rowH: number[] = [];
	sizes.forEach((s, i) => {
		const c = i % cols;
		const r = Math.floor(i / cols);
		colW[c] = Math.max(colW[c] ?? 0, s.w);
		rowH[r] = Math.max(rowH[r] ?? 0, s.h);
	});
	return sizes.map((_, i) => {
		const c = i % cols;
		const r = Math.floor(i / cols);
		return {
			x: origin.x + colW.slice(0, c).reduce((a, w) => a + w + gap, 0),
			y: origin.y + rowH.slice(0, r).reduce((a, h) => a + h + gap, 0)
		};
	});
}
