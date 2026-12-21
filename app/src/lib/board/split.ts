// The scissors: a button above a selected text card or sticky note whose text has parts.
import { createElement } from 'react';
import {
	createShapeId,
	useEditor,
	useValue,
	type Editor,
	type TLRichText,
	type TLShape,
	type TLShapeId
} from 'tldraw';
import { gridOf, splitParts } from '../model/board';
import { ICON } from '../ui/icons';

type Card = Extract<TLShape, { type: 'text' | 'note' }>;

/** The one selected text card or sticky note, when its text has two or more parts. */
function splittable(editor: Editor): Card | null {
	const only = editor.getOnlySelectedShape();
	if (!only || (only.type !== 'text' && only.type !== 'note')) return null;
	const card = only as Card;
	const doc = card.props.richText as unknown as Parameters<typeof splitParts>[0];
	return splitParts(doc).length >= 2 ? card : null;
}

/** Replaces the card by one same-type card per part, in a grid from its corner: one undo step. */
export function splitCard(editor: Editor, card: Card): void {
	const parts = splitParts(card.props.richText as unknown as Parameters<typeof splitParts>[0]);
	if (parts.length < 2) return;
	const origin = editor.getShapePageBounds(card.id);
	if (!origin) return;
	editor.markHistoryStoppingPoint('split card');
	editor.run(() => {
		const ids: TLShapeId[] = parts.map(() => createShapeId());
		editor.createShapes(
			parts.map((part, i) => ({
				id: ids[i],
				type: card.type,
				parentId: card.parentId,
				x: card.x,
				y: card.y,
				props: {
					...card.props,
					richText: part as unknown as TLRichText,
					...(card.type === 'note' ? { growY: 0 } : {})
				}
			}))
		);
		const sizes = ids.map((id) => {
			const b = editor.getShapePageBounds(id)!;
			return { w: b.w, h: b.h };
		});
		const at = gridOf(sizes, { x: origin.x, y: origin.y });
		editor.updateShapes(
			ids.map((id, i) => {
				const local = editor.getPointInParentSpace(id, at[i]);
				return { id, type: card.type, x: local.x, y: local.y };
			})
		);
		editor.deleteShape(card.id);
		editor.setSelectedShapes(ids);
	});
}

export function Scissors() {
	const editor = useEditor();
	const spot = useValue(
		'scissors',
		() => {
			const card = splittable(editor);
			const b = editor.getSelectionPageBounds();
			if (!card || !b) return null;
			const p = editor.pageToViewport({ x: b.maxX, y: b.minY });
			return { x: p.x, y: p.y };
		},
		[editor]
	);
	if (!spot) return null;
	return createElement('button', {
		type: 'button',
		className: 'board-scissors',
		'aria-label': 'Split card',
		style: {
			position: 'absolute',
			left: Math.max(4, spot.x - 32),
			top: Math.max(4, spot.y - 40),
			width: 32,
			height: 32,
			padding: 6,
			pointerEvents: 'all',
			cursor: 'pointer',
			border: '1px solid var(--tl-color-muted-2, #ccc)',
			borderRadius: 8,
			background: 'var(--tl-color-panel, #fff)',
			color: 'var(--tl-color-text, #000)'
		},
		dangerouslySetInnerHTML: { __html: ICON.scissors },
		onPointerDown: (e: { stopPropagation(): void }) => e.stopPropagation(),
		onClick: () => {
			const card = splittable(editor);
			if (card) splitCard(editor, card);
		}
	});
}
