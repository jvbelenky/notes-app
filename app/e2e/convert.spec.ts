import { expect, test, type Page } from '@playwright/test';

const DAY = 86_400_000;
const T = Date.now();

type Seed = Record<string, unknown>;

const doc = (...content: unknown[]) => JSON.stringify({ type: 'doc', content });
const para = (text: string, marks?: unknown[]) => ({
	type: 'paragraph',
	content: [{ type: 'text', text, ...(marks ? { marks } : {}) }]
});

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
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.describe('type switch', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('switch plain to rich', async ({ page }) => {
		await seed(page, [note('n', { content: '# Head\nbody' })]);
		await row(page, 'n').click();
		await expect(button(page, 'Plain text')).toHaveAttribute('aria-pressed', 'true');
		await button(page, 'Rich text').click();
		await expect(page.locator('[data-loss]')).toHaveCount(0);
		await expect(rich(page).locator('h1')).toHaveText('Head');
		await expect(button(page, 'Rich text')).toHaveAttribute('aria-pressed', 'true');
		await rich(page).click();
		await page.keyboard.press('Control+z');
		await expect(plain(page)).toHaveValue('# Head\nbody');
	});

	test('downgrade with losses asks', async ({ page }) => {
		await seed(page, [
			note('r', { type: 'rich', content: doc(para('bold', [{ type: 'bold' }]), para('x')) })
		]);
		await row(page, 'r').click();
		await expect(rich(page).locator('strong')).toHaveText('bold');
		await button(page, 'Plain text').click();
		const banner = page.locator('[data-loss]');
		await expect(banner).toHaveText(/Plain text drops formatting/);
		await banner.getByRole('button', { name: 'Cancel' }).click();
		await expect(banner).toHaveCount(0);
		await expect(rich(page).locator('strong')).toHaveText('bold');

		await button(page, 'Plain text').click();
		await banner.getByRole('button', { name: 'Convert' }).click();
		await expect(plain(page)).toHaveValue('bold\nx');
		await expect(banner).toHaveCount(0);
		await page.getByRole('button', { name: 'Note menu' }).click();
		await page.getByRole('menuitem', { name: 'History' }).click();
		const items = page.getByRole('complementary', { name: 'History' }).locator('[data-version]');
		await expect(items).toHaveCount(1);
		await expect(items.first()).toContainText('bold');
	});

	test('downgrade without losses is immediate', async ({ page }) => {
		await seed(page, [note('r', { type: 'rich', content: doc(para('just text')) })]);
		await row(page, 'r').click();
		await expect(rich(page)).toHaveText('just text');
		await button(page, 'Plain text').click();
		await expect(page.locator('[data-loss]')).toHaveCount(0);
		await expect(plain(page)).toHaveValue('just text');
	});

	test('typing "# " promotes', async ({ page }) => {
		const errors: string[] = [];
		page.on('pageerror', (e) => errors.push(e.message));
		page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
		await seed(page, []);
		await page.keyboard.press('Control+n');
		await plain(page).click();
		await page.keyboard.type('hello');
		await page.keyboard.press('Enter');
		await page.keyboard.type('#');
		await page.keyboard.type(' ');
		await expect(rich(page)).toBeVisible();
		await expect(button(page, 'Rich text')).toHaveAttribute('aria-pressed', 'true');
		await expect(rich(page)).toBeFocused();
		await page.keyboard.type('Title');
		await expect(rich(page).locator('h1')).toHaveText('Title');
		await rich(page).click();
		await page.keyboard.press('Control+z');
		await expect(rich(page).locator('h1')).toHaveText('');
		await rich(page).click();
		await page.keyboard.press('Control+z');
		await expect(plain(page)).toHaveValue('hello\n# ');
		await expect(plain(page)).toBeFocused();
		await expect
			.poll(() => plain(page).evaluate((el: HTMLTextAreaElement) => el.selectionStart))
			.toBe(8);
		expect(errors).toEqual([]);
	});

	test('keys typed while the editor loads reach the heading', async ({ page }) => {
		await seed(page, []);
		await page.route('**/src/lib/rich/editor.ts*', async (route) => {
			await new Promise((r) => setTimeout(r, 500));
			await route.continue();
		});
		await page.keyboard.press('Control+n');
		await plain(page).click();
		await page.keyboard.type('# Title');
		await expect(rich(page).locator('h1')).toHaveText('Title');
		await expect(rich(page)).toBeFocused();
	});

	test('pasting "# " text stays plain', async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await seed(page, []);
		await page.keyboard.press('Control+n');
		await plain(page).click();
		await page.evaluate(() => navigator.clipboard.writeText('# not a heading\n## nor this '));
		await page.keyboard.press('Control+v');
		await expect(plain(page)).toHaveValue('# not a heading\n## nor this ');
		await expect(button(page, 'Plain text')).toHaveAttribute('aria-pressed', 'true');
	});

	test('arrow keys on the switch convert', async ({ page }) => {
		await seed(page, [note('n', { content: 'some text' })]);
		await row(page, 'n').click();
		await button(page, 'Plain text').focus();
		await expect(button(page, 'Plain text')).toBeFocused();
		await page.keyboard.press('ArrowRight');
		await expect(rich(page)).toHaveText('some text');
		await expect(button(page, 'Rich text')).toHaveAttribute('aria-pressed', 'true');
		await expect(button(page, 'Rich text')).toBeFocused();
	});

	test('arrow keys reach the board', async ({ page }) => {
		await seed(page, [note('n', { content: 'some text' })]);
		await row(page, 'n').click();
		await button(page, 'Rich text').click();
		await button(page, 'Rich text').focus();
		await page.keyboard.press('ArrowRight');
		await expect(button(page, 'Board')).toHaveAttribute('aria-pressed', 'true');
		await expect(button(page, 'Board')).toBeFocused();
		await expect(page.locator('[data-board]')).toBeVisible();
	});
});

const card = (text: string, x: number, y: number) => ({
	kind: 'text',
	doc: { type: 'doc', content: [para(text)] },
	x,
	y,
	w: 300
});
const board = (id: string, cards: unknown[]) =>
	note(id, { type: 'whiteboard', content: JSON.stringify({ board: 1, seed: cards }) });

test.describe('boards', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('switch plain to board', async ({ page }) => {
		await seed(page, [note('n', { content: 'hello board' })]);
		await row(page, 'n').click();
		await button(page, 'Board').click();
		await expect(page.locator('[data-loss]')).toHaveCount(0);
		await expect(button(page, 'Board')).toHaveAttribute('aria-pressed', 'true');
		await expect(page.locator('[data-board] .tl-container')).toBeVisible();
		await expect
			.poll(() =>
				page.evaluate(() =>
					(window as any).__board
						?.getCurrentPageShapes()
						.map((s: any) => JSON.stringify(s.props.richText))
						.join()
				)
			)
			.toContain('hello board');
		await page.locator('[data-board] .tl-container').click({ position: { x: 20, y: 20 } });
		await page.keyboard.press('Control+z');
		await expect(plain(page)).toHaveValue('hello board');
	});

	test('board to rich with losses asks', async ({ page }) => {
		await seed(page, [board('b', [card('B', 320, 0), card('A', 0, 0)])]);
		await row(page, 'b').click();
		await expect(page.locator('[data-board]')).toBeVisible();
		await button(page, 'Rich text').click();
		const banner = page.locator('[data-loss]');
		await expect(banner).toHaveText(/Rich text drops positions/);
		await banner.getByRole('button', { name: 'Cancel' }).click();
		await expect(banner).toHaveCount(0);
		await expect(page.locator('[data-board]')).toBeVisible();

		await button(page, 'Rich text').click();
		await banner.getByRole('button', { name: 'Convert' }).click();
		await expect(rich(page).locator('p')).toHaveText(['A', 'B']);
	});

	test('board formatting rich text lacks is named and the note stays editable', async ({
		page
	}) => {
		await seed(page, [
			board('b', [
				{
					...card('marked', 0, 0),
					doc: {
						type: 'doc',
						content: [para('marked', [{ type: 'highlight' }, { type: 'underline' }])]
					}
				}
			])
		]);
		await row(page, 'b').click();
		await expect(page.locator('[data-board] .tl-container')).toBeVisible({ timeout: 15_000 });
		await button(page, 'Rich text').click();
		const banner = page.locator('[data-loss]');
		await expect(banner).toHaveText(/Rich text drops formatting/);
		await banner.getByRole('button', { name: 'Convert' }).click();
		await expect(rich(page)).toHaveText('marked');
		await rich(page).click();
		await page.keyboard.press('End');
		await page.keyboard.type(' more');
		await expect(rich(page)).toHaveText('marked more');
	});

	test('board row shows the board icon', async ({ page }) => {
		await seed(page, [board('b', [card('x', 0, 0)]), note('p', { order: 2 })]);
		await expect(row(page, 'b').getByLabel('Board')).toBeVisible();
		await expect(row(page, 'p').locator('[aria-label="Board"]')).toHaveCount(0);
		await expect(row(page, 'p').locator('[aria-label="Rich text"]')).toHaveCount(0);
	});

	test('an unreadable board has no switch', async ({ page }) => {
		await seed(page, [note('x', { type: 'whiteboard', content: '{broken' })]);
		await row(page, 'x').click();
		await expect(page.locator('[data-type-switch]')).toHaveCount(0);
	});

	test('converting right after a drawing keeps it, and Ctrl+Z restores it', async ({ page }) => {
		await seed(page, [board('b', [card('A', 0, 0)])]);
		await row(page, 'b').click();
		await expect(page.locator('[data-board] .tl-container')).toBeVisible({ timeout: 15_000 });
		await expect
			.poll(() => page.evaluate(() => (window as any).__board?.getCurrentPageShapes().length))
			.toBe(1);
		await page.evaluate(() =>
			(window as any).__board.createShape({
				type: 'text',
				x: 0,
				y: 300,
				props: {
					richText: {
						type: 'doc',
						content: [{ type: 'paragraph', content: [{ type: 'text', text: 'fresh' }] }]
					}
				}
			})
		);
		await button(page, 'Rich text').click();
		await page.locator('[data-loss]').getByRole('button', { name: 'Convert' }).click();
		await expect(rich(page).locator('p')).toHaveText(['A', 'fresh']);
		await page.waitForTimeout(900);
		await expect(rich(page).locator('p')).toHaveText(['A', 'fresh']);
		await rich(page).click();
		await page.keyboard.press('Control+z');
		await expect(page.locator('[data-board] .tl-container')).toBeVisible({ timeout: 15_000 });
		await expect
			.poll(() => page.evaluate(() => (window as any).__board?.getCurrentPageShapes().length))
			.toBe(2);
	});

	test('an image keeps its shape on upgrade', async ({ page }) => {
		await seed(page, [note('r', { type: 'rich', content: doc(para('t')) })]);
		await row(page, 'r').click();
		await rich(page).click();
		const bytes = await page.evaluate(async () => {
			const c = document.createElement('canvas');
			c.width = 400;
			c.height = 100;
			c.getContext('2d')!.fillRect(0, 0, 400, 100);
			const b = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), 'image/png'));
			return [...new Uint8Array(await b.arrayBuffer())];
		});
		await page
			.locator('input[type="file"]')
			.setInputFiles({ name: 'wide.png', mimeType: 'image/png', buffer: Buffer.from(bytes) });
		await expect(rich(page).locator('img')).toHaveCount(1);
		await button(page, 'Board').click();
		await expect(page.locator('[data-board] .tl-container')).toBeVisible({ timeout: 15_000 });
		await expect
			.poll(() =>
				page.evaluate(() => {
					const s = (window as any).__board
						?.getCurrentPageShapes()
						.find((x: any) => x.type === 'image');
					return s ? [s.props.w, s.props.h] : null;
				})
			)
			.toEqual([320, 80]);
	});
});
