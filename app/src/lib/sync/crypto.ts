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

/** nonce || AES-GCM ciphertext of `plain`, bound to its kind and id. */
async function encrypt(
	key: CryptoKey,
	kind: string,
	id: string,
	plain: BufferSource
): Promise<Uint8Array> {
	const nonce = globalThis.crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
	const ciphertext = new Uint8Array(
		await subtle().encrypt(
			{ name: 'AES-GCM', iv: nonce, additionalData: aad(kind, id) },
			key,
			plain
		)
	);
	const out = new Uint8Array(nonce.length + ciphertext.length);
	out.set(nonce);
	out.set(ciphertext, nonce.length);
	return out;
}

/** The plaintext of `encrypt`'s output; throws if the key, kind or id do not match. */
function decrypt(
	key: CryptoKey,
	kind: string,
	id: string,
	sealed: Uint8Array
): Promise<ArrayBuffer> {
	return subtle().decrypt(
		{ name: 'AES-GCM', iv: sealed.slice(0, NONCE_BYTES), additionalData: aad(kind, id) },
		key,
		sealed.slice(NONCE_BYTES)
	);
}

/** Encrypt a JSON value, bound to its kind and id; returns base64 of nonce || ciphertext. */
export async function seal(
	key: CryptoKey,
	kind: string,
	id: string,
	value: unknown
): Promise<string> {
	return toBase64(await encrypt(key, kind, id, enc.encode(JSON.stringify(value))));
}

/** Decrypt a blob from `seal`; throws if the key, kind or id do not match. */
export async function open<T>(key: CryptoKey, kind: string, id: string, blob: string): Promise<T> {
	return JSON.parse(dec.decode(await decrypt(key, kind, id, fromBase64(blob)))) as T;
}

/** Encrypt raw bytes (an image), bound to their kind and id: nonce || ciphertext. */
export function sealBytes(
	key: CryptoKey,
	kind: string,
	id: string,
	bytes: ArrayBuffer
): Promise<Uint8Array> {
	return encrypt(key, kind, id, bytes);
}

/** Decrypt bytes from `sealBytes`; throws if the key, kind or id do not match. */
export function openBytes(
	key: CryptoKey,
	kind: string,
	id: string,
	sealed: ArrayBuffer
): Promise<ArrayBuffer> {
	return decrypt(key, kind, id, new Uint8Array(sealed));
}
