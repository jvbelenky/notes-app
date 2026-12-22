import { expect, test, type Page } from '@playwright/test';
import { touchDrag } from './touch';

const DAY = 86_400_000;
const T = Date.now();

const card = (text: string, x = 0, y = 0) => ({
	kind: 'text',
	doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
	x,
	y,
	w: 480
});

const board = {
	id: 'w',
	type: 'whiteboard',
	content: JSON.stringify({ board: 1, seed: [card('plan')] }),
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
};

const row = (page: Page) => page.locator('[data-rail] [data-id="w"]');
const canvas = (page: Page) => page.locator('[data-board] .tl-container');
const count = (page: Page) =>
	page.evaluate(() => (window as any).__board?.getCurrentPageShapes().length ?? -1);

async function openBoard(page: Page) {
	await page.goto('/');
	await page.locator('[data-rail]').waitFor();
	await page.waitForFunction(() => '__seed' in window);
	await page.evaluate((n) => (window as any).__seed([n], []), board);
	await reopen(page);
}

async function reopen(page: Page) {
	await row(page).click();
	await expect(canvas(page)).toBeVisible({ timeout: 15_000 });
	await expect.poll(() => count(page)).toBeGreaterThan(0);
}

test.describe('phone', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone'));

	test('edge swipe goes back from a board and draws nothing', async ({ page }) => {
		await openBoard(page);
		const before = await count(page);
		await page.evaluate(() => (window as any).__board.setCurrentTool('draw'));
		await touchDrag(page, { x: 4, y: 300 }, [{ x: 140, y: 300 }], 10, 0);
		await expect(page.locator('[data-rail]')).toBeVisible();
		await reopen(page);
		expect(await count(page)).toBe(before);
	});

	test('a stroke away from the edge draws', async ({ page }) => {
		await openBoard(page);
		const before = await count(page);
		await page.evaluate(() => (window as any).__board.setCurrentTool('draw'));
		await touchDrag(page, { x: 60, y: 300 }, [{ x: 200, y: 340 }], 10, 0);
		await expect.poll(() => count(page)).toBe(before + 1);
		await expect(canvas(page)).toBeVisible();
	});

	test('done right after a drag keeps the move', async ({ page }) => {
		await openBoard(page);
		const at = () =>
			page.evaluate(() => {
				const s = (window as any).__board.getCurrentPageShapes()[0];
				return Math.round(s.x);
			});
		const x0 = await at();
		const c = await page.evaluate(() => {
			const ed = (window as any).__board;
			const s = ed.getCurrentPageShapes()[0];
			const b = ed.getShapePageBounds(s.id);
			return ed.pageToScreen({ x: b.x + b.w / 2, y: b.y + b.h / 2 }) as { x: number; y: number };
		});
		await touchDrag(page, c, [{ x: c.x + 60, y: c.y + 40 }], 6, 0);
		// no wait: ✓ must flush before the 500 ms save debounce
		const x1 = await at();
		expect(x1).not.toBe(x0);
		await page.getByRole('button', { name: 'Done' }).click();
		await expect(page.locator('[data-rail]')).toBeVisible();
		await reopen(page);
		expect(await at()).toBe(x1);
	});

	test('triage: done is clear of the toolbar and its extras row', async ({ page }) => {
		await page.goto('/');
		await page.locator('[data-tabbar]').waitFor();
		await page.waitForFunction(() => '__seed' in window);
		await page.evaluate((n) => (window as any).__seed([n], []), {
			...board,
			triage: 'new',
			editedAt: T - 10 * 3_600_000
		});
		await page.locator('[data-tabbar]').getByRole('button', { name: 'Triage' }).click();
		await page.locator('.tri-card.front').click();
		await expect(page.locator('[data-triage-editor] .tl-container')).toBeVisible({
			timeout: 15_000
		});
		await expect.poll(() => count(page)).toBeGreaterThan(0);
		await page.evaluate(() => {
			const e = (window as any).__board;
			e.select(e.getCurrentPageShapes()[0].id);
		});
		await page.waitForTimeout(400);
		await page.screenshot({
			path: '/home/jvbelenky/notes-app/.superpowers/sdd/2026-12-18-whiteboard/screens/task9-triage-phone.png'
		});
		const f = (await page.locator('.te-done').boundingBox())!;
		const tb = (await page.locator('[data-triage-editor] .tlui-main-toolbar').boundingBox())!;
		expect(f.y + f.height, 'above the toolbar and its extras').toBeLessThanOrEqual(tb.y);
	});

	test('android back from a board goes to the list', async ({ page }) => {
		await openBoard(page);
		await page.goBack();
		await expect(page.locator('[data-rail]')).toBeVisible();
		await expect(canvas(page)).toBeHidden();
	});

	test('the page never scrolls or zooms under a pinch', async ({ page }) => {
		await openBoard(page);
		const s = await page.locator('[data-board]').evaluate((el) => {
			const c = getComputedStyle(el);
			return [c.touchAction, c.overscrollBehaviorX, c.overscrollBehaviorY];
		});
		expect(s).toEqual(['none', 'none', 'none']);
	});
});

test('the desktop has no floating button over a board', async ({ page }, info) => {
	test.skip(info.project.name !== 'desktop');
	await openBoard(page);
	await expect(page.locator('.fab')).toHaveCount(0);
});

test('floating button is clear of the watermark and toolbar on a board', async ({ page }, info) => {
	test.skip(info.project.name !== 'phone');
	await openBoard(page);
	const fab = page.getByRole('button', { name: 'Done' });
	await expect(fab).toBeVisible();
	// tldraw's real classes: the bottom toolbar and the watermark (see tldraw's Watermark.tsx)
	const watermark = page.locator('[data-board] [class*="tl-watermark"]');
	const toolbar = page.locator('[data-board] .tlui-main-toolbar');
	await expect(toolbar).toBeVisible();
	// the dev build shows the watermark: it is there to be cleared
	await expect(watermark).toHaveCount(1);
	// the inset is measured once the board is up and settles after layout
	await page.waitForTimeout(300);
	const f = (await fab.boundingBox())!;
	const wm = (await watermark.boundingBox())!;
	const tb = (await toolbar.boundingBox())!;
	const hit = (a: typeof f, b: typeof f) =>
		a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
	expect(hit(f, wm), 'watermark').toBe(false);
	expect(hit(f, tb), 'toolbar').toBe(false);
	// above them all, not just beside
	expect(f.y + f.height, 'above the chrome').toBeLessThanOrEqual(Math.min(wm.y, tb.y));
});
