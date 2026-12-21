/**
 * Whether tldraw will run a board on this page. Mirrors tldraw 5.7.0's LicenseManager in a
 * production build (node_modules/@tldraw/editor/dist-esm/lib/license/LicenseManager.mjs):
 * - `licensed`: the key lists this host and has not expired; it is passed to tldraw.
 * - `dev`: tldraw needs no key here (http, or https on localhost or loopback); none is passed.
 * - `missing`: tldraw would stop drawing after 5 s (no key, or one for other hosts, or expired).
 *   A `*.localhost` host (the Tauri app's http://tauri.localhost) counts as production.
 * The key's signature is tldraw's to check; this only reads its hosts, flags and expiry.
 */
export type LicenseState = 'licensed' | 'dev' | 'missing';

const DAY = 86_400_000;
const GRACE_DAYS = 5;
const ANNUAL = 1;
const PERPETUAL = 1 << 1;
const EVALUATION = 1 << 4;
// tldraw 5.7.0's minor release date (version.mjs): a perpetual key must outlast it
const RELEASED = Date.parse('2026-12-02T13:51:58.876Z');

type Key = { hosts: string[]; flags: number; expiry: number };

function decode(key: string): Key | null {
	try {
		const clean = key.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\r?\n|\r/g, '');
		const [prefix, data] = clean.split('.')[0].split('/');
		if (!prefix.startsWith('tldraw-') || !data) return null;
		const v: unknown = JSON.parse(atob(data));
		if (!Array.isArray(v) || !Array.isArray(v[1])) return null;
		const d = new Date(String(v[3]));
		if (Number.isNaN(d.getTime())) return null;
		return {
			hosts: v[1].filter((h): h is string => typeof h === 'string'),
			flags: typeof v[2] === 'number' ? v[2] : 0,
			expiry: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
		};
	} catch {
		return null;
	}
}

const isLoopback = (host: string) => {
	const h = host.replace(/^\[|\]$/g, '');
	return h === 'localhost' || h === '::1' || /^127(?:\.\d{1,3}){3}$/.test(h);
};

function isDev(protocol: string, host: string): boolean {
	if (host.endsWith('.localhost')) return false;
	return protocol === 'http:' || (protocol === 'https:' && isLoopback(host));
}

function covers(hosts: string[], host: string): boolean {
	return hosts.some((raw) => {
		const h = raw.toLowerCase().trim();
		if (h === host || `www.${h}` === host || h === `www.${host}` || raw === '*') return true;
		if (!raw.includes('*')) return false;
		const glob = new RegExp(h.replace(/\./g, '\\.').replace(/\*/g, '.*?') + '$');
		return glob.test(host) || glob.test(`www.${host}`);
	});
}

function expired(k: Key, now: number): boolean {
	const grace = k.expiry + (GRACE_DAYS + 1) * DAY;
	if (k.flags & EVALUATION) return now >= k.expiry + DAY;
	if (k.flags & ANNUAL && now >= grace) return true;
	return !!(k.flags & PERPETUAL) && RELEASED >= grace;
}

export function licenseState(
	key: string | undefined,
	loc: { protocol: string; hostname: string },
	now = Date.now()
): LicenseState {
	const host = loc.hostname.toLowerCase();
	const k = key ? decode(key) : null;
	if (k && covers(k.hosts, host) && !expired(k, now)) return 'licensed';
	return isDev(loc.protocol, host) ? 'dev' : 'missing';
}
