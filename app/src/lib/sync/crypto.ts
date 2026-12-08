const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;

const SALT = enc.encode('notes-app/v1');
const ITERATIONS = 600_000;
const NONCE_BYTES = 12;

const toHex = (bytes: Uint8Array) =>
	Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

function toBase64(bytes: Uint8Array): string {
	let s = '';
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s);
}

function fromBase64(text: string): Uint8Array {
	return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

const aad = (kind: string, id: string) => enc.encode(`${kind}:${id}`);

/** Derive the server auth token and the non-extractable encryption key from a passphrase. */
export async function deriveKeys(passphrase: string): Promise<{ token: string; key: CryptoKey }> {
	const material = await subtle().importKey('raw', enc.encode(passphrase), 'PBKDF2', false, [
		'deriveBits'
	]);
	const root = await subtle().deriveBits(
		{ name: 'PBKDF2', hash: 'SHA-256', salt: SALT, iterations: ITERATIONS },
		material,
		256
	);
	const base = await subtle().importKey('raw', root, 'HKDF', false, ['deriveBits', 'deriveKey']);
	const hkdf = (info: string) => ({
		name: 'HKDF',
		hash: 'SHA-256',
		salt: new Uint8Array(0),
		info: enc.encode(info)
	});
	const tokenBits = await subtle().deriveBits(hkdf('auth'), base, 256);
	const key = await subtle().deriveKey(hkdf('enc'), base, { name: 'AES-GCM', length: 256 }, false, [
		'encrypt',
		'decrypt'
	]);
	return { token: toHex(new Uint8Array(tokenBits)), key };
}

/** Encrypt a JSON value, bound to its kind and id; returns base64 of nonce || ciphertext. */
export async function seal(
	key: CryptoKey,
	kind: string,
	id: string,
	value: unknown
): Promise<string> {
	const nonce = globalThis.crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
	const ciphertext = new Uint8Array(
		await subtle().encrypt(
			{ name: 'AES-GCM', iv: nonce, additionalData: aad(kind, id) },
			key,
			enc.encode(JSON.stringify(value))
		)
	);
	const out = new Uint8Array(nonce.length + ciphertext.length);
	out.set(nonce);
	out.set(ciphertext, nonce.length);
	return toBase64(out);
}

/** Decrypt a blob from `seal`; throws if the key, kind or id do not match. */
export async function open<T>(key: CryptoKey, kind: string, id: string, blob: string): Promise<T> {
	const bytes = fromBase64(blob);
	const plain = await subtle().decrypt(
		{ name: 'AES-GCM', iv: bytes.slice(0, NONCE_BYTES), additionalData: aad(kind, id) },
		key,
		bytes.slice(NONCE_BYTES)
	);
	return JSON.parse(dec.decode(plain)) as T;
}
