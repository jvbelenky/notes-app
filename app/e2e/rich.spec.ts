import { expect, test, type Page } from '@playwright/test';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T = Date.now();

type Seed = Record<string, unknown>;

const doc = (text: string) =>
	JSON.stringify({
		type: 'doc',
		content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
	});

const note = (id: string, over: Seed = {}): Seed => ({
	id,
	type: 'rich',
	content: doc('start'),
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
const editor = (page: Page) => page.locator('[data-editor][contenteditable="true"]');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

const stored = (page: Page) =>
	page.evaluate(
		() =>
			new Promise<string[]>((resolve) => {
				const open = indexedDB.open('notes');
				open.onsuccess = () => {
					const get = open.result.transaction('notes').objectStore('notes').getAll();
					get.onsuccess = () => resolve(get.result.map((n: { content: string }) => n.content));
				};
			})
	);

test.describe('rich notes', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('rich note edits and persists', async ({ page }) => {
		await seed(page, [note('r')]);
		await row(page, 'r').click();
		await editor(page).click();
		await page.keyboard.press('Control+a');
		await button(page, 'Bold').click();
		await page.keyboard.type('Bold text');
		await expect.poll(() => stored(page).then((c) => c.join())).toContain('Bold text');
		await page.reload();
		await row(page, 'r').click();
		await expect(editor(page).locator('strong')).toHaveText('Bold text');
	});

	test('toolbar', async ({ page }) => {
		await seed(page, [note('r')]);
		await row(page, 'r').click();
		await editor(page).click();
		const style = page.getByRole('button', { name: 'Text style' });
		await style.click();
		await page.getByRole('menuitemradio', { name: 'Heading 2' }).click();
		await expect(editor(page).locator('h2')).toHaveText('start');
		await style.click();
		await expect(page.getByRole('menuitemradio', { name: 'Heading 2' })).toHaveAttribute(
			'aria-checked',
			'true'
		);
		await expect(page.getByRole('menuitemradio', { name: 'Normal' })).toHaveAttribute(
			'aria-checked',
			'false'
		);
		await page.keyboard.press('Escape');
		await expect(page.getByRole('menu')).toHaveCount(0);

		await editor(page).click();
		await page.keyboard.press('Control+a');
		await page.keyboard.press('Control+k');
		const field = page.getByRole('textbox', { name: 'Link' });
		await expect(field).toBeFocused();
		await field.fill('https://x.y');
		await field.press('Enter');
		await expect(field).toHaveCount(0);
		const link = editor(page).locator('a[href="https://x.y"]');
		await expect(link).toHaveText('start');
		await expect(button(page, 'Link')).toHaveAttribute('aria-pressed', 'true');

		await button(page, 'Undo').click();
		await expect(link).toHaveCount(0);
		await expect(editor(page).locator('h2')).toHaveText('start');
		await button(page, 'Redo').click();
		await expect(link).toHaveText('start');

		// typed without a scheme: a web address
		await page.keyboard.press('Control+a');
		await page.keyboard.press('Control+k');
		await field.fill('example.com');
		await field.press('Enter');
		await expect(editor(page).locator('a[href="https://example.com"]')).toHaveText('start');
	});

	test('unreadable whiteboard opens read-only', async ({ page }) => {
		await seed(page, [note('w', { type: 'whiteboard', content: '{"x":1}' })]);
		await row(page, 'w').click();
		const pane = page.locator('[data-main] .pane');
		await expect(pane).toContainText('{"x":1}');
		await expect(
			pane.locator('textarea, input:not([data-title]), [contenteditable="true"]')
		).toHaveCount(0);
		await expect(page.locator('[data-editor]')).toHaveCount(0);
	});

	test('triage editor edits rich', async ({ page }) => {
		await seed(page, [note('t', { triage: 'new', editedAt: T - 10 * HOUR })]);
		await page.locator('[data-tabbar]').getByRole('button', { name: 'Triage' }).click();
		await page.locator('.tri-card.front').click();
		const box = page.locator('[data-triage-editor]');
		const ed = box.locator('[data-editor][contenteditable="true"]');
		await expect(ed).toBeFocused();
		await expect(box.getByRole('button', { name: 'Bold', exact: true })).toBeVisible();
		await page.keyboard.type(' more');
		await expect(ed).toHaveText('start more');
		await expect.poll(() => stored(page).then((c) => c.join())).toContain('start more');
	});

	test('stepping into a heading-ended note from triage is not an edit', async ({ page }) => {
		const content = JSON.stringify({
			type: 'doc',
			content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Due' }] }]
		});
		const editedAt = T - 10 * HOUR;
		await seed(page, [note('h', { triage: 'new', editedAt, content })]);
		await page.locator('[data-tabbar]').getByRole('button', { name: 'Triage' }).click();
		await page.locator('.tri-card.front').click();
		await expect(page.locator('[data-triage-editor] [data-editor]')).toBeFocused();
		await page.waitForTimeout(800);
		const kept = await page.evaluate(
			() =>
				new Promise<{ content: string; editedAt: number }>((resolve) => {
					const open = indexedDB.open('notes');
					open.onsuccess = () => {
						const get = open.result.transaction('notes').objectStore('notes').get('h');
						get.onsuccess = () => resolve(get.result);
					};
				})
		);
		expect(kept.editedAt).toBe(editedAt);
		expect(kept.content).toBe(content);
	});
});
