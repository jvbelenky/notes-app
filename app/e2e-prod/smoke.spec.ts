import { expect, test } from '@playwright/test';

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
	if (info.project.name === 'phone') await page.getByRole('button', { name: 'New note' }).click();
	const again = page.getByRole('textbox', { name: 'Note', exact: true });
	await again.fill('typed offline');
	await expect(again).toHaveValue('typed offline');
});
