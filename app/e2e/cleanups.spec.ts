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

async function cleanUp(page: Page, label: string) {
	await page.getByRole('button', { name: 'Note menu' }).click();
	await page.getByRole('menuitem', { name: 'Clean up…' }).click();
	await page.getByRole('menuitem', { name: label, exact: true }).click();
}

async function selectPlain(page: Page, from: number, to: number) {
	await plain(page).evaluate(
		(el: HTMLTextAreaElement, [a, b]) => {
			el.focus();
			el.setSelectionRange(a, b);
		},
		[from, to]
	);
}

test.describe('cleanups', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('plain: Sort lines on the whole note, undone in one step', async ({ page }) => {
		await seed(page, [note('n', { content: 'b\na\nb' })]);
		await row(page, 'n').click();
		await plain(page).click();
		await cleanUp(page, 'Sort lines');
		await expect(plain(page)).toHaveValue('a\nb\nb');
		await page.keyboard.press('Control+z');
		await expect(plain(page)).toHaveValue('b\na\nb');
	});

	test('plain: a cleanup never turns the note rich', async ({ page }) => {
		await seed(page, [note('n', { content: '#` `x' })]);
		await row(page, 'n').click();
		await selectPlain(page, 1, 4);
		await cleanUp(page, 'Strip formatting');
		await expect(plain(page)).toHaveValue('# x');
		await expect(rich(page)).toHaveCount(0);
	});

	test('plain: lowercase acts on the selection only', async ({ page }) => {
		await seed(page, [note('n', { content: 'x y\nHELLO' })]);
		await row(page, 'n').click();
		await selectPlain(page, 4, 9);
		await cleanUp(page, 'lowercase');
		await expect(plain(page)).toHaveValue('x y\nhello');
	});

	test('rich: Strip formatting drops bold and headings', async ({ page }) => {
		const content = JSON.stringify({
			type: 'doc',
			content: [
				{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Head' }] },
				{
					type: 'paragraph',
					content: [{ type: 'text', text: 'bold', marks: [{ type: 'bold' }] }]
				}
			]
		});
		await seed(page, [note('r', { type: 'rich', content })]);
		await row(page, 'r').click();
		await expect(rich(page).locator('strong')).toHaveCount(1);
		await cleanUp(page, 'Strip formatting');
		await expect(rich(page).locator('strong')).toHaveCount(0);
		await expect(rich(page).locator('h1')).toHaveCount(0);
		await expect(rich(page).locator('p').first()).toHaveText('Head');
		await expect(rich(page).locator('p').nth(1)).toHaveText('bold');
	});

	const li = (text: string, bold = false) => ({
		type: 'listItem',
		content: [
			{
				type: 'paragraph',
				content: [{ type: 'text', text, ...(bold ? { marks: [{ type: 'bold' }] } : {}) }]
			}
		]
	});
	const list = (...items: object[]) =>
		JSON.stringify({ type: 'doc', content: [{ type: 'bulletList', content: items }] });

	test('rich: Sort lines sorts a list in place, in one undo step', async ({ page }) => {
		await seed(page, [note('r', { type: 'rich', content: list(li('c'), li('b', true), li('a')) })]);
		await row(page, 'r').click();
		const items = rich(page).locator('ul > li');
		await expect(items).toHaveCount(3);
		await cleanUp(page, 'Sort lines');
		await expect(items).toHaveText(['a', 'b', 'c']);
		await expect(rich(page).locator('ul')).toHaveCount(1);
		await expect(items.nth(1).locator('strong')).toHaveText('b');
		await page.keyboard.press('Control+z');
		await expect(items).toHaveText(['c', 'b', 'a']);
	});

	test('rich: Sort lines moves only the selected items', async ({ page }) => {
		await seed(page, [note('r', { type: 'rich', content: list(li('c'), li('b'), li('a')) })]);
		await row(page, 'r').click();
		const items = rich(page).locator('ul > li');
		await items.nth(1).click();
		await page.keyboard.press('Home');
		await page.keyboard.press('Shift+ArrowDown');
		await page.keyboard.press('Shift+End');
		await cleanUp(page, 'Sort lines');
		await expect(items).toHaveText(['c', 'a', 'b']);
	});

	test('rich: Tidy spaces on the whole note keeps a list and a footnote', async ({ page }) => {
		const content = JSON.stringify({
			type: 'doc',
			content: [
				{ type: 'bulletList', content: [li('a  b')] },
				{
					type: 'paragraph',
					content: [
						{ type: 'text', text: 'x  y' },
						{ type: 'footnoteRef', attrs: { id: 'f' } }
					]
				},
				{
					type: 'footnotes',
					content: [
						{
							type: 'footnote',
							attrs: { id: 'f' },
							content: [{ type: 'paragraph', content: [{ type: 'text', text: 'said so' }] }]
						}
					]
				}
			]
		});
		await seed(page, [note('r', { type: 'rich', content })]);
		await row(page, 'r').click();
		await expect(rich(page).locator('ul > li')).toHaveCount(1);
		await cleanUp(page, 'Tidy spaces');
		await expect(rich(page).locator('ul > li')).toHaveText('a b');
		await expect(rich(page).locator('sup[data-fn]')).toHaveCount(1);
		await expect(rich(page).locator('ol[data-footnotes]')).toContainText('said so');
		await expect(rich(page).locator(':scope > p').first()).toContainText('x y');
	});

	test('rich: lowercase on part of a paragraph changes only that part', async ({ page }) => {
		const content = JSON.stringify({
			type: 'doc',
			content: [{ type: 'paragraph', content: [{ type: 'text', text: 'ABC DEF' }] }]
		});
		await seed(page, [note('r', { type: 'rich', content })]);
		await row(page, 'r').click();
		await rich(page).locator('p').first().click();
		await page.keyboard.press('End');
		for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowLeft');
		await cleanUp(page, 'lowercase');
		await expect(rich(page).locator('p').first()).toHaveText('ABC def');
	});

	test('rich: Title Case keeps the formatting', async ({ page }) => {
		const content = JSON.stringify({
			type: 'doc',
			content: [
				{
					type: 'paragraph',
					content: [
						{ type: 'text', text: 'hel' },
						{ type: 'text', text: 'lo world', marks: [{ type: 'bold' }] }
					]
				}
			]
		});
		await seed(page, [note('r', { type: 'rich', content })]);
		await row(page, 'r').click();
		await expect(rich(page).locator('strong')).toHaveCount(1);
		await cleanUp(page, 'Title Case');
		await expect(rich(page).locator('p').first()).toHaveText('Hello World');
		await expect(rich(page).locator('strong')).toHaveText('lo World');
	});

	test('the count is for the selection', async ({ page }) => {
		await seed(page, [note('n', { content: 'hello world' })]);
		await row(page, 'n').click();
		await page.getByRole('button', { name: 'Note menu' }).click();
		await expect(page.getByRole('menu', { name: 'Note' })).toContainText('2 words · 11 characters');
		await page.keyboard.press('Escape');
		await selectPlain(page, 0, 5);
		await page.getByRole('button', { name: 'Note menu' }).click();
		await expect(page.getByRole('menu', { name: 'Note' })).toContainText('1 word · 5 characters');
	});
});
