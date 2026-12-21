import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	copyImage,
	counts,
	goneText,
	noteOnScreen,
	presetAt,
	shareFile,
	shortDay,
	snoozeAt,
	snoozePresets
} from './noteActions';

describe('snoozePresets', () => {
	it('tomorrow, this weekend, next week and a month at 9:00 local', () => {
		const thu = new Date(2026, 11, 17, 15, 30).getTime();
		const ps = snoozePresets(thu);
		expect(ps.map((p) => p.key)).toEqual(['tomorrow', 'weekend', 'week', 'month']);
		const [t, s, w, m] = ps.map((p) => new Date(p.at));
		expect([t.getMonth(), t.getDate(), t.getHours(), t.getMinutes()]).toEqual([11, 18, 9, 0]);
		expect([s.getDay(), s.getDate(), s.getHours()]).toEqual([6, 19, 9]);
		expect([w.getDay(), w.getDate(), w.getHours()]).toEqual([1, 21, 9]);
		expect([m.getFullYear(), m.getMonth(), m.getDate()]).toEqual([2027, 0, 17]);
		expect(presetAt('weekend', thu)).toBe(ps[1].at);
	});
	it('on a Saturday the weekend is the next one', () => {
		const sat = new Date(2026, 11, 19, 10).getTime();
		expect(new Date(presetAt('weekend', sat)).getDate()).toBe(26);
	});
	it('next week from a Monday is seven days on; month clamps to month end', () => {
		const mon = new Date(2026, 11, 7, 10).getTime();
		expect(new Date(presetAt('week', mon)).getDate()).toBe(14);
		const jan31 = new Date(2026, 0, 31, 10).getTime();
		const m = new Date(presetAt('month', jan31));
		expect([m.getMonth(), m.getDate()]).toEqual([1, 28]);
	});
});

describe('counts', () => {
	it('counts words and characters', () => {
		expect(counts('hello brave new world')).toBe('4 words · 21 characters');
		expect(counts('a')).toBe('1 word · 1 character');
		expect(counts('')).toBe('0 words · 0 characters');
	});
});

describe('snoozeAt', () => {
	const now = new Date(2026, 11, 9, 15).getTime();
	it('takes a day at 9:00 local', () => {
		const at = new Date(snoozeAt('2026-12-10', now)!);
		expect([at.getDate(), at.getHours()]).toEqual([10, 9]);
	});
	it('refuses a time that has passed, and an empty value', () => {
		expect(snoozeAt('2026-12-09', now)).toBeNull();
		expect(snoozeAt('2026-12-01', now)).toBeNull();
		expect(snoozeAt('', now)).toBeNull();
	});
});

describe('noteOnScreen', () => {
	it('the note is visible on the note screen, and on desktop beside the list', () => {
		expect(noteOnScreen('note', true)).toBe(true);
		expect(noteOnScreen('list', false)).toBe(true);
		expect(noteOnScreen('list', true)).toBe(false);
		expect(noteOnScreen('triage', false)).toBe(false);
		expect(noteOnScreen('tags', true)).toBe(false);
	});
});

describe('goneText', () => {
	it('is singular on the last day', () => {
		expect(goneText(1)).toBe('gone in 1 day');
		expect(goneText(30)).toBe('gone in 30 days');
	});
});

describe('shortDay', () => {
	it('weekday, day, month', () => {
		expect(shortDay(new Date(2026, 11, 19, 9).getTime())).toBe('Sat 19 Dec');
		expect(shortDay(new Date(2027, 0, 4, 9).getTime())).toBe('Mon 4 Jan');
	});
});

describe('copyImage', () => {
	afterEach(() => vi.unstubAllGlobals());
	const fake = () => ({ toast: null as { text: string } | null }) as never;
	it('writes one png item', async () => {
		const write = vi.fn(async () => {});
		class Item {
			constructor(public data: Record<string, Blob>) {}
		}
		vi.stubGlobal('navigator', { clipboard: { write } });
		vi.stubGlobal('ClipboardItem', Item);
		const app = fake() as { toast: { text: string } | null };
		const blob = new Blob(['x'], { type: 'image/png' });
		await copyImage(app as never, blob);
		const items = (write.mock.calls[0] as unknown as [Item[]])[0];
		expect(items).toHaveLength(1);
		expect(Object.keys(items[0].data)).toEqual(['image/png']);
		expect(items[0].data['image/png']).toBe(blob);
		expect(app.toast).toEqual({ text: 'Copied' });
	});
	it('failure toasts', async () => {
		vi.stubGlobal('navigator', {
			clipboard: {
				write: async () => {
					throw new Error('no');
				}
			}
		});
		vi.stubGlobal('ClipboardItem', class {});
		const app = fake() as { toast: { text: string } | null };
		await copyImage(app as never, new Blob(['x']));
		expect(app.toast).toEqual({ text: 'Could not copy' });
	});
	it('a missing ClipboardItem toasts too', async () => {
		vi.stubGlobal('navigator', { clipboard: {} });
		vi.stubGlobal('ClipboardItem', undefined);
		const app = fake() as { toast: { text: string } | null };
		await copyImage(app as never, new Blob(['x']));
		expect(app.toast).toEqual({ text: 'Could not copy' });
	});
});

describe('shareFile', () => {
	afterEach(() => vi.unstubAllGlobals());
	const blob = new Blob(['x'], { type: 'image/png' });
	it('false when files cannot be shared', async () => {
		vi.stubGlobal('navigator', { share: async () => {}, canShare: () => false });
		expect(await shareFile(blob, 'board.png')).toBe(false);
		vi.stubGlobal('navigator', { share: async () => {} });
		expect(await shareFile(blob, 'board.png')).toBe(false);
	});
	it('true once the share settles, and passes one named file', async () => {
		const share = vi.fn(async () => {});
		vi.stubGlobal('navigator', { share, canShare: () => true });
		expect(await shareFile(blob, 'board.png')).toBe(true);
		const d = (share.mock.calls[0] as unknown as [{ files: File[] }])[0];
		expect(d.files.map((f) => [f.name, f.type])).toEqual([['board.png', 'image/png']]);
	});
	it('a dismissed sheet counts as shared', async () => {
		vi.stubGlobal('navigator', {
			canShare: () => true,
			share: async () => {
				throw new DOMException('x', 'AbortError');
			}
		});
		expect(await shareFile(blob, 'board.png')).toBe(true);
	});
	it('any other rejection reaches the caller', async () => {
		vi.stubGlobal('navigator', {
			canShare: () => true,
			share: async () => {
				throw new DOMException('x', 'NotAllowedError');
			}
		});
		await expect(shareFile(blob, 'board.png')).rejects.toThrow();
	});
});
describe('copyImage from a promise', () => {
	afterEach(() => vi.unstubAllGlobals());
	it('hands the promise to the item, retrying with the blob if that is refused', async () => {
		const blob = new Blob(['x'], { type: 'image/png' });
		const seen: unknown[] = [];
		vi.stubGlobal('navigator', {
			clipboard: {
				write: async (items: { data: Record<string, unknown> }[]) => {
					seen.push(items[0].data['image/png']);
					if (seen.length === 1) throw new TypeError('no promises');
				}
			}
		});
		vi.stubGlobal(
			'ClipboardItem',
			class {
				constructor(public data: Record<string, unknown>) {}
			}
		);
		const app = { toast: null } as { toast: { text: string } | null };
		const p = Promise.resolve(blob);
		await copyImage(app as never, p);
		expect(seen).toEqual([p, blob]);
		expect(app.toast).toEqual({ text: 'Copied' });
	});
});
