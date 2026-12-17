import { expect, test, type Page } from '@playwright/test';

const DAY = 86_400_000;
const T = Date.now();

type Seed = Record<string, unknown>;

const note = (id: string, over: Seed = {}): Seed => ({
	id,
	type: 'plain',
	content: 'start',
	title: '',
	createdAt: T - DAY,
	editedAt: T - 1000,
	tags: [],
	order: 1,
	archived: false,
	trashedAt: null,
	triage: 'on',
	triageDue: T + 30 * DAY,
	snoozeStep: 0,
	deleted: false,
	fieldTimes: {},
	...over
});

async function seed(page: Page, notes: Seed[]) {
	await page.goto('/');
	await page.locator('[data-rail]').waitFor();
	await page.waitForFunction(() => '__seed' in window);
	await page.evaluate((n) => (window as any).__seed(n, []), notes);
}

const row = (page: Page, id: string) => page.locator(`[data-rail] [data-id="${id}"]`);
const plain = (page: Page) => page.locator('textarea[data-editor]');
const rich = (page: Page) => page.locator('[data-editor][contenteditable="true"]');
const bar = (page: Page) => page.locator('[data-findbar]');
const field = (page: Page) => page.getByRole('textbox', { name: 'Find', exact: true });
const replaceField = (page: Page) => page.getByRole('textbox', { name: 'Replace with' });
const hits = (page: Page) => page.locator('[data-find-hit]');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function openPlain(page: Page, content: string) {
	await seed(page, [note('n', { content })]);
	await row(page, 'n').click();
	await plain(page).evaluate((el: HTMLTextAreaElement) => {
		el.focus();
		el.setSelectionRange(0, 0);
	});
}

const selection = (page: Page) =>
	plain(page).evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]);

const para = (...content: object[]) => ({ type: 'paragraph', content });
const text = (t: string, bold = false) => ({
	type: 'text',
	text: t,
	...(bold ? { marks: [{ type: 'bold' }] } : {})
});

test.describe('find and replace', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('plain: Ctrl+F highlights, Enter and Shift+Enter step, Esc closes', async ({ page }) => {
		await openPlain(page, 'a foo b foo c');
		await page.keyboard.press('Control+f');
		await expect(field(page)).toBeFocused();
		await page.keyboard.type('foo');
		await expect(hits(page)).toHaveCount(2);
		await expect(page.locator('[data-find-cur]')).toHaveCount(1);
		expect(await selection(page)).toEqual([2, 5]);
		await page.keyboard.press('Enter');
		await expect.poll(() => selection(page)).toEqual([8, 11]);
		await page.keyboard.press('Enter');
		await expect.poll(() => selection(page)).toEqual([2, 5]);
		await page.keyboard.press('Shift+Enter');
		await expect.poll(() => selection(page)).toEqual([8, 11]);
		await page.keyboard.press('Escape');
		await expect(bar(page)).toHaveCount(0);
		await expect(hits(page)).toHaveCount(0);
		await expect(plain(page)).toBeFocused();
		await expect(plain(page)).toHaveValue('a foo b foo c');
	});

	test('plain: Ctrl+H replaces all in one undo step', async ({ page }) => {
		await openPlain(page, 'a foo b foo c');
		await page.keyboard.press('Control+h');
		await expect(replaceField(page)).toBeVisible();
		await field(page).fill('foo');
		await replaceField(page).fill('X');
		await button(page, 'All').click();
		await expect(plain(page)).toHaveValue('a X b X c');
		await plain(page).focus();
		await page.keyboard.press('Control+z');
		await expect(plain(page)).toHaveValue('a foo b foo c');
	});

	test('plain: Replace replaces the current match and moves on', async ({ page }) => {
		await openPlain(page, 'foo foo');
		await page.keyboard.press('Control+h');
		await field(page).fill('foo');
		await replaceField(page).fill('bar');
		await button(page, 'Replace').click();
		await expect(plain(page)).toHaveValue('bar foo');
		await expect(hits(page)).toHaveCount(1);
		await button(page, 'Replace').click();
		await expect(plain(page)).toHaveValue('bar bar');
	});

	test('plain: Match case and Whole word narrow the matches', async ({ page }) => {
		await openPlain(page, 'foo Foo food');
		await page.keyboard.press('Control+f');
		await page.keyboard.type('foo');
		await expect(hits(page)).toHaveCount(3);
		await button(page, 'Match case').click();
		await expect(hits(page)).toHaveCount(2);
		await button(page, 'Whole word').click();
		await expect(hits(page)).toHaveCount(1);
		await button(page, 'Match case').click();
		await expect(hits(page)).toHaveCount(2);
	});

	test('a search with no matches marks the field invalid', async ({ page }) => {
		await openPlain(page, 'abc');
		await page.keyboard.press('Control+f');
		await page.keyboard.type('b');
		await expect(field(page)).not.toHaveAttribute('aria-invalid', 'true');
		await page.keyboard.type('z');
		await expect(field(page)).toHaveAttribute('aria-invalid', 'true');
		await expect(hits(page)).toHaveCount(0);
	});

	test('the highlights follow the textarea as it scrolls', async ({ page }) => {
		const lines = Array.from({ length: 200 }, (_, i) => `line ${i}`);
		lines[150] = 'needle';
		await openPlain(page, lines.join('\n'));
		await page.keyboard.press('Control+f');
		await page.keyboard.type('needle');
		await expect(hits(page)).toHaveCount(1);
		const box = await page.locator('[data-find-cur]').boundingBox();
		const area = (await plain(page).boundingBox())!;
		expect(box!.y).toBeGreaterThan(area.y);
		expect(box!.y + box!.height).toBeLessThan(area.y + area.height);
		// the textarea scrolled to the match, and the copy behind it with it
		const scrolled = await plain(page).evaluate((el: HTMLTextAreaElement) => el.scrollTop);
		expect(scrolled).toBeGreaterThan(0);
		await expect
			.poll(() => page.locator('[data-find-cur]').evaluate((m) => m.parentElement!.scrollTop))
			.toBe(scrolled);
	});

	test('rich: highlights are decorations; All keeps marks and undoes in one step', async ({
		page
	}) => {
		const content = JSON.stringify({
			type: 'doc',
			content: [para(text('a '), text('foo', true), text(' b')), para(text('foo c'))]
		});
		await seed(page, [note('r', { type: 'rich', content })]);
		await row(page, 'r').click();
		await rich(page).click();
		await page.keyboard.press('Control+f');
		await expect(field(page)).toBeFocused();
		await page.keyboard.type('foo');
		await expect(rich(page).locator('[data-find-hit]')).toHaveCount(2);
		const cur = rich(page).locator('[data-find-cur]');
		await expect(cur).toHaveCount(1);
		await page.keyboard.press('Enter');
		await expect(rich(page).locator('p').nth(1).locator('[data-find-cur]')).toHaveCount(1);
		await page.keyboard.press('Shift+Enter');
		await expect(rich(page).locator('p').first().locator('[data-find-cur]')).toHaveCount(1);
		await page.keyboard.press('Control+h');
		await replaceField(page).fill('X');
		await button(page, 'All').click();
		await expect(rich(page).locator('p')).toHaveText(['a X b', 'X c']);
		await expect(rich(page).locator('strong')).toHaveText('X');
		await page.keyboard.press('Escape');
		await expect(bar(page)).toHaveCount(0);
		await expect(rich(page)).toBeFocused();
		await page.keyboard.press('Control+z');
		await expect(rich(page).locator('p')).toHaveText(['a foo b', 'foo c']);
	});

	test('rich: Match case, Whole word and no matches', async ({ page }) => {
		const content = JSON.stringify({ type: 'doc', content: [para(text('foo Foo food'))] });
		await seed(page, [note('r', { type: 'rich', content })]);
		await row(page, 'r').click();
		await rich(page).click();
		await page.keyboard.press('Control+f');
		await page.keyboard.type('foo');
		await expect(hits(page)).toHaveCount(3);
		await button(page, 'Match case').click();
		await expect(hits(page)).toHaveCount(2);
		await button(page, 'Whole word').click();
		await expect(hits(page)).toHaveCount(1);
		await page.keyboard.type('x');
		await expect(field(page)).toHaveAttribute('aria-invalid', 'true');
		await expect(hits(page)).toHaveCount(0);
	});

	test('the note menu opens find and replace; a whiteboard has neither', async ({ page }) => {
		await seed(page, [
			note('n', { content: 'foo' }),
			note('w', { type: 'whiteboard', content: '{"x":1}', order: 2 })
		]);
		await row(page, 'n').click();
		await page.getByRole('button', { name: 'Note menu' }).click();
		await page.getByRole('menuitem', { name: 'Find and replace' }).click();
		await expect(bar(page)).toBeVisible();
		await expect(field(page)).toBeFocused();
		await expect(replaceField(page)).toBeVisible();
		await button(page, 'Close').click();
		await expect(bar(page)).toHaveCount(0);

		await row(page, 'w').click();
		await page.getByRole('button', { name: 'Note menu' }).click();
		await expect(page.getByRole('menuitem', { name: 'Find and replace' })).toHaveCount(0);
		await page.keyboard.press('Escape');
		await page.locator('[data-main]').click({ position: { x: 300, y: 300 } });
		await page.keyboard.press('Control+f');
		await expect(bar(page)).toHaveCount(0);
	});
});

test.describe('find and replace on the phone', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone'));

	test('the bar fits the screen', async ({ page }) => {
		await seed(page, [note('n', { content: 'a foo b foo c' })]);
		await row(page, 'n').tap();
		await page.getByRole('button', { name: 'Note menu' }).tap();
		await page.getByRole('menuitem', { name: 'Find and replace' }).tap();
		await expect(replaceField(page)).toBeVisible();
		await field(page).fill('foo');
		await expect(hits(page)).toHaveCount(2);
		const width = page.viewportSize()!.width;
		for (const name of ['Match case', 'Whole word', 'Previous', 'Next', 'Close', 'All']) {
			const b = (await button(page, name).boundingBox())!;
			expect(b.x).toBeGreaterThanOrEqual(0);
			expect(b.x + b.width).toBeLessThanOrEqual(width);
		}
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
			width
		);
	});
});
