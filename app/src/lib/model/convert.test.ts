import { describe, expect, it } from 'vitest';
import { convertContent, lossText, promotesAt } from './convert';

describe('convertContent', () => {
	it('plain to rich and back', () => {
		const rich = convertContent({ type: 'plain', content: '# A\nb' }, 'rich');
		expect(rich.losses).toEqual([]);
		expect(JSON.parse(rich.content).type).toBe('doc');
		expect(convertContent({ type: 'rich', content: rich.content }, 'plain')).toEqual({
			content: '# A\nb',
			losses: []
		});
	});

	it('same type keeps the content', () => {
		expect(convertContent({ type: 'rich', content: 'x' }, 'rich')).toEqual({
			content: 'x',
			losses: []
		});
	});

	it('rich to plain names what it drops', () => {
		const content = JSON.stringify({
			type: 'doc',
			content: [
				{ type: 'paragraph', content: [{ type: 'text', text: 'b', marks: [{ type: 'bold' }] }] }
			]
		});
		expect(convertContent({ type: 'rich', content }, 'plain')).toEqual({
			content: 'b',
			losses: ['formatting']
		});
	});

	it('rich that is not a doc gives its text', () => {
		expect(convertContent({ type: 'rich', content: '{broken\n# x' }, 'plain').content).toBe(
			'{broken\n# x'
		);
	});
});

it('lossText', () => {
	expect(lossText(['images'])).toBe('Plain text drops images');
	expect(lossText(['formatting'])).toBe('Plain text drops formatting');
	expect(lossText(['images', 'formatting'])).toBe('Plain text drops images and formatting');
});

describe('promotesAt', () => {
	it('a space typed after # starts a heading', () => {
		expect(promotesAt('# ', 2, 'insertText', ' ')).toBe(0);
		expect(promotesAt('x\n## ', 5, 'insertText', ' ')).toBe(1);
		expect(promotesAt('x\n### \ny', 6, 'insertText', ' ')).toBe(1);
	});

	it('anything else stays plain', () => {
		expect(promotesAt('#### ', 5, 'insertText', ' ')).toBe(null);
		expect(promotesAt('a # ', 4, 'insertText', ' ')).toBe(null);
		expect(promotesAt('# ', 2, 'insertFromPaste', ' ')).toBe(null);
		expect(promotesAt('# ', 2, 'insertFromPaste', null)).toBe(null);
		expect(promotesAt('#a', 2, 'insertText', 'a')).toBe(null);
		expect(promotesAt('# x', 2, 'insertText', ' ')).toBe(0);
	});
});
