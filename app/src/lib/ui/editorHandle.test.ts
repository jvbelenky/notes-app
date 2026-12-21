import { afterEach, expect, it, vi } from 'vitest';
import { setPendingFocus, takePendingFocus } from './editorHandle';

afterEach(() => vi.useRealTimers());

it('pending focus is taken once', () => {
	setPendingFocus('a');
	expect(takePendingFocus('a')).toBe(true);
	expect(takePendingFocus('a')).toBe(false);
});

it('pending focus a board never took goes stale', () => {
	vi.useFakeTimers();
	setPendingFocus('b');
	vi.advanceTimersByTime(5000);
	expect(takePendingFocus('b')).toBe(false);
});
