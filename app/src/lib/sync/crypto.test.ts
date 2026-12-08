import { beforeAll, describe, expect, it } from 'vitest';
import { deriveKeys, open, seal } from './crypto';

type Keys = Awaited<ReturnType<typeof deriveKeys>>;

describe('sync crypto', () => {
	let a1: Keys;
	let a2: Keys;
	let b: Keys;

	beforeAll(async () => {
		[a1, a2, b] = await Promise.all([
			deriveKeys('correct horse'),
			deriveKeys('correct horse'),
			deriveKeys('battery staple')
		]);
	}, 30000);

	it('same passphrase, same keys', async () => {
		expect(a1.token).toBe(a2.token);
		const blob = await seal(a1.key, 'note', 'a', { text: 'hi' });
		expect(await open(a2.key, 'note', 'a', blob)).toEqual({ text: 'hi' });
	});

	it('different passphrase, different token and key', async () => {
		expect(a1.token).not.toBe(b.token);
		const blob = await seal(a1.key, 'note', 'a', 1);
		await expect(open(b.key, 'note', 'a', blob)).rejects.toThrow();
	});

	it('token is not the key', () => {
		expect(a1.token).toMatch(/^[0-9a-f]{64}$/);
		expect(a1.key.extractable).toBe(false);
		expect(a1.key.algorithm.name).toBe('AES-GCM');
	});

	it('fresh nonce', async () => {
		const x = await seal(a1.key, 'note', 'a', 'same');
		const y = await seal(a1.key, 'note', 'a', 'same');
		expect(x).not.toBe(y);
	});

	it('bound to its item', async () => {
		const blob = await seal(a1.key, 'note', 'a', 'v');
		await expect(open(a1.key, 'note', 'b', blob)).rejects.toThrow();
		await expect(open(a1.key, 'tag', 'a', blob)).rejects.toThrow();
	});
});
