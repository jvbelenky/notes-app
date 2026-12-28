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

test.describe('desktop rail header', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('no title row; < beside the search hides the list, › shows it', async ({ page }) => {
		await page.goto('/');
		const rail = page.locator('[data-rail]');
		await expect(rail.getByRole('heading')).toBeHidden();
		const q = (await rail.getByRole('searchbox', { name: 'Search notes' }).boundingBox())!;
		const hide = rail.getByRole('button', { name: 'Hide list' });
		const h = (await hide.boundingBox())!;
		expect(h.x).toBeGreaterThan(q.x + q.width - 1);
		expect(Math.abs(h.y + h.height / 2 - (q.y + q.height / 2))).toBeLessThan(3);
		expect(q.y - (await rail.boundingBox())!.y).toBeLessThan(16);
		await hide.click();
		await expect(rail).toBeHidden();
		const show = page.getByRole('button', { name: 'Show list' });
		await expect(show.locator('path')).toHaveAttribute('d', 'm9 18 6-6-6-6');
		await show.click();
		await expect(rail).toBeVisible();
	});

	test('the Trash list keeps < at the top right', async ({ page }) => {
		await page.goto('/');
		const rail = page.locator('[data-rail]');
		await page.locator('[data-tabbar]').getByRole('button', { name: 'Archive' }).click();
		await rail.getByRole('button', { name: 'Trash', exact: true }).click();
		await expect(rail.getByRole('searchbox')).toHaveCount(0);
		const hide = rail.getByRole('button', { name: 'Hide list' });
		const h = (await hide.boundingBox())!;
		const r = (await rail.boundingBox())!;
		expect(r.x + r.width - (h.x + h.width)).toBeLessThan(16);
		expect(h.y - r.y).toBeLessThan(20);
		await hide.click();
		await expect(rail).toBeHidden();
	});
});

test.describe('desktop full-window screens', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	for (const name of ['Triage', 'Tags']) {
		test(`${name} covers the window with a bordered ‹ Notes Esc button`, async ({ page }) => {
			await page.goto('/');
			await page.locator('[data-tabbar]').getByRole('button', { name }).click();
			const leave = page.getByRole('button', { name: 'Back to notes' });
			await expect(leave).toBeVisible();
			await expect(leave).toHaveText(/‹\s*Notes\s*Esc/);
			await expect(leave).toHaveCSS('border-top-style', 'solid');
			await expect(page.locator('[data-rail]')).toBeHidden();
			await expect(page.locator('[data-tabbar]')).toBeHidden();
			const b = (await leave.boundingBox())!;
			expect(b.x).toBeLessThan(30);
			expect(b.y).toBeLessThan(30);
			await expect(page.locator('[data-main] .bar b')).toHaveText(name);
			await page.keyboard.press('Escape');
			await expect(page.locator('[data-rail]')).toBeVisible();
			await expect(page.locator('[data-tabbar]')).toBeVisible();
		});
	}

	test('Triage has its icon before the title', async ({ page }) => {
		await page.goto('/');
		await page.locator('[data-tabbar]').getByRole('button', { name: 'Triage' }).click();
		await expect(page.locator('[data-main] .bar .tri-title svg')).toBeVisible();
	});
});

test.describe('desktop navigation', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('Notes and Archive are separate tabs, as on the phone', async ({ page }) => {
		await page.goto('/');
		const bar = page.locator('[data-tabbar]');
		const notes = bar.getByRole('button', { name: 'Notes' });
		const archive = bar.getByRole('button', { name: 'Archive' });
		await expect(notes).toBeVisible();
		await expect(notes).toHaveAttribute('aria-pressed', 'true');
		await archive.click();
		await expect(archive).toBeVisible();
		await expect(archive).toHaveAttribute('aria-pressed', 'true');
		await expect(notes).toHaveAttribute('aria-pressed', 'false');
		// a second click stays in the Archive
		await archive.click();
		await expect(archive).toHaveAttribute('aria-pressed', 'true');
		await notes.click();
		await expect(notes).toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByRole('searchbox', { name: 'Search notes' })).toBeVisible();
		// all five fit on one row
		const boxes = await bar.locator('button').evaluateAll((els) =>
			els.map((e) => {
				const r = e.getBoundingClientRect();
				return [r.top + r.height / 2, r.right, e.scrollWidth - e.clientWidth];
			})
		);
		const barRight = (await bar.boundingBox())!;
		for (const [mid, right, overflow] of boxes) {
			expect(Math.abs(mid - boxes[0][0])).toBeLessThan(2);
			expect(right).toBeLessThanOrEqual(barRight.x + barRight.width + 0.5);
			expect(overflow).toBeLessThanOrEqual(0);
		}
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

	test('the note screen keeps the tab it was opened from', async ({ page }) => {
		await page.goto('/');
		await page.locator('[data-rail]').waitFor();
		await page.waitForFunction(() => '__seed' in window);
		const T = Date.now();
		const n = (id: string, archived: boolean) => ({
			id,
			type: 'plain',
			content: id,
			title: '',
			createdAt: T,
			editedAt: T,
			tags: [],
			order: T,
			archived,
			trashedAt: null,
			triage: 'on',
			triageDue: T + 1e9,
			snoozeStep: 0,
			deleted: false,
			fieldTimes: {}
		});
		await page.evaluate((ns) => (window as any).__seed(ns, []), [n('live', false), n('old', true)]);
		const bar = page.locator('[data-tabbar]');
		const pressed = () =>
			bar
				.locator('button[aria-pressed="true"]')
				.evaluateAll((els) => els.map((e) => (e as HTMLElement).innerText.trim()));
		const back = page.getByRole('button', { name: 'Back to notes' });
		await page.locator('[data-rail] [data-id="live"]').tap();
		await expect(back).toBeVisible();
		expect(await pressed()).toEqual(['Notes']);
		await back.tap();
		await bar.getByRole('button', { name: 'Archive' }).tap();
		await page.locator('[data-rail] [data-id="old"]').tap();
		await expect(back).toBeVisible();
		expect(await pressed()).toEqual(['Archive']);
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

	test('opens from the gear outward over the note pane', async ({ page }) => {
		await page.goto('/');
		const gear = page.locator('[data-tabbar]').getByRole('button', { name: 'Settings' });
		await gear.click();
		const pop = page.getByRole('dialog', { name: 'Settings' });
		await expect(pop).toBeVisible();
		const g = (await gear.boundingBox())!;
		const p = (await pop.boundingBox())!;
		const rail = (await page.locator('[data-rail]').boundingBox())!;
		expect(Math.abs(p.x - g.x)).toBeLessThan(2);
		expect(p.x + p.width).toBeGreaterThan(rail.x + rail.width + 100);
		expect(Math.abs(p.width - 296)).toBeLessThan(4);
		expect(g.y - (p.y + p.height)).toBeGreaterThan(0);
		expect(g.y - (p.y + p.height)).toBeLessThan(12);
	});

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
