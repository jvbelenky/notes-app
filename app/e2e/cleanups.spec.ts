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

	test('rich: Sort lines turns the blocks into sorted paragraphs', async ({ page }) => {
		const content = JSON.stringify({
			type: 'doc',
			content: [
				{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'b' }] },
				{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }
			]
		});
		await seed(page, [note('r', { type: 'rich', content })]);
		await row(page, 'r').click();
		await expect(rich(page).locator('h2')).toHaveCount(1);
		await cleanUp(page, 'Sort lines');
		await expect(rich(page).locator('h2')).toHaveCount(0);
		await expect(rich(page).locator('p').first()).toHaveText('a');
		await expect(rich(page).locator('p').nth(1)).toHaveText('b');
		await page.keyboard.press('Control+z');
		await expect(rich(page).locator('h2')).toHaveText('b');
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
