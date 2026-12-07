import { expect, test } from '@playwright/test';

test.describe('desktop', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('split handle drags, persists, and double-click resets', async ({ page }) => {
		await page.goto('/');
		const rail = page.locator('[data-rail]');
		await expect(rail).toBeVisible();
		const handle = page.locator('[data-split]');
		const box = (await handle.boundingBox())!;
		await page.mouse.move(box.x + box.width / 2, 300);
		await page.mouse.down();
		await page.mouse.move(400, 300, { steps: 5 });
		await page.mouse.up();
		await expect.poll(async () => (await rail.boundingBox())!.width).toBeGreaterThan(395);
		await expect.poll(async () => (await rail.boundingBox())!.width).toBeLessThan(405);
		await page.reload();
		await expect.poll(async () => (await rail.boundingBox())!.width).toBeGreaterThan(395);
		await page.locator('[data-split]').dblclick();
		await expect.poll(async () => Math.round((await rail.boundingBox())!.width)).toBe(280);
	});

	test('Ctrl+\\ hides and shows the rail', async ({ page }) => {
		await page.goto('/');
		await expect(page.locator('[data-rail]')).toBeVisible();
		await page.keyboard.press('Control+\\');
		await expect(page.locator('[data-rail]')).toBeHidden();
		await page.keyboard.press('Control+\\');
		await expect(page.locator('[data-rail]')).toBeVisible();
	});
});

test.describe('desktop navigation', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('Archive relabels to Notes and goes back', async ({ page }) => {
		await page.goto('/');
		const bar = page.locator('[data-tabbar]');
		await bar.getByRole('button', { name: 'Archive' }).click();
		await expect(bar.getByRole('button', { name: 'Archive' })).toHaveCount(0);
		await bar.getByRole('button', { name: 'Notes' }).click();
		await expect(bar.getByRole('button', { name: 'Archive' })).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Notes' })).toBeVisible();
	});

	test('Esc leaves Tags', async ({ page }) => {
		await page.goto('/');
		await page.locator('[data-tabbar]').getByRole('button', { name: 'Tags' }).click();
		await expect(page.getByRole('button', { name: 'Back to notes' })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('textbox', { name: 'Note' })).toBeVisible();
	});
});

test.describe('phone', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone'));

	test('tab bar has four tall buttons and never moves', async ({ page }) => {
		await page.goto('/');
		const bar = page.locator('[data-tabbar]');
		await expect(bar).toBeVisible();
		const names = ['Notes', 'Triage', 'Archive', 'Tags'];
		for (const name of names) {
			const b = (await bar.getByRole('button', { name }).boundingBox())!;
			expect(b.height).toBeGreaterThanOrEqual(48);
		}
		const y = (await bar.boundingBox())!.y;
		for (const name of names) {
			await bar.getByRole('button', { name }).tap();
			expect((await bar.boundingBox())!.y).toBe(y);
		}
	});

	test('only the current tab is highlighted, also after the Archive', async ({ page }) => {
		await page.goto('/');
		const bar = page.locator('[data-tabbar]');
		const pressed = () =>
			bar
				.locator('button[aria-pressed="true"]')
				.evaluateAll((els) => els.map((e) => (e as HTMLElement).innerText.trim()));
		await bar.getByRole('button', { name: 'Archive' }).tap();
		expect(await pressed()).toEqual(['Archive']);
		await bar.getByRole('button', { name: 'Tags' }).tap();
		await expect(page.locator('[data-main] .bar b')).toHaveText('Tags');
		expect(await pressed()).toEqual(['Tags']);
		await bar.getByRole('button', { name: 'Triage' }).tap();
		expect(await pressed()).toEqual(['Triage']);
	});

	test('settings opens from the gear at the top right', async ({ page }) => {
		await page.goto('/');
		await page.locator('[data-tabbar]').getByRole('button', { name: 'Triage' }).tap();
		await page.getByRole('button', { name: 'Settings' }).tap();
		await expect(page.getByRole('slider')).toBeVisible();
		const g = (await page.getByRole('button', { name: 'Settings' }).boundingBox())!;
		expect(g.x).toBeGreaterThan(390 / 2);
		expect(g.y).toBeLessThan(120);
	});
});

test.describe('settings', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('theme, text size and date format', async ({ page }) => {
		await page.goto('/');
		await page.getByRole('button', { name: 'Settings' }).click();
		await page.getByRole('button', { name: 'Dark' }).click();
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
		await page.getByRole('button', { name: 'System' }).click();
		await expect(page.locator('html')).not.toHaveAttribute('data-theme');
		const size = page.getByRole('slider', { name: 'Note text size' });
		await expect(size).toHaveAttribute('min', '11');
		await expect(size).toHaveAttribute('max', '24');
		const fmt = page.getByLabel('Date format');
		await expect(fmt).toHaveValue('MMM D, h:mm A');
		const prev = page.locator('[data-date-preview]');
		const before = await prev.textContent();
		await fmt.fill('YYYY');
		await expect(prev).toHaveText(String(new Date().getFullYear()));
		expect(before).not.toBe(String(new Date().getFullYear()));
	});
});
