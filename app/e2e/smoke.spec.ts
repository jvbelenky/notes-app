import { expect, test } from '@playwright/test';

test('desktop shows the note textbox', async ({ page }, info) => {
	test.skip(info.project.name !== 'desktop');
	await page.goto('/');
	await expect(page.getByRole('textbox', { name: 'Note' })).toBeVisible();
});

test('phone shows the Notes heading', async ({ page }, info) => {
	test.skip(info.project.name !== 'phone');
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'Notes' })).toBeVisible();
});

test('storage that will not open says just Not saved', async ({ page }) => {
	await page.addInitScript(() => {
		indexedDB.open = () => {
			throw new Error('blocked');
		};
	});
	await page.goto('/');
	await expect(page.getByRole('status')).toHaveText('Not saved');
});

test('a rail width out of range is clamped and kept', async ({ page }, info) => {
	test.skip(info.project.name !== 'desktop');
	await page.goto('/');
	await page.waitForFunction(() => '__seed' in window);
	await page.evaluate(
		() =>
			new Promise<void>((done) => {
				const req = indexedDB.open('notes');
				req.onsuccess = () => {
					const tx = req.result.transaction('ui', 'readwrite');
					tx.objectStore('ui').put(900, 'railWidth');
					tx.oncomplete = () => {
						req.result.close();
						done();
					};
				};
			})
	);
	await page.reload();
	const rail = page.locator('[data-rail]');
	await expect.poll(async () => Math.round((await rail.boundingBox())!.width)).toBe(560);
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					new Promise((done) => {
						const req = indexedDB.open('notes');
						req.onsuccess = () => {
							const g = req.result.transaction('ui').objectStore('ui').get('railWidth');
							g.onsuccess = () => {
								req.result.close();
								done(g.result);
							};
						};
					})
			)
		)
		.toBe(560);
});
