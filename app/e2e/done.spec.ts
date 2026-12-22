import { expect, test, type Page } from '@playwright/test';
import { touchDrag } from './touch';

const DAY = 86_400_000;
const T = Date.now();

const note = (id: string, content: string) => ({
	id,
	type: 'plain',
	content,
	title: '',
	createdAt: T - DAY,
	editedAt: T - 1000,
	tags: [],
	order: 1,
	archived: false,
	trashedAt: null,
	triage: 'off',
	triageDue: null,
	snoozeStep: 0,
	deleted: false,
	fieldTimes: {}
});

async function open(page: Page) {
	await page.goto('/');
	await page.locator('[data-rail]').waitFor();
	await page.waitForFunction(() => '__seed' in window);
	await page.evaluate((n) => (window as any).__seed(n, []), [note('a', 'alpha')]);
}

test.describe('phone', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone'));

	test('the list keeps New note; the note screen has Done instead', async ({ page }) => {
		await open(page);
		await expect(page.getByRole('button', { name: 'New note' })).toBeVisible();
		await page.locator('[data-rail] [data-id="a"]').click();
		await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
		await expect(page.getByRole('button', { name: 'New note' })).toHaveCount(0);
		const back = await page.getByRole('button', { name: 'Back to notes' }).boundingBox();
		expect(back!.height).toBeGreaterThanOrEqual(44);
	});

	test('done keeps typing made just before it', async ({ page }) => {
		await open(page);
		await page.locator('[data-rail] [data-id="a"]').click();
		await page.locator('textarea').last().click();
		await page.keyboard.type(' omega');
		await page.getByRole('button', { name: 'Done' }).click();
		await expect(page.locator('[data-rail]')).toBeVisible();
		// stored by the time the list shows, not just on screen
		const content = await page.evaluate(
			() =>
				new Promise<string>((resolve, reject) => {
					const open = indexedDB.open('notes');
					open.onerror = () => reject(open.error);
					open.onsuccess = () => {
						const get = open.result.transaction('notes').objectStore('notes').get('a');
						get.onsuccess = () => resolve(get.result.content);
					};
				})
		);
		expect(content).toContain('omega');
	});

	test('the ✓ never covers the last line of a whiteboard note', async ({ page }) => {
		await open(page);
		const lines = Array.from({ length: 80 }, (_, i) => `line ${i}`).join('\n');
		await page.evaluate(
			(n) => (window as any).__seed(n, []),
			[{ ...note('w', lines), type: 'whiteboard' }]
		);
		await page.locator('[data-rail] [data-id="w"]').click();
		const body = page.locator('.readonly');
		await body.evaluate((el) => (el.scrollTop = el.scrollHeight));
		const last = await body.evaluate((el) => {
			const r = document.createRange();
			r.selectNodeContents(el);
			return r.getBoundingClientRect().bottom;
		});
		const done = await page.getByRole('button', { name: 'Done' }).boundingBox();
		expect(last).toBeLessThanOrEqual(done!.y);
	});

	test('android back returns to the list and the app stays loaded', async ({ page }) => {
		await open(page);
		await page.locator('[data-rail] [data-id="a"]').click();
		await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
		await page.goBack();
		await expect(page.getByRole('button', { name: 'New note' })).toBeVisible();
		await expect(page.locator('[data-rail] [data-id="a"]')).toBeVisible();
	});

	test('after Done, opening another note and going back lands on the list', async ({ page }) => {
		await open(page);
		await page.evaluate(
			(n) => (window as any).__seed(n, []),
			[note('a', 'alpha'), { ...note('b', 'bravo'), order: 2 }]
		);
		await page.locator('[data-rail] [data-id="a"]').click();
		await page.getByRole('button', { name: 'Done' }).click();
		await expect(page.getByRole('button', { name: 'New note' })).toBeVisible();
		await page.locator('[data-rail] [data-id="b"]').click();
		await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
		await page.goBack();
		await expect(page.getByRole('button', { name: 'New note' })).toBeVisible();
		await expect(page.locator('[data-rail] [data-id="a"]')).toBeVisible();
	});

	test('an edge swipe returns to the list', async ({ page }) => {
		await open(page);
		await page.locator('[data-rail] [data-id="a"]').click();
		await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
		await touchDrag(page, { x: 8, y: 400 }, [{ x: 140, y: 405 }], 10, 0);
		await expect(page.locator('[data-rail]')).toBeVisible();
		await expect(page.getByRole('button', { name: 'New note' })).toBeVisible();
	});
});

test.describe('desktop', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('New note sits beside Search, with no floating button and no Done', async ({ page }) => {
		await open(page);
		const btn = page.getByRole('button', { name: 'New note' });
		await expect(btn).toHaveCount(1);
		const b = (await btn.boundingBox())!;
		const s = (await page.getByRole('searchbox', { name: 'Search notes' }).boundingBox())!;
		expect(Math.abs(b.y + b.height / 2 - (s.y + s.height / 2))).toBeLessThan(4);
		expect(b.x).toBeGreaterThan(s.x + s.width - 1);
		await expect(page.locator('.fab')).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'Done' })).toHaveCount(0);
		await btn.click();
		const ed = page.getByRole('textbox', { name: 'Note', exact: true });
		await expect(ed).toBeFocused();
		await expect(ed).toHaveValue('');
	});
});
