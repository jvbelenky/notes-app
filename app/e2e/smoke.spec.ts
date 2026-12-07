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
