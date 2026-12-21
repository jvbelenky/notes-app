import { expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { tipTapDefaultExtensions } from 'tldraw';
import { TL_MARKS, TL_NODES } from '../model/board';

it('TL_NODES and TL_MARKS are what tldraw registers', () => {
	const s = getSchema(tipTapDefaultExtensions);
	expect([...TL_NODES].sort()).toEqual(Object.keys(s.nodes).sort());
	expect([...TL_MARKS].sort()).toEqual(Object.keys(s.marks).sort());
});
