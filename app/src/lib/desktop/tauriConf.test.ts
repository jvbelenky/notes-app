import { describe, expect, it } from 'vitest';
import conf from '../../../src-tauri/tauri.conf.json';

describe('tauri window', () => {
	// with Tauri's own drag and drop on, WebView2 swallows the page's: notes can't be dragged
	// onto a tag, nor files dropped into a note
	it('leaves drag and drop to the page', () => {
		const main = conf.app.windows.find((w) => w.label === 'main');
		expect(main?.dragDropEnabled).toBe(false);
	});
});
