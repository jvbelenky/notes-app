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

const menu = (page: Page) => page.getByRole('button', { name: 'Note menu', exact: true });
const item = (page: Page, name: string) => page.getByRole('menuitem', { name });

test.describe('board share', () => {
	test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

	test('copy all puts a png on the clipboard', async ({ page }, info) => {
		test.skip(info.project.name !== 'desktop');
		await seed(page, [note('w')]);
		await openBoard(page, 'w');
		await menu(page).click();
		await item(page, 'Copy all').click();
		const read = () =>
			page.evaluate(async () => {
				const items = await navigator.clipboard.read();
				const png = items.filter((i) => i.types.includes('image/png'));
				if (!png.length) return null;
				const bytes = new Uint8Array(await (await png[0].getType('image/png')).arrayBuffer());
				return { n: items.length, sig: [...bytes.slice(0, 8)] };
			});
		await expect.poll(read).not.toBeNull();
		const found = (await read())!;
		expect(found.n).toBe(1);
		expect(found.sig).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
	});

	test('empty board says so', async ({ page }, info) => {
		test.skip(info.project.name !== 'desktop');
		await seed(page, [note('w')]);
		await openBoard(page, 'w');
		await page.evaluate(() => {
			const ed = (window as any).__board;
			ed.deleteShapes([...ed.getCurrentPageShapeIds()]);
		});
		await expect.poll(() => shapes(page)).toBe(0);
		await menu(page).click();
		await item(page, 'Copy all').click();
		await expect(toast(page)).toHaveText('Empty board');
	});

	test('share sends a file', async ({ page }, info) => {
		test.skip(info.project.name !== 'desktop');
		await page.addInitScript(() => {
			const w = window as any;
			w.shared = [];
			navigator.canShare = () => true;
			navigator.share = async (d?: ShareData) => {
				w.shared.push({
					n: d?.files?.length,
					name: d?.files?.[0]?.name,
					type: d?.files?.[0]?.type
				});
			};
		});
		await seed(page, [note('w')]);
		await openBoard(page, 'w');
		await menu(page).click();
		await item(page, 'Share').click();
		await expect
			.poll(() => page.evaluate(() => (window as any).shared))
			.toEqual([{ n: 1, name: 'board.png', type: 'image/png' }]);
	});

	test('board menu has no cleanups or find', async ({ page }, info) => {
		test.skip(info.project.name !== 'desktop');
		await seed(page, [note('w')]);
		await openBoard(page, 'w');
		await menu(page).click();
		await expect(item(page, 'Copy all')).toBeVisible();
		await expect(item(page, 'Clean up…')).toHaveCount(0);
		await expect(item(page, 'Find and replace')).toHaveCount(0);
	});
});

test.describe('board share timing', () => {
	test('share uses the picture rendered as the menu opened', async ({ page }, info) => {
		test.skip(info.project.name !== 'desktop');
		await page.addInitScript(() => {
			const w = window as any;
			w.shared = [];
			navigator.canShare = () => true;
			navigator.share = async (d?: ShareData) => {
				w.shared.push({ name: d?.files?.[0]?.name, size: d?.files?.[0]?.size });
			};
		});
		await seed(page, [note('w')]);
		await openBoard(page, 'w');
		await menu(page).click();
		await item(page, 'Share').click();
		await expect.poll(() => page.evaluate(() => (window as any).shared.length)).toBe(1);
		expect(await page.evaluate(() => (window as any).shared[0])).toMatchObject({
			name: 'board.png'
		});
	});

	test('a failed share falls back to text and says so', async ({ page }, info) => {
		test.skip(info.project.name !== 'desktop');
		await page.addInitScript(() => {
			const w = window as any;
			w.shared = [];
			navigator.canShare = () => true;
			navigator.share = async (d?: ShareData) => {
				w.shared.push({ files: d?.files?.length ?? 0, text: d?.text });
				if (d?.files) throw new DOMException('expired', 'NotAllowedError');
			};
		});
		await seed(page, [note('w')]);
		await openBoard(page, 'w');
		await menu(page).click();
		await item(page, 'Share').click();
		await expect(toast(page)).toHaveText('Could not share');
		expect(await page.evaluate(() => (window as any).shared)).toEqual([
			{ files: 1 },
			{ files: 0, text: 'plan' }
		]);
	});
});
