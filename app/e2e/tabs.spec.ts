import { expect, test, type Page } from '@playwright/test';

const editor = (page: Page) => page.getByRole('textbox', { name: 'Note', exact: true });
const rows = (page: Page) => page.locator('[data-rail] [data-id]');

async function open(page: Page) {
	await page.goto('/');
	await page.locator('[data-main]').waitFor({ state: 'attached' });
	await page.waitForFunction(() => '__seed' in window);
}

test.describe('two tabs (desktop)', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('an edit in one tab shows in the other', async ({ context }) => {
		const a = await context.newPage();
		await open(a);
		const b = await context.newPage();
		await open(b);
		await a.keyboard.press('Control+n');
		await editor(a).fill('written in A');
		await expect(rows(b).first()).toContainText('written in A', { timeout: 2000 });
	});

	test('two tabs never overwrite each other', async ({ context }) => {
		const a = await context.newPage();
		await open(a);
		await a.keyboard.press('Control+n');
		await editor(a).fill('first');
		await expect(rows(a)).toHaveCount(1);
		const b = await context.newPage();
		await open(b);
		await expect(rows(b)).toHaveCount(1);
		await rows(b).first().click();
		await expect(editor(b)).toHaveValue('first');
		// A archives the note while B still has it open
		await a.getByRole('button', { name: 'Note menu' }).click();
		await a.getByRole('menuitem', { name: 'Move to Archive' }).click();
		await expect(rows(b)).toHaveCount(0, { timeout: 2000 });
		await editor(b).fill('first and more from B');
		await b.waitForTimeout(600);
		for (const p of [a, b]) {
			await p.reload();
			await p.locator('[data-main]').waitFor({ state: 'attached' });
			// the reload may come back to the Archive already, which has no tab bar
			const tab = p.locator('[data-tabbar]').getByRole('button', { name: 'Archive' });
			await expect(tab.or(rows(p).first())).toBeVisible();
			if (await tab.isVisible()) await tab.click();
			await expect(rows(p).first()).toContainText('first and more from B');
		}
	});

	test("a tag made in one tab appears in the other's tag menu", async ({ context }) => {
		const a = await context.newPage();
		await open(a);
		const b = await context.newPage();
		await open(b);
		await a.evaluate(() =>
			(window as any).__seed(
				[],
				[
					{
						id: 'fresh',
						name: 'fresh-tag',
						color: 'blue',
						parent: null,
						group: false,
						order: 0,
						x: null,
						y: null
					}
				]
			)
		);
		await b.keyboard.press('Control+n');
		await b.getByRole('button', { name: 'Note tags' }).click();
		await expect(
			b.getByRole('menu', { name: 'Tags' }).getByRole('menuitemcheckbox', { name: 'fresh-tag' })
		).toBeVisible({ timeout: 2000 });
	});
});
