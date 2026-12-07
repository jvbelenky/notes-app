import { expect, test, type Page } from '@playwright/test';

const T = Date.now();

type Seed = Record<string, unknown>;

const note = (id: string, over: Seed = {}): Seed => ({
	id,
	type: 'plain',
	content: 'Buy milk',
	title: '',
	createdAt: T - 1000,
	editedAt: T - 1000,
	tags: [],
	order: 1,
	archived: false,
	trashedAt: null,
	triage: 'on',
	triageDue: T + 1000000,
	snoozeStep: 0,
	deleted: false,
	fieldTimes: {},
	...over
});

const tag = (id: string, over: Seed = {}): Seed => ({
	id,
	name: id,
	color: 'blue',
	parent: null,
	group: false,
	order: 0,
	x: null,
	y: null,
	...over
});

async function open(page: Page, mode: 'tap' | 'drag', notes: Seed[] = [note('n')]) {
	await page.goto('/');
	await page.locator('[data-rail]').waitFor();
	await page.waitForFunction(() => '__seed' in window && '__openTagSpace' in window);
	await page.evaluate(
		([n, t]) => (window as any).__seed(n, t),
		[notes, [tag('work'), tag('home', { color: 'green' }), tag('sub', { parent: 'work' })]]
	);
	await page.evaluate((m) => (window as any).__openTagSpace('n', m), mode);
	await page.locator('[data-tagspace]').waitFor();
}

const bub = (page: Page, id: string) => page.locator(`[data-bub="${id}"]`);
/** Reopens in tap mode and reads which bubbles are on. */
async function onBubbles(page: Page) {
	await page.evaluate(() => (window as any).__openTagSpace('n', 'tap'));
	await page.locator('[data-tagspace]').waitFor();
	return page
		.locator('[data-bub].on')
		.evaluateAll((els) => els.map((e) => e.getAttribute('data-bub')));
}

async function center(page: Page, id: string) {
	const b = (await bub(page, id).boundingBox())!;
	return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

test.describe('tag bubbles', () => {
	test('tap mode toggles tags on and off and stays open, with a check when on', async ({
		page
	}) => {
		await open(page, 'tap');
		await bub(page, 'home').click({ force: true });
		await expect(bub(page, 'home')).toHaveClass(/on/);
		await expect(bub(page, 'home').locator('svg')).toHaveCount(1);
		await bub(page, 'sub').click({ force: true });
		await expect(bub(page, 'sub')).toHaveClass(/on/);
		await bub(page, 'home').click({ force: true });
		await expect(bub(page, 'home')).not.toHaveClass(/on/);
		await expect(bub(page, 'home').locator('svg')).toHaveCount(0);
		await expect(page.locator('[data-tagspace]')).toBeVisible();
	});

	test('bubbles the note already has show a check', async ({ page }) => {
		await open(page, 'tap', [note('n', { tags: ['work'] })]);
		await expect(bub(page, 'work')).toHaveClass(/on/);
		await expect(bub(page, 'work').locator('.gname svg')).toHaveCount(1);
	});

	test('+ New: typing a name and Enter creates the tag and assigns it', async ({ page }) => {
		await open(page, 'tap');
		await bub(page, '@new').click({ force: true });
		await page.locator('[data-tagspace] input').fill('house');
		await page.keyboard.press('Enter');
		await expect(page.locator('[data-bub]', { hasText: 'house' })).toHaveClass(/on/);
	});

	test('+ New: Esc cancels without creating or closing', async ({ page }) => {
		await open(page, 'tap');
		await bub(page, '@new').click({ force: true });
		await page.locator('[data-tagspace] input').fill('house');
		await page.keyboard.press('Escape');
		await expect(page.locator('[data-tagspace] input')).toHaveCount(0);
		await expect(page.locator('[data-bub]', { hasText: 'house' })).toHaveCount(0);
		await expect(page.locator('[data-tagspace]')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
	});

	test('tap mode shows the note at the bottom beside Done, which closes', async ({ page }) => {
		await open(page, 'tap', [note('n', { tags: ['home'] })]);
		const foot = page.locator('[data-tagspace] .ts-foot');
		await expect(foot).toContainText('home');
		await expect(foot).toContainText('Buy milk');
		await foot.locator('.ts-note').click();
		await expect(page.locator('[data-tagspace]')).toBeVisible();
		await bub(page, 'home').click({ force: true });
		await expect(foot).toContainText('Stream');
		await foot.getByRole('button', { name: 'Done' }).click();
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
	});

	test('drag mode has no footer', async ({ page }) => {
		await open(page, 'drag');
		await expect(page.locator('[data-tagspace] .ts-foot')).toHaveCount(0);
	});

	test('Esc and a tap on empty space close', async ({ page }) => {
		await open(page, 'tap');
		await page.keyboard.press('Escape');
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
		await page.evaluate(() => (window as any).__openTagSpace('n', 'tap'));
		await page.locator('[data-tagspace]').waitFor();
		const box = (await page.locator('[data-tagspace]').boundingBox())!;
		await page.mouse.click(box.x + box.width - 5, box.y + box.height - 5);
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
	});

	test('Ctrl+N closes the bubbles and focuses a new note', async ({ page }) => {
		await open(page, 'tap');
		await page.keyboard.press('Control+n');
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
		const ed = page.getByRole('textbox', { name: 'Note', exact: true });
		await expect(ed).toBeFocused();
		await expect(ed).toHaveValue('');
	});

	test('drag mode: dropping on a bubble tags and closes; hot class while over', async ({
		page
	}) => {
		await open(page, 'drag');
		const { x, y } = await center(page, 'home');
		await page.evaluate(([x, y]) => (window as any).__tagSpace.moveChip(x, y + 26), [x, y]);
		await expect(bub(page, 'home')).toHaveClass(/hot/);
		await expect(page.locator('.ts-chip')).toContainText('Buy milk');
		const ok = await page.evaluate(([x, y]) => (window as any).__tagSpace.drop(x, y + 26), [x, y]);
		expect(ok).toBe(true);
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
		await expect(page.locator('.ts-chip')).toHaveCount(0);
		expect(await onBubbles(page)).toEqual(['home']);
	});

	test('drag mode: a second drop while closing is ignored; one buzz per new bubble', async ({
		page
	}) => {
		await open(page, 'drag');
		await page.evaluate(() => {
			(window as any).__buzz = 0;
			navigator.vibrate = () => ((window as any).__buzz++, true);
		});
		const h = await center(page, 'home');
		const w = await center(page, 'work');
		const buzz = () => page.evaluate(() => (window as any).__buzz);
		await page.evaluate(([x, y]) => (window as any).__tagSpace.moveChip(x, y), [h.x, h.y]);
		await page.evaluate(([x, y]) => (window as any).__tagSpace.moveChip(x + 1, y), [h.x, h.y]);
		expect(await buzz()).toBe(1);
		await page.evaluate(([x, y]) => (window as any).__tagSpace.moveChip(x, y), [w.x, w.y]);
		expect(await buzz()).toBe(2);
		const first = await page.evaluate(
			([x, y]) => (window as any).__tagSpace.drop(x, y),
			[h.x, h.y]
		);
		const second = await page.evaluate(
			([x, y]) => (window as any).__tagSpace.drop(x, y),
			[w.x, w.y]
		);
		expect([first, second]).toEqual([true, false]);
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
		expect(await onBubbles(page)).toEqual(['home']);
	});

	test('drag mode: after a drop on New, a stray drop does nothing', async ({ page }) => {
		await open(page, 'drag');
		const nw = await center(page, '@new');
		const h = await center(page, 'home');
		const first = await page.evaluate(
			([x, y]) => (window as any).__tagSpace.drop(x, y),
			[nw.x, nw.y]
		);
		const second = await page.evaluate(
			([x, y]) => (window as any).__tagSpace.drop(x, y),
			[h.x, h.y]
		);
		expect([first, second]).toEqual([false, false]);
		await expect(page.getByRole('textbox', { name: 'New project name' })).toBeVisible();
		await page.keyboard.press('Escape');
		expect(await onBubbles(page)).toEqual([]);
	});

	test('drag mode: a drop in open space closes and changes nothing', async ({ page }) => {
		await open(page, 'drag');
		const ok = await page.evaluate(() => (window as any).__tagSpace.drop(2, 2));
		expect(ok).toBe(false);
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
		expect(await onBubbles(page)).toEqual([]);
	});
});
