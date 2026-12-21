import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

/** The file the build emitted for module `src` (chunk files are only hashes). */
function chunkFile(src: string): string {
	const manifest: Record<string, { file: string }> = JSON.parse(
		readFileSync(
			new URL('../.svelte-kit/output/client/.vite/manifest.json', import.meta.url),
			'utf8'
		)
	);
	expect(manifest[src]).toBeDefined();
	return manifest[src].file;
}

test('the built app loads, keeps a typed note across reload, and has no dev hooks', async ({
	page
}, info) => {
	const errors: Error[] = [];
	page.on('pageerror', (e) => errors.push(e));
	// with no PUBLIC_SYNC_URL at build time, sync is off: nothing leaves the app's origin
	const elsewhere: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).origin !== 'http://localhost:4174') elsewhere.push(r.url());
	});
	await page.goto('/');
	await page.locator('[data-settings-btn]:visible').click();
	const settings = page.getByRole('dialog', { name: 'Settings' });
	await expect(settings).toBeVisible();
	await expect(settings.getByText('Sync', { exact: true })).toHaveCount(0);
	await expect(page.locator('[data-sync-dot]')).toHaveCount(0);
	await page.keyboard.press('Escape');
	const phone = info.project.name === 'phone';
	if (phone) {
		await expect(page.getByRole('heading', { name: 'Notes' })).toBeVisible();
		await page.getByRole('button', { name: 'New note' }).click();
	}
	const editor = page.getByRole('textbox', { name: 'Note', exact: true });
	await expect(editor).toBeVisible();
	await editor.fill('built and kept');
	expect(await page.evaluate(() => typeof (window as any).__seed)).toBe('undefined');
	expect(await page.evaluate(() => typeof (window as any).__openTagSpace)).toBe('undefined');
	expect(await page.evaluate(() => typeof (window as any).__syncNow)).toBe('undefined');
	expect(await page.evaluate(() => typeof (window as any).__board)).toBe('undefined');

	await expect
		.poll(() =>
			page.evaluate(
				() =>
					new Promise<string[]>((resolve) => {
						const open = indexedDB.open('notes');
						open.onsuccess = () => {
							const get = open.result.transaction('notes').objectStore('notes').getAll();
							get.onsuccess = () => resolve(get.result.map((n: { content: string }) => n.content));
						};
					})
			)
		)
		.toContain('built and kept');
	await page.reload();
	await expect(page.locator('[data-rail]')).toContainText('built and kept');
	expect(errors).toEqual([]);
	expect(elsewhere).toEqual([]);
});

test('plain note never loads the editor', async ({ page }, info) => {
	await page.goto('/');
	if (info.project.name === 'phone') {
		await expect(page.getByRole('heading', { name: 'Notes' })).toBeVisible();
		await page.getByRole('button', { name: 'New note' }).click();
	}
	const editor = page.getByRole('textbox', { name: 'Note', exact: true });
	await editor.click();
	await page.keyboard.type('just text');
	await expect(editor).toHaveValue('just text');
	const loaded = await page.evaluate(() =>
		performance.getEntriesByType('resource').map((r) => r.name)
	);
	expect(loaded.some((u) => u.includes('/_app/'))).toBe(true);
	// the rich and board editors are their own chunks; TipTap and tldraw, wherever the bundler
	// puts them, are known by TipTap's log prefix and tldraw's container class
	const chunks = [chunkFile('src/lib/rich/editor.ts'), chunkFile('src/lib/board/editor.ts')];
	const scripts = loaded.filter((u) => new URL(u).pathname.endsWith('.js'));
	const holds = (u: string) => {
		const js = readFileSync(new URL('../build' + new URL(u).pathname, import.meta.url), 'utf8');
		return js.includes('[tiptap') || js.includes('tl-container');
	};
	expect(scripts.filter((u) => chunks.some((c) => u.includes(c)) || holds(u))).toEqual([]);
});

test('a board works in the build with no key', async ({ page }, info) => {
	const errors: Error[] = [];
	page.on('pageerror', (e) => errors.push(e));
	const elsewhere: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).origin !== 'http://localhost:4174') elsewhere.push(r.url());
	});
	await page.goto('/');
	await page.locator('[data-rail]').waitFor({ state: 'attached' });
	const now = Date.now();
	const content = JSON.stringify({
		board: 1,
		seed: [
			{
				kind: 'text',
				doc: {
					type: 'doc',
					content: [{ type: 'paragraph', content: [{ type: 'text', text: 'built board' }] }]
				},
				x: 0,
				y: 0,
				w: 480
			}
		]
	});
	await page.evaluate(
		(n) =>
			new Promise<void>((resolve, reject) => {
				const open = indexedDB.open('notes');
				open.onsuccess = () => {
					const tx = open.result.transaction('notes', 'readwrite');
					tx.objectStore('notes').put(n);
					tx.oncomplete = () => resolve();
					tx.onerror = () => reject(tx.error);
				};
			}),
		{
			id: 'board-1',
			type: 'whiteboard',
			content,
			title: '',
			createdAt: now,
			editedAt: now,
			tags: [],
			order: 0,
			archived: false,
			trashedAt: null,
			triage: 'on',
			triageDue: now + 30 * 86_400_000,
			snoozeStep: 0,
			deleted: false,
			conflict: null,
			fieldTimes: {}
		}
	);
	await page.reload();
	const row = page.locator('[data-rail] [data-id="board-1"]');
	if (info.project.name === 'phone')
		await expect(page.getByRole('heading', { name: 'Notes' })).toBeVisible();
	await row.click();
	const canvas = page.locator('[data-board] .tl-container');
	await expect(canvas).toBeVisible({ timeout: 15_000 });
	await expect(canvas).toContainText('built board');
	// tldraw stops drawing 5 s after it finds it needs a key it hasn't got
	await page.waitForTimeout(6000);
	await expect(canvas).toBeVisible();
	await expect(canvas).toContainText('built board');
	expect(errors).toEqual([]);
	expect(elsewhere).toEqual([]);
});

test('the build is installable: manifest and icons are served', async ({ page, request }) => {
	await page.goto('/');
	const href = await page.locator('link[rel="manifest"]').getAttribute('href');
	const m = await (await request.get(href!)).json();
	expect(m).toMatchObject({
		name: 'Notes',
		short_name: 'Notes',
		display: 'standalone',
		start_url: './',
		scope: './'
	});
	for (const i of m.icons)
		expect((await request.get(new URL(i.src, page.url()).href)).ok()).toBe(true);
	expect(m.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true);
});

test('after one online visit the app opens offline with its notes', async ({
	page: first,
	context
}, info) => {
	let page = first;
	await page.goto('/');
	await page.evaluate(() => navigator.serviceWorker.ready);
	if (!(await page.evaluate(() => navigator.serviceWorker.controller))) await page.reload();
	await expect
		.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
		.toBe(true);
	if (info.project.name === 'phone') {
		await expect(page.getByRole('heading', { name: 'Notes' })).toBeVisible();
		await page.getByRole('button', { name: 'New note' }).click();
	}
	const editor = page.getByRole('textbox', { name: 'Note', exact: true });
	await editor.fill('still here offline');
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					new Promise<string[]>((resolve) => {
						const open = indexedDB.open('notes');
						open.onsuccess = () => {
							const get = open.result.transaction('notes').objectStore('notes').getAll();
							get.onsuccess = () => resolve(get.result.map((n: { content: string }) => n.content));
						};
					})
			)
		)
		.toContain('still here offline');

	await context.setOffline(true);
	await page.close();
	page = await context.newPage();
	await page.goto('/');
	await expect(page.locator('[data-rail]')).toContainText('still here offline');
	if (info.project.name === 'phone') {
		// it reopens on the note it was left on, where ✓ stands in for New note
		await page.getByRole('button', { name: 'Done' }).click();
		await page.getByRole('button', { name: 'New note' }).click();
	}
	const again = page.getByRole('textbox', { name: 'Note', exact: true });
	await again.fill('typed offline');
	await expect(again).toHaveValue('typed offline');
});

/** Serves the build like the host does, but can hand out a changed worker: a new deploy. */
async function deployServer() {
	const root = fileURLToPath(new URL('../build/', import.meta.url));
	const types: Record<string, string> = {
		'.html': 'text/html',
		'.js': 'text/javascript',
		'.css': 'text/css',
		'.json': 'application/json',
		'.webmanifest': 'application/manifest+json',
		'.png': 'image/png',
		'.svg': 'image/svg+xml',
		'.wasm': 'application/wasm'
	};
	let deploy = 0;
	const server = createServer((req, res) => {
		const path = new URL(req.url ?? '/', 'http://x').pathname;
		let file = join(root, path);
		if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory())
			file = join(root, 'index.html');
		let body = readFileSync(file);
		if (path === '/service-worker.js')
			body = Buffer.concat([body, Buffer.from(`\n// ${deploy}\n`)]);
		res.writeHead(200, {
			'content-type': types[extname(file)] ?? 'application/octet-stream',
			'cache-control': 'no-cache'
		});
		res.end(body);
	});
	await new Promise<void>((done) => server.listen(4178, done));
	return {
		url: 'http://localhost:4178',
		next: () => deploy++,
		close: () => new Promise((done) => server.close(done))
	};
}

test('a new version waits while the app is in use and takes over once it is hidden', async ({
	page
}, info) => {
	test.skip(info.project.name === 'phone', 'one server port; the update path is the same on both');
	const host = await deployServer();
	try {
		await page.goto(host.url);
		await page.evaluate(() => navigator.serviceWorker.ready);
		if (!(await page.evaluate(() => navigator.serviceWorker.controller))) await page.reload();
		await expect
			.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
			.toBe(true);
		const setVisibility = (v: 'hidden' | 'visible') =>
			page.evaluate((v) => {
				Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
				document.dispatchEvent(new Event('visibilitychange'));
			}, v);
		// mid-reload the page can't answer: that's not yet the new page either
		const stayed = () =>
			page
				.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)
				.catch(() => 'reloading');

		const editor = page.getByRole('textbox', { name: 'Note', exact: true });
		await editor.fill('typed before the update');
		await page.evaluate(() => ((window as unknown as { stayed: boolean }).stayed = true));

		host.next();
		// coming back to the app looks for a new version, which then waits
		await setVisibility('hidden');
		await setVisibility('visible');
		await expect
			.poll(() =>
				page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)
			)
			.toBe(true);
		await page.waitForTimeout(500);
		expect(await stayed()).toBe(true);
		await expect(editor).toHaveValue('typed before the update');

		// hidden: it saves, switches and reloads onto the new version
		await setVisibility('hidden');
		await expect.poll(stayed).toBeUndefined();
		await expect
			.poll(() =>
				page.evaluate(async () => {
					const reg = await navigator.serviceWorker.getRegistration();
					return !reg?.waiting && !!reg?.active && navigator.serviceWorker.controller !== null;
				})
			)
			.toBe(true);
		await expect(page.locator('[data-rail]')).toContainText('typed before the update');
	} finally {
		await host.close();
	}
});
