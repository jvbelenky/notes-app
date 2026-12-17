import { describe, expect, it } from 'vitest';
import { looksLikeCode } from './code';

describe('looksLikeCode', () => {
	it('sees commands and code', () => {
		expect(looksLikeCode('ssh -L 8000:localhost:8000 host')).toBe(true);
		expect(looksLikeCode('const x = 1;\nif (x) {\n  run();\n}')).toBe(true);
		expect(looksLikeCode('$ npm run build\n$ npm run deploy')).toBe(true);
		expect(looksLikeCode('curl https://a.b/install.sh')).toBe(true);
	});
	it('leaves prose alone', () => {
		expect(looksLikeCode('Buy milk\nCall Sam about the lamp')).toBe(false);
		expect(looksLikeCode('Meeting: the API returns {ok: true} now')).toBe(false);
		expect(looksLikeCode('')).toBe(false);
		expect(looksLikeCode('# Groceries\neggs')).toBe(false);
		expect(looksLikeCode('check this https://youtube.com/watch?v=x')).toBe(false);
		expect(looksLikeCode('https://a.b/one\nhttps://c.d/two')).toBe(false);
	});
});
