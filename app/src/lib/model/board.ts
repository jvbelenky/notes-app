import { toPlain, type PMNode } from './rich';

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
			if (ap && typeof ap.src === 'string') src = ap.src;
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

export function boardText(content: string): string {
	const b = parseBoard(content);
	if (b.form === 'bad') return content;
	return readingOrder(b.items)
		.filter((i) => i.doc)
		.map((i) => toPlain(i.doc!))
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
