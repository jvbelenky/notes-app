import { expect, test, type Locator, type Page } from '@playwright/test';

const DAY = 86_400_000;
const T = Date.now();

const note = (id: string) => ({
	id,
	type: 'plain',
	content: id,
	title: '',
	createdAt: T - DAY,
	editedAt: T - 1000,
	tags: [],
	order: 1,
	archived: false,
	trashedAt: null,
	triage: 'new',
	triageDue: T + DAY,
	snoozeStep: 0,
	deleted: false,
	fieldTimes: {}
});

const rail = (page: Page) => page.locator('[data-rail]');
const row = (page: Page, id: string) => rail(page).locator(`[data-id="${id}"]`);
const act = (page: Page, key: string) => page.locator(`[data-act="${key}"]`);

async function mid(l: Locator) {
	const b = (await l.boundingBox())!;
	return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

test.describe('for Claude, desktop', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('For Claude marks the row and drag offers Not for Claude', async ({ page }) => {
		await page.goto('/');
		await page.locator('[data-rail]').waitFor();
		await page.waitForFunction(() => '__seed' in window);
		await page.evaluate((n) => (window as any).__seed(n, []), [note('a'), note('b')]);

		await row(page, 'a').click();
		await page.getByRole('button', { name: 'Note menu' }).click();
		await page.getByRole('menuitem', { name: 'For Claude' }).click();
		await expect(row(page, 'a').getByRole('img', { name: 'For Claude' })).toBeVisible();
		await expect(row(page, 'b').getByRole('img', { name: 'For Claude' })).toHaveCount(0);

		// marking opens nothing by itself; the menu now offers Not for Claude (no Ask Claude here)
		await page.getByRole('button', { name: 'Note menu' }).click();
		await expect(page.getByRole('menuitem', { name: 'Not for Claude' })).toBeVisible();
		await expect(page.getByRole('menuitem', { name: 'Ask Claude' })).toHaveCount(0);
		await page.keyboard.press('Escape');

		const a = await mid(row(page, 'a'));
		await page.mouse.move(a.x, a.y);
		await page.mouse.down();
		await page.mouse.move(a.x + 4, a.y + 10, { steps: 3 });
		await expect(page.locator('[data-tagspace]')).toBeVisible();
		await expect(act(page, 'claude')).toHaveCount(0);
		const to = await mid(act(page, 'unclaude'));
		await page.mouse.move(to.x, to.y, { steps: 12 });
		await page.waitForTimeout(50);
		await page.mouse.move(to.x + 1, to.y);
		await page.mouse.up();
		await expect(row(page, 'a').getByRole('img', { name: 'For Claude' })).toHaveCount(0);
	});
});
