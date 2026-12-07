import { describe, expect, it } from 'vitest';
import { dirOf, stampStrength } from './cardDrag';

describe('dirOf', () => {
	it('picks the dominant axis', () => {
		expect(dirOf(-60, 10)).toBe('l');
		expect(dirOf(60, -10)).toBe('r');
		expect(dirOf(10, -60)).toBe('u');
		expect(dirOf(-10, 60)).toBe('d');
	});
});

describe('stampStrength', () => {
	it('is 0 up to 12 px, grows over the next 88, and is full at 100', () => {
		expect(stampStrength(0)).toBe(0);
		expect(stampStrength(12)).toBe(0);
		expect(stampStrength(56)).toBeCloseTo(0.5);
		expect(stampStrength(100)).toBe(1);
		expect(stampStrength(300)).toBe(1);
	});
});
