import { expect, test, type Page } from '@playwright/test';

const DAY = 86_400_000;
const T = Date.now();

type Seed = Record<string, unknown>;

const card = (text: string) => ({
	kind: 'text',
	doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
	x: 0,
	y: 0,
	w: 480
});
const boardSeed = (text: string) => JSON.stringify({ board: 1, seed: [card(text)] });

const note = (id: string, over: Seed = {}): Seed => ({
	id,
	type: 'whiteboard',
	content: boardSeed('plan'),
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

const tag = (id: string): Seed => ({
	id,
	name: id,
	color: 'blue',
	parent: null,
	group: false,
	order: 0,
	x: null,
	y: null
});

async function seed(page: Page, notes: Seed[], tags: Seed[] = []) {
	await page.goto('/');
	await page.locator('[data-rail]').waitFor();
	await page.waitForFunction(() => '__seed' in window);
	await page.evaluate(([n, t]) => (window as any).__seed(n, t), [notes, tags] as const);
}

const row = (page: Page, id: string) => page.locator(`[data-rail] [data-id="${id}"]`);
const canvas = (page: Page) => page.locator('[data-board] .tl-container');
const shapes = (page: Page) =>
	page.evaluate(() => (window as any).__board?.getCurrentPageShapes().length ?? -1);
const toast = (page: Page) => page.getByRole('status');

async function openBoard(page: Page, id: string) {
	await row(page, id).click();
	await expect(canvas(page)).toBeVisible({ timeout: 15_000 });
	await expect.poll(() => shapes(page)).toBeGreaterThan(0);
}

/** Picks the toolbar's rectangle tool, from its overflow when the toolbar is narrow. */
async function rectangleTool(page: Page) {
	const tools = page.getByRole('toolbar', { name: 'Tools' });
	const rect = page.getByRole('button', { name: /^Rectangle/ });
	if (!(await rect.isVisible())) await tools.getByRole('button', { name: 'More' }).click();
	await rect.click();
}

/** The screen centre of a shape. */
const centre = (page: Page, i = 0) =>
	page.evaluate((i) => {
		const ed = (window as any).__board;
		const s = ed.getCurrentPageShapes()[i];
		const b = ed.getShapePageBounds(s.id);
		return ed.pageToScreen({ x: b.x + b.w / 2, y: b.y + b.h / 2 }) as { x: number; y: number };
	}, i);

test('board opens and persists', async ({ page }) => {
	await seed(page, [note('w')]);
	await openBoard(page, 'w');
	await expect(canvas(page)).toContainText('plan');
	await rectangleTool(page);
	const box = (await canvas(page).boundingBox())!;
	const x = box.x + box.width / 2 - 40;
	const y = box.y + box.height - 220;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + 60, y + 50, { steps: 5 });
	await page.mouse.move(x + 90, y + 70, { steps: 5 });
	await page.mouse.up();
	await expect.poll(() => shapes(page)).toBe(2);
	// the save waits 500 ms for quiet, then the app's own save
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					new Promise<string>((resolve) => {
						const open = indexedDB.open('notes');
						open.onsuccess = () => {
							const get = open.result.transaction('notes').objectStore('notes').get('w');
							get.onsuccess = () => resolve(get.result?.content ?? '');
						};
					})
			)
		)
		.toContain('"geo"');
	await page.reload();
	// the phone comes back on the note; the desktop may come back on the list
	await expect(canvas(page).or(row(page, 'w')).filter({ visible: true }).first()).toBeVisible({
		timeout: 15_000
	});
	if (!(await canvas(page).isVisible())) await row(page, 'w').click();
	await expect(canvas(page)).toBeVisible({ timeout: 15_000 });
	await expect.poll(() => shapes(page)).toBe(2);
});

test('title and meta sit above the canvas', async ({ page }) => {
	await seed(page, [note('w', { title: 'Plans' })]);
	await openBoard(page, 'w');
	const title = (await page.locator('[data-main] [data-title]').boundingBox())!;
	const tl = (await canvas(page).boundingBox())!;
	expect(title.y + title.height).toBeLessThanOrEqual(tl.y);
});

test('keys inside a board', async ({ page }, info) => {
	test.skip(info.project.name !== 'desktop');
	await seed(page, [note('w')], [tag('proj')]);
	await openBoard(page, 'w');
	await page.getByRole('button', { name: 'Note tags' }).click();
	await page.getByRole('menuitemcheckbox', { name: 'proj' }).click();
	await page.keyboard.press('Escape');
	const tags = () =>
		page.evaluate(
			() =>
				new Promise<string[]>((resolve) => {
					const open = indexedDB.open('notes');
					open.onsuccess = () => {
						const get = open.result.transaction('notes').objectStore('notes').get('w');
						get.onsuccess = () => resolve(get.result?.tags ?? []);
					};
				})
		);
	await expect.poll(tags).toEqual(['proj']);

	const x0 = await page.evaluate(() => (window as any).__board.getCurrentPageShapes()[0].x);
	const c = await centre(page);
	await page.mouse.move(c.x, c.y);
	await page.mouse.down();
	await page.mouse.move(c.x + 60, c.y + 40, { steps: 6 });
	await page.mouse.move(c.x + 120, c.y + 80, { steps: 6 });
	await page.mouse.up();
	const x = () => page.evaluate(() => (window as any).__board.getCurrentPageShapes()[0].x);
	await expect.poll(x).not.toBe(x0);
	await page.keyboard.press('Control+z');
	await expect.poll(x).toBe(x0);
	expect(await tags()).toEqual(['proj']);

	// the shape is selected: Ctrl+D is the app's, not tldraw's duplicate
	await page.mouse.click(c.x, c.y);
	await expect
		.poll(() => page.evaluate(() => (window as any).__board.getSelectedShapeIds().length))
		.toBe(1);
	await page.keyboard.press('Control+d');
	await expect(toast(page)).toBeVisible();
	await toast(page).getByRole('button', { name: 'Undo' }).click();
	if (!(await canvas(page).isVisible())) await row(page, 'w').click();
	await expect(canvas(page)).toBeVisible({ timeout: 15_000 });
	await expect.poll(() => shapes(page)).toBe(1);

	const c2 = await centre(page);
	await page.mouse.click(c2.x, c2.y);
	await expect
		.poll(() => page.evaluate(() => (window as any).__board.getSelectedShapeIds().length))
		.toBe(1);
	await page.keyboard.press('Delete');
	await expect.poll(() => shapes(page)).toBe(0);
	await expect(canvas(page)).toBeVisible();
	await expect(row(page, 'w')).toBeVisible();
	await rectangleTool(page);
	const box = (await canvas(page).boundingBox())!;
	await page.mouse.move(box.x + 300, box.y + 200);
	await page.mouse.down();
	await page.mouse.move(box.x + 400, box.y + 280, { steps: 6 });
	await page.mouse.up();
	await expect.poll(() => shapes(page)).toBe(1);
});

test('rich note never loads tldraw', async ({ page }) => {
	const urls: string[] = [];
	page.on('request', (r) => urls.push(r.url()));
	const rich = JSON.stringify({
		type: 'doc',
		content: [{ type: 'paragraph', content: [{ type: 'text', text: 'words' }] }]
	});
	await seed(page, [note('r', { type: 'rich', content: rich })]);
	await row(page, 'r').click();
	const ed = page.locator('[data-editor][contenteditable="true"]');
	await expect(ed).toHaveText('words');
	await ed.click();
	await page.keyboard.type(' more');
	await expect(ed).toHaveText('words more');
	expect(
		urls.filter((u) => /board\/editor|tldraw|\/deps\/react(-dom)?(_[a-z]+)?\.js/.test(u))
	).toEqual([]);
});
