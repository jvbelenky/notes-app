import { expect, test, type Page } from '@playwright/test';

const DAY = 86_400_000;
const T = Date.now();

type Seed = Record<string, unknown>;

const doc = (text: string) =>
	JSON.stringify({
		type: 'doc',
		content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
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

test.describe('checklists', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('plain: Enter continues, Ctrl+Enter ticks, undo unticks', async ({ page }) => {
		await seed(page, [note('n', { content: 'start' })]);
		await row(page, 'n').click();
		await plain(page).click();
		await page.keyboard.press('Control+a');
		await page.keyboard.type('- [ ] milk');
		await page.keyboard.press('Enter');
		await page.keyboard.type('eggs');
		await expect(plain(page)).toHaveValue('- [ ] milk\n- [ ] eggs');
		await page.keyboard.press('Control+Home');
		await page.keyboard.press('Control+Enter');
		await expect(plain(page)).toHaveValue('- [x] milk\n- [ ] eggs');
		await page.keyboard.press('Control+z');
		await expect(plain(page)).toHaveValue('- [ ] milk\n- [ ] eggs');
	});

	test('plain: Enter continuation is one undo step', async ({ page }) => {
		await seed(page, [note('n', { content: 'start' })]);
		await row(page, 'n').click();
		await plain(page).click();
		await page.keyboard.press('Control+a');
		await page.keyboard.type('- [ ] milk');
		await page.keyboard.press('Enter');
		await expect(plain(page)).toHaveValue('- [ ] milk\n- [ ] ');
		await page.keyboard.press('Control+z');
		await expect(plain(page)).toHaveValue('- [ ] milk');
	});

	test('plain: Enter on an empty item ends the list', async ({ page }) => {
		await seed(page, [note('n', { content: 'start' })]);
		await row(page, 'n').click();
		await plain(page).click();
		await page.keyboard.press('Control+a');
		await page.keyboard.type('1. a');
		await page.keyboard.press('Enter');
		await expect(plain(page)).toHaveValue('1. a\n2. ');
		await page.keyboard.press('Enter');
		await expect(plain(page)).toHaveValue('1. a\n');
	});

	test('plain: a heading line still turns the note rich', async ({ page }) => {
		await seed(page, [note('n', { content: 'start' })]);
		await row(page, 'n').click();
		await plain(page).click();
		await page.keyboard.press('Control+a');
		await page.keyboard.type('# Title');
		await page.keyboard.press('Enter');
		await expect(rich(page).locator('h1')).toHaveText('Title');
	});

	test('rich: [ ] makes a task, clicking ticks it in place, Ctrl+Enter toggles', async ({
		page
	}) => {
		await seed(page, [note('r', { type: 'rich', content: doc('start') })]);
		await row(page, 'r').click();
		await rich(page).click();
		await page.keyboard.press('Control+a');
		await page.keyboard.press('Delete');
		await page.keyboard.type('[ ] milk');
		await page.keyboard.press('Enter');
		await page.keyboard.type('eggs');
		const items = rich(page).locator('ul[data-type="taskList"] > li');
		await expect(items).toHaveCount(2);
		const box = items.nth(0).locator('input[type="checkbox"]');
		await expect(box).not.toBeChecked();
		await box.click();
		await expect(box).toBeChecked();
		await expect(items).toHaveCount(2);
		await expect(items.nth(0)).toContainText('milk');
		await expect(items.nth(1)).toContainText('eggs');
		await page.keyboard.type('!');
		await expect(items.nth(1)).toContainText('eggs!');
		await page.keyboard.press('Control+Enter');
		await expect(items.nth(1).locator('input')).toBeChecked();
		await page.keyboard.press('Control+Enter');
		await expect(items.nth(1).locator('input')).not.toBeChecked();
	});

	for (const [name, block, sel] of [
		[
			'heading',
			{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Head' }] },
			'h1'
		],
		['code block', { type: 'codeBlock', content: [{ type: 'text', text: 'code' }] }, 'pre']
	] as const) {
		test(`rich: Ctrl+Enter in a ${name} makes no task list`, async ({ page }) => {
			await seed(page, [
				note('r', { type: 'rich', content: JSON.stringify({ type: 'doc', content: [block] }) })
			]);
			await row(page, 'r').click();
			await rich(page).locator(sel).click();
			await page.keyboard.press('Control+Enter');
			await expect(rich(page).locator('ul[data-type="taskList"]')).toHaveCount(0);
			await expect(rich(page).locator(sel)).toHaveCount(1);
		});
	}
});
