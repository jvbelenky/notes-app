import { describe, expect, it } from 'vitest';
import { licenseFor, licenseState } from './license';

const at = (url: string) => {
	const u = new URL(url);
	return { protocol: u.protocol, hostname: u.hostname, href: u.href };
};
/** A key shaped like tldraw's (not signed: tldraw checks the signature, licenseState reads hosts). */
const key = (hosts: string[], flags = 73, expiry = '2027-12-21') =>
	`tldraw-test/${btoa(JSON.stringify(['id', hosts, flags, expiry]))}.c2ln`;
const NOW = Date.UTC(2026, 11, 21);
const hobby = key(['*.swipe-notes.pages.dev']);

describe('licenseState', () => {
	it('licensed with a key', () => {
		expect(licenseState(hobby, at('https://swipe-notes.pages.dev'), NOW)).toBe('licensed');
		expect(licenseState(hobby, at('https://abc.swipe-notes.pages.dev'), NOW)).toBe('licensed');
		expect(licenseState(key(['example.org']), at('https://www.example.org'), NOW)).toBe('licensed');
		expect(
			licenseState(
				key(['swipe-notes.pages.dev', 'tauri.localhost']),
				at('http://tauri.localhost'),
				NOW
			)
		).toBe('licensed');
	});
	it('dev on http, localhost and loopback', () => {
		for (const u of [
			'https://localhost',
			'https://127.0.0.1',
			'https://[::1]',
			'http://swipe-notes.pages.dev',
			'http://localhost:4174'
		])
			expect(licenseState(undefined, at(u), NOW), u).toBe('dev');
	});
	it('missing on an https host without a key', () => {
		expect(licenseState(undefined, at('https://swipe-notes.pages.dev'), NOW)).toBe('missing');
		expect(licenseState('', at('https://swipe-notes.pages.dev'), NOW)).toBe('missing');
	});
	// tldraw 5.7.0 treats a *.localhost host as production in a production build
	it('tauri.localhost needs a key that lists it', () => {
		expect(licenseState(undefined, at('http://tauri.localhost'), NOW)).toBe('missing');
		expect(licenseState(hobby, at('http://tauri.localhost'), NOW)).toBe('missing');
	});
	it('missing with a key for another host, an unreadable key or an expired one', () => {
		expect(licenseState(key(['other.dev']), at('https://swipe-notes.pages.dev'), NOW)).toBe(
			'missing'
		);
		expect(licenseState('garbage', at('https://swipe-notes.pages.dev'), NOW)).toBe('missing');
		const late = Date.UTC(2027, 11, 28);
		expect(licenseState(hobby, at('https://swipe-notes.pages.dev'), late)).toBe('missing');
		expect(licenseState(hobby, at('https://swipe-notes.pages.dev'), late - 2 * 86_400_000)).toBe(
			'licensed'
		);
	});
	// tldraw 5.7.0: a native key's hosts are regexes tested against the whole href
	it('a native key matches the page address as a pattern', () => {
		const native = key(['^http://tauri\\.localhost'], 73 | (1 << 5));
		expect(licenseState(native, at('http://tauri.localhost/'), NOW)).toBe('licensed');
		expect(licenseState(native, at('https://swipe-notes.pages.dev/'), NOW)).toBe('missing');
	});
});

describe('licenseFor', () => {
	const desktop = key(['tauri.localhost']);
	const both = `${hobby}\n${desktop}`;
	it('picks the key that covers this page from several', () => {
		expect(licenseFor(both, at('http://tauri.localhost/'), NOW)).toEqual({
			state: 'licensed',
			key: desktop
		});
		expect(licenseFor(`${hobby}, ${desktop}`, at('https://swipe-notes.pages.dev/'), NOW)).toEqual({
			state: 'licensed',
			key: hobby
		});
	});
	it('passes no key when none covers the page', () => {
		expect(licenseFor(hobby, at('http://tauri.localhost/'), NOW)).toEqual({
			state: 'missing',
			key: ''
		});
		expect(licenseFor(both, at('http://localhost:4176/'), NOW)).toEqual({ state: 'dev', key: '' });
		expect(licenseFor(undefined, at('https://swipe-notes.pages.dev/'), NOW)).toEqual({
			state: 'missing',
			key: ''
		});
	});
});
