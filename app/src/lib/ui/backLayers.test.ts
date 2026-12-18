import { expect, it } from 'vitest';
import { closeBackLayer, pushBackLayer } from './backLayers';

it('closes the newest layer first, and none once all are gone', () => {
	const closed: string[] = [];
	const offA = pushBackLayer(() => closed.push('a'));
	const offB = pushBackLayer(() => closed.push('b'));
	expect(closeBackLayer()).toBe(true);
	offB();
	expect(closeBackLayer()).toBe(true);
	offA();
	expect(closeBackLayer()).toBe(false);
	expect(closed).toEqual(['b', 'a']);
});
