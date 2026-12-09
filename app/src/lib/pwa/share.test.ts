import { describe, expect, it } from 'vitest';
import { sharedText } from './share';

const q = (s: string) => sharedText(new URLSearchParams(s));

describe('sharedText', () => {
	it('takes text', () => expect(q('text=hello')).toBe('hello'));
	it('joins title and url', () =>
		expect(q('title=Page&url=https://a.b')).toBe('Page\nhttps://a.b'));
	it('drops a part already contained', () =>
		expect(q('text=see https://a.b&url=https://a.b')).toBe('see https://a.b'));
	it('is null when blank', () => expect(q('title=&text=%20')).toBeNull());
	it('is null with no params', () => expect(q('')).toBeNull());
});
