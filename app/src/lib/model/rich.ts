import type { Note } from './types';

export type Mark = { type: string; attrs?: Record<string, unknown> };
export type PMNode = {
	type: string;
	attrs?: Record<string, unknown>;
	content?: PMNode[];
	text?: string;
	marks?: Mark[];
};
export type Loss = 'images' | 'formatting';

const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);
const FORMATTING = new Set(['bold', 'italic', 'strike', 'code']);

const doc = (content: PMNode[]): PMNode => ({ type: 'doc', content });

export function fromPlain(text: string): PMNode {
	return doc(
		text.split('\n').map((line): PMNode => {
			const m = /^(#{1,3}) (.*)$/.exec(line);
			const body = m ? m[2] : line;
			const node: PMNode = m
				? { type: 'heading', attrs: { level: m[1].length } }
				: { type: 'paragraph' };
			if (body) node.content = [{ type: 'text', text: body }];
			return node;
		})
	);
}

export function parseDoc(content: string): PMNode {
	try {
		const v: unknown = JSON.parse(content);
		if (v && typeof v === 'object' && (v as PMNode).type === 'doc') return v as PMNode;
	} catch {
		// not JSON: it is plain text
	}
	return fromPlain(content);
}

function walk(n: PMNode, visit: (n: PMNode) => void): void {
	visit(n);
	n.content?.forEach((c) => walk(c, visit));
}

export function imagesOf(d: PMNode): string[] {
	const ids: string[] = [];
	walk(d, (n) => {
		const src = n.type === 'image' ? n.attrs?.src : null;
		if (typeof src !== 'string') return;
		const id = src.replace(/^img:/, '');
		if (!ids.includes(id)) ids.push(id);
	});
	return ids;
}

export function losses(d: PMNode): Loss[] {
	let images = false;
	let formatting = false;
	walk(d, (n) => {
		if (n.type === 'image') images = true;
		if (n.marks?.some((m) => FORMATTING.has(m.type))) formatting = true;
	});
	return [...(images ? ['images' as const] : []), ...(formatting ? ['formatting' as const] : [])];
}

type Ctx = { md: boolean; refs: Map<string, number> };

const hasMark = (n: PMNode, type: string) => n.marks?.find((m) => m.type === type);

function inline(nodes: PMNode[] | undefined, ctx: Ctx): string {
	// consecutive text under one link reads as a single link
	const runs: { href: string | null; parts: string[]; raw: string[] }[] = [];
	for (const n of nodes ?? []) {
		let part: string;
		if (n.type === 'text') part = n.text ?? '';
		else if (n.type === 'hardBreak') part = '\n';
		else if (n.type === 'footnoteRef') {
			const k = ctx.refs.get(String(n.attrs?.id)) ?? 0;
			part = ctx.md ? `[^${k}]` : `[${k}]`;
		} else continue;
		const raw = part;
		if (ctx.md && n.type === 'text') {
			if (hasMark(n, 'code')) part = `\`${part}\``;
			if (hasMark(n, 'italic')) part = `*${part}*`;
			if (hasMark(n, 'bold')) part = `**${part}**`;
			if (hasMark(n, 'strike')) part = `~~${part}~~`;
		}
		const href = hasMark(n, 'link')?.attrs?.href;
		const h = typeof href === 'string' ? href : null;
		const last = runs[runs.length - 1];
		if (last && last.href === h && h !== null) {
			last.parts.push(part);
			last.raw.push(raw);
		} else runs.push({ href: h, parts: [part], raw: [raw] });
	}
	return runs
		.map((r) => {
			const text = r.parts.join('');
			if (r.href === null) return text;
			if (ctx.md) return `[${text}](${r.href})`;
			const plain = r.raw.join('');
			return plain === r.href ? plain : `${plain} (${r.href})`;
		})
		.join('');
}

const textLines = (n: PMNode, ctx: Ctx) => inline(n.content, ctx).split('\n');

function blocks(nodes: PMNode[] | undefined, ctx: Ctx, sep: string[]): string[] {
	const out: string[] = [];
	for (const n of nodes ?? []) {
		const lines = block(n, ctx);
		if (!lines) continue;
		if (out.length) out.push(...sep);
		out.push(...lines);
	}
	return out;
}

function listLines(n: PMNode, ctx: Ctx): string[] {
	const start = typeof n.attrs?.start === 'number' ? n.attrs.start : 1;
	return (n.content ?? []).flatMap((item, i) => {
		const marker =
			n.type === 'orderedList'
				? `${start + i}. `
				: n.type === 'taskList'
					? item.attrs?.checked
						? '- [x] '
						: '- [ ] '
					: '- ';
		const lines = blocks(item.content, ctx, []);
		if (!lines.length) lines.push('');
		return lines.map((l, j) => (j === 0 ? marker + l : l ? '  ' + l : l));
	});
}

function block(n: PMNode, ctx: Ctx): string[] | null {
	switch (n.type) {
		case 'paragraph':
			return textLines(n, ctx);
		case 'heading': {
			const level = Math.min(3, Math.max(1, Number(n.attrs?.level) || 1));
			const [first, ...rest] = textLines(n, ctx);
			return ['#'.repeat(level) + ' ' + first, ...rest];
		}
		case 'bulletList':
		case 'orderedList':
		case 'taskList':
			return listLines(n, ctx);
		case 'blockquote':
			return blocks(n.content, ctx, ctx.md ? [''] : []).map((l) => (l ? '> ' + l : '>'));
		case 'codeBlock': {
			const code = (n.content ?? []).map((c) => c.text ?? '').join('');
			if (!ctx.md) return code.split('\n');
			const lang = typeof n.attrs?.language === 'string' ? n.attrs.language : '';
			return ['```' + lang, ...code.split('\n'), '```'];
		}
		case 'horizontalRule':
			return ['---'];
		default:
			return null;
	}
}

function footnoteLines(d: PMNode, ctx: Ctx): string[] {
	const notes = new Map<string, string>();
	const box = d.content?.find((n) => n.type === 'footnotes');
	for (const f of box?.content ?? []) {
		const text = (f.content ?? []).map((p) => inline(p.content, ctx).replace(/\n/g, ' ')).join(' ');
		notes.set(String(f.attrs?.id), text);
	}
	return [...ctx.refs]
		.filter(([id]) => notes.has(id))
		.map(([id, k]) => (ctx.md ? `[^${k}]: ` : `[${k}] `) + notes.get(id));
}

function render(d: PMNode, md: boolean): string {
	const refs = new Map<string, number>();
	walk(d, (n) => {
		const id = n.type === 'footnoteRef' ? String(n.attrs?.id) : null;
		if (id !== null && !refs.has(id)) refs.set(id, refs.size + 1);
	});
	const ctx: Ctx = { md, refs };
	const body = blocks(d.content, ctx, md ? [''] : []);
	const notes = footnoteLines(d, ctx);
	if (notes.length) body.push('', ...notes);
	return body.join('\n');
}

export const toPlain = (d: PMNode): string => render(d, false);
export const toMarkdown = (d: PMNode): string => render(d, true);

export function headingsOf(d: PMNode): { level: number; text: string }[] {
	const out: { level: number; text: string }[] = [];
	const ctx: Ctx = { md: false, refs: new Map() };
	walk(d, (n) => {
		if (n.type === 'heading')
			out.push({ level: Number(n.attrs?.level) || 1, text: inline(n.content, ctx) });
	});
	return out;
}

const MEMO_MAX = 300;
const memo = new Map<string, string>();

/** A note's text as plain lines: what search, counts and previews read. */
export function textOf(n: Pick<Note, 'type' | 'content'>): string {
	if (n.type !== 'rich') return n.content;
	const hit = memo.get(n.content);
	if (hit !== undefined) return hit;
	const text = toPlain(parseDoc(n.content));
	if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value!);
	memo.set(n.content, text);
	return text;
}
