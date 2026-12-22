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

const idbNote = (page: Page, id: string) =>
	page.evaluate(
		(id) =>
			new Promise<{ tags: string[]; content: string }>((resolve) => {
				const open = indexedDB.open('notes');
				open.onsuccess = () => {
					const get = open.result.transaction('notes').objectStore('notes').get(id);
					get.onsuccess = () => resolve(get.result);
				};
			}),
		id
	);

test("keys outside a board are not the board's", async ({ page }, info) => {
	test.skip(info.project.name !== 'desktop');
	await seed(page, [note('w')], [tag('proj')]);
	await openBoard(page, 'w');
	const x = () => page.evaluate(() => (window as any).__board.getCurrentPageShapes()[0].x);
	const x0 = await x();
	// a board change tldraw could undo
	const c = await centre(page);
	await page.mouse.move(c.x, c.y);
	await page.mouse.down();
	await page.mouse.move(c.x + 60, c.y + 40, { steps: 6 });
	await page.mouse.move(c.x + 120, c.y + 80, { steps: 6 });
	await page.mouse.up();
	await expect.poll(x).not.toBe(x0);
	const moved = await x();
	// an organising change the app could undo
	await page.getByRole('button', { name: 'Note tags' }).click();
	await page.getByRole('menuitemcheckbox', { name: 'proj' }).click();
	await page.keyboard.press('Escape');
	await expect.poll(async () => (await idbNote(page, 'w')).tags).toEqual(['proj']);

	await page.getByRole('button', { name: 'Note tags' }).focus();
	await page.keyboard.press('Control+z');
	await expect.poll(async () => (await idbNote(page, 'w')).tags).toEqual([]);
	await page.waitForTimeout(300);
	expect(await x()).toBe(moved);

	// a click on the meta line, outside the canvas, then Delete: the selected shape stays
	await page.mouse.click(c.x + 120, c.y + 80);
	await expect
		.poll(() => page.evaluate(() => (window as any).__board.getSelectedShapeIds().length))
		.toBe(1);
	await page.locator('[data-main] [data-title]').click();
	await page.locator('[data-main] [data-title]').blur();
	await page.mouse.click(
		...(await page
			.locator('[data-main] .bar')
			.first()
			.boundingBox()
			.then((b) => [b!.x + b!.width / 2, b!.y + b!.height / 2] as [number, number]))
	);
	await page.keyboard.press('Delete');
	await page.keyboard.press('r');
	await page.waitForTimeout(300);
	expect(await shapes(page)).toBe(1);
	expect(await page.evaluate(() => (window as any).__board.getCurrentToolId())).toBe('select');
});

test('with a mouse there is no undo bar or main menu; touch keeps undo', async ({ page }, info) => {
	await seed(page, [note('w')]);
	await openBoard(page, 'w');
	await expect(page.locator('.tlui-main-toolbar')).toBeVisible();
	await expect(page.locator('.tlui-main-menu, [data-testid="main-menu.button"]')).toHaveCount(0);
	const undo = page.locator('[data-board]').getByRole('button', { name: /^Undo/ });
	if (info.project.name === 'desktop') {
		await expect(undo).toHaveCount(0);
		await expect(page.locator('.tlui-menu-zone')).toHaveCount(0);
	} else await expect(undo).toBeVisible();
});

test('the canvas starts a little below the title and meta', async ({ page }, info) => {
	test.skip(info.project.name !== 'desktop');
	await seed(page, [note('w')]);
	await openBoard(page, 'w');
	const stage = await page.locator('[data-board]').boundingBox();
	const meta = await page
		.getByText(/Stream/)
		.first()
		.boundingBox();
	expect(stage!.y - (meta!.y + meta!.height)).toBeGreaterThanOrEqual(12);
});

test('a pasted link stays text and nothing leaves the app', async ({ page }) => {
	const elsewhere: string[] = [];
	page.on('request', (r) => {
		const u = new URL(r.url());
		if (/^https?:$/.test(u.protocol) && u.hostname !== 'localhost') elsewhere.push(r.url());
	});
	await seed(page, [note('w')]);
	await openBoard(page, 'w');
	await page.evaluate(async () => {
		const ed = (window as any).__board;
		await ed.putExternalContent({
			type: 'url',
			url: 'https://example.com/page',
			point: { x: 0, y: 300 }
		});
	});
	await expect.poll(() => shapes(page)).toBe(2);
	const types = await page.evaluate(() =>
		(window as any).__board.getCurrentPageShapes().map((s: any) => s.type)
	);
	expect(types).toEqual(['text', 'text']);
	await expect(canvas(page)).toContainText('https://example.com/page');
	await page.waitForTimeout(500);
	expect(elsewhere).toEqual([]);
});

test('a synced board with remote images loads nothing from elsewhere', async ({ page }) => {
	const elsewhere: string[] = [];
	page.on('request', (r) => {
		const u = new URL(r.url());
		if (/^https?:$/.test(u.protocol) && u.hostname !== 'localhost') elsewhere.push(r.url());
	});
	const rec = (r: Record<string, unknown>) => r;
	const store = {
		'document:document': rec({
			id: 'document:document',
			typeName: 'document',
			gridSize: 10,
			name: '',
			meta: {}
		}),
		'page:page': rec({ id: 'page:page', typeName: 'page', name: 'Page 1', index: 'a1', meta: {} }),
		'asset:r': rec({
			id: 'asset:r',
			typeName: 'asset',
			type: 'image',
			meta: {},
			props: {
				name: 'x',
				src: 'https://example.com/x.png',
				w: 100,
				h: 100,
				mimeType: 'image/png',
				isAnimated: false
			}
		}),
		'shape:i': rec({
			id: 'shape:i',
			typeName: 'shape',
			type: 'image',
			x: 0,
			y: 0,
			rotation: 0,
			index: 'a1',
			parentId: 'page:page',
			isLocked: false,
			opacity: 1,
			meta: {},
			props: {
				w: 100,
				h: 100,
				assetId: 'asset:r',
				playing: true,
				url: '',
				crop: null,
				flipX: false,
				flipY: false,
				altText: ''
			}
		}),
		'shape:e': rec({
			id: 'shape:e',
			typeName: 'shape',
			type: 'embed',
			x: 200,
			y: 0,
			rotation: 0,
			index: 'a2',
			parentId: 'page:page',
			isLocked: false,
			opacity: 1,
			meta: {},
			props: { w: 300, h: 200, url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }
		})
	};
	const content = JSON.stringify({
		board: 1,
		doc: {
			store,
			schema: {
				schemaVersion: 2,
				sequences: {
					'com.tldraw.store': 5,
					'com.tldraw.asset': 1,
					'com.tldraw.asset.image': 6,
					'com.tldraw.document': 2,
					'com.tldraw.page': 1,
					'com.tldraw.shape': 4,
					'com.tldraw.shape.image': 7,
					'com.tldraw.shape.embed': 4
				}
			}
		}
	});
	await seed(page, [note('w', { content })]);
	await row(page, 'w').click();
	await expect(canvas(page)).toBeVisible({ timeout: 15_000 });
	await page.waitForTimeout(1500);
	expect(elsewhere).toEqual([]);
	await expect(page.locator('[data-board] iframe')).toHaveCount(0);
	// shown, not rewritten
	expect((await idbNote(page, 'w')).content).toBe(content);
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

const tagIt = async (page: Page, name: string) => {
	await page.getByRole('button', { name: 'Note tags' }).click();
	await page.getByRole('menuitemcheckbox', { name }).click();
	await page.keyboard.press('Escape');
};
const richDoc = JSON.stringify({
	type: 'doc',
	content: [{ type: 'paragraph', content: [{ type: 'text', text: 'words' }] }]
});

test('Ctrl+Z right after switching to a board undoes only the switch', async ({ page }, info) => {
	test.skip(info.project.name !== 'desktop');
	await seed(page, [note('r', { type: 'rich', content: richDoc })], [tag('proj')]);
	await row(page, 'r').click();
	await tagIt(page, 'proj');
	await expect.poll(async () => (await idbNote(page, 'r')).tags).toEqual(['proj']);
	await page.getByRole('button', { name: 'Board', exact: true }).click();
	await expect(canvas(page)).toBeVisible({ timeout: 15_000 });
	await expect.poll(() => shapes(page)).toBe(1);
	await expect(page.locator('[data-board]')).toContainText('words');
	await page.keyboard.press('Control+z');
	await expect(page.locator('[data-editor][contenteditable="true"]')).toHaveText('words');
	await page.waitForTimeout(300);
	const r = (await idbNote(page, 'r')) as unknown as { type: string; tags: string[] };
	expect(r.type).toBe('rich');
	expect(r.tags).toEqual(['proj']);
});

test("Ctrl+Z in the list after opening a converted board is only the app's", async ({
	page
}, info) => {
	test.skip(info.project.name !== 'desktop');
	await seed(
		page,
		[
			note('p', { type: 'plain', content: 'hello', order: 2 }),
			note('q', { type: 'plain', content: 'other' })
		],
		[tag('proj')]
	);
	await row(page, 'p').click();
	await page.getByRole('button', { name: 'Board', exact: true }).click();
	await expect(canvas(page)).toBeVisible({ timeout: 15_000 });
	await row(page, 'q').click();
	await tagIt(page, 'proj');
	await expect.poll(async () => (await idbNote(page, 'q')).tags).toEqual(['proj']);
	await row(page, 'p').click();
	await expect(canvas(page)).toBeVisible({ timeout: 15_000 });
	await expect.poll(() => shapes(page)).toBe(1);
	await row(page, 'p').focus();
	await page.keyboard.press('Control+z');
	await expect.poll(async () => (await idbNote(page, 'q')).tags).toEqual([]);
	await page.waitForTimeout(500);
	expect(((await idbNote(page, 'p')) as unknown as { type: string }).type).toBe('whiteboard');
	await expect(canvas(page)).toBeVisible();
});

test('Ctrl+Y redoes on a board', async ({ page }, info) => {
	test.skip(info.project.name !== 'desktop');
	await seed(page, [note('w')]);
	await openBoard(page, 'w');
	const x = () => page.evaluate(() => (window as any).__board.getCurrentPageShapes()[0].x);
	const x0 = await x();
	const c = await centre(page);
	await page.mouse.move(c.x, c.y);
	await page.mouse.down();
	await page.mouse.move(c.x + 60, c.y + 40, { steps: 6 });
	await page.mouse.move(c.x + 120, c.y + 80, { steps: 6 });
	await page.mouse.up();
	await expect.poll(x).not.toBe(x0);
	const moved = await x();
	await page.keyboard.press('Control+z');
	await expect.poll(x).toBe(x0);
	await page.keyboard.press('Control+y');
	await expect.poll(x).toBe(moved);
});
