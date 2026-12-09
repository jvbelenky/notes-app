import { expect, test } from '@playwright/test';

test('shared text becomes one open note, once', async ({ page }) => {
	await page.goto('/?text=from%20phone');
	await expect(page.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue('from phone');
	await expect.poll(() => page.url()).not.toContain('text=');
	await page.waitForTimeout(500);
	await page.reload();
	const back = page.getByRole('button', { name: 'Back to notes' });
	if ((page.viewportSize()?.width ?? 1000) <= 700) await back.click();
	await expect(page.locator('[data-id]').filter({ hasText: 'from phone' })).toHaveCount(1);
});
