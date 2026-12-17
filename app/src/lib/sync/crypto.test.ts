import { beforeAll, describe, expect, it } from 'vitest';
import { deriveKeys, open, openBytes, seal, sealBytes } from './crypto';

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

	it('derives the known token: PBKDF2-SHA-256 600000 notes-app/v1, then HKDF-SHA-256 auth', () => {
		// computed independently (Python hashlib / Node crypto): a changed parameter would lock
		// every device out of the server it already claimed
		expect(a1.token).toBe('04e4cf8959eec49b451e13434c912d2cc06a52ae702c53e0f8495568dc604012');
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

	describe('image bytes', () => {
		const bytes = Uint8Array.from({ length: 300 }, (_, i) => (i * 7) % 256);

		it('sealBytes/openBytes round trip', async () => {
			const sealed = await sealBytes(a1.key, 'image', 'i1', bytes.buffer);
			expect(sealed.length).toBe(12 + bytes.length + 16);
			const back = await openBytes(a2.key, 'image', 'i1', sealed.slice().buffer);
			expect(new Uint8Array(back)).toEqual(bytes);
		});

		it('wrong id fails to open', async () => {
			const sealed = await sealBytes(a1.key, 'image', 'i1', bytes.buffer);
			await expect(openBytes(a1.key, 'image', 'i2', sealed.slice().buffer)).rejects.toThrow();
			await expect(openBytes(a1.key, 'note', 'i1', sealed.slice().buffer)).rejects.toThrow();
			await expect(openBytes(b.key, 'image', 'i1', sealed.slice().buffer)).rejects.toThrow();
		});

		it('fresh nonce', async () => {
			const x = await sealBytes(a1.key, 'image', 'i1', bytes.buffer);
			const y = await sealBytes(a1.key, 'image', 'i1', bytes.buffer);
			expect(x.slice(0, 12)).not.toEqual(y.slice(0, 12));
			expect(x).not.toEqual(y);
		});
	});
});
