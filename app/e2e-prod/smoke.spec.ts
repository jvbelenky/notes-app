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
