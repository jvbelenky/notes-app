import { describe, expect, it, vi } from 'vitest';
import { edgeBack } from './edgeBack';

type Handler = (e: unknown) => void;

function setup() {
	const handlers = new Map<string, Handler>();
	const el = {
		addEventListener: (t: string, h: Handler) => handlers.set(t, h),
		removeEventListener: (t: string) => handlers.delete(t)
	} as unknown as HTMLElement;
	const onback = vi.fn();
	const stop = edgeBack(el, onback);
	const touch = (x: number, y: number) => ({ clientX: x, clientY: y });
	const drag = (x0: number, y0: number, x1: number, y1: number) => {
		handlers.get('touchstart')?.({ touches: [touch(x0, y0)] });
		handlers.get('touchend')?.({ changedTouches: [touch(x1, y1)] });
	};
	return { onback, drag, stop, handlers };
}

describe('edgeBack', () => {
	it('fires for a 10 px start and 100 px travel right', () => {
		const { onback, drag } = setup();
		drag(10, 300, 110, 310);
		expect(onback).toHaveBeenCalledTimes(1);
	});
	it('ignores a 60 px start', () => {
		const { onback, drag } = setup();
		drag(60, 300, 200, 300);
		expect(onback).not.toHaveBeenCalled();
	});
	it('ignores a vertical drag, a short travel and a leftward one', () => {
		const { onback, drag } = setup();
		drag(10, 300, 60, 300);
		drag(10, 300, 100, 500);
		drag(10, 300, -50, 300);
		expect(onback).not.toHaveBeenCalled();
	});
	it('detaches', () => {
		const { stop, handlers } = setup();
		stop();
		expect(handlers.size).toBe(0);
	});
});
