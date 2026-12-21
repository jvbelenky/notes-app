import { expect, test, type Page } from '@playwright/test';

const DAY = 86_400_000;
const T = Date.now();

type Seed = Record<string, unknown>;

const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const h = (text: string) => ({
	type: 'heading',
	attrs: { level: 1 },
	content: [{ type: 'text', text }]
});
const board = (...content: unknown[]) =>
	JSON.stringify({
		board: 1,
		seed: [{ kind: 'text', doc: { type: 'doc', content }, x: 0, y: 0, w: 480 }]
	});

const note = (id: string, content: string): Seed => ({
	id,
	type: 'whiteboard',
	content,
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
	fieldTimes: {}
});

async function open(page: Page, content: string) {
	await page.goto('/');
	await page.locator('[data-rail]').waitFor();
	await page.waitForFunction(() => '__seed' in window);
	await page.evaluate((n) => (window as any).__seed(n, []), [note('w', content)]);
	await page.locator('[data-rail] [data-id="w"]').click();
	await expect(page.locator('[data-board] .tl-container')).toBeVisible({ timeout: 15_000 });
	await expect
		.poll(() => page.evaluate(() => (window as any).__board?.getCurrentPageShapes().length ?? 0))
		.toBe(1);
}

/** Clicks the single card's middle to select it. */
async function select(page: Page) {
	const at = await page.evaluate(() => {
		const ed = (window as any).__board;
		const s = ed.getCurrentPageShapes()[0];
		const b = ed.getShapePageBounds(s.id);
		return ed.pageToScreen({ x: b.x + 40, y: b.y + 6 }) as { x: number; y: number };
	});
	await page.mouse.click(at.x, at.y);
	await expect
		.poll(() => page.evaluate(() => (window as any).__board.getSelectedShapeIds().length))
		.toBe(1);
}

const cards = (page: Page) =>
	page.evaluate(() => {
		const ed = (window as any).__board;
		return ed.getCurrentPageShapes().map((s: any) => {
			const b = ed.getShapePageBounds(s.id);
			const text = ed
				.getShape(s.id)
				.props.richText.content.map((n: any) => (n.content ?? []).map((t: any) => t.text).join(''))
				.join('\n');
			return { type: s.type, text, x: b.x, y: b.y };
		});
	});

const scissors = (page: Page) => page.getByRole('button', { name: 'Split card' });

test('scissors split a card into a grid', async ({ page }) => {
	await open(page, board(h('A'), p('a'), h('B'), p('b'), h('C')));
	await select(page);
	await scissors(page).click();
	await expect.poll(async () => (await cards(page)).length).toBe(3);
	const got = (await cards(page)).sort((a, b) => a.text.localeCompare(b.text));
	expect(got.map((c) => c.type)).toEqual(['text', 'text', 'text']);
	expect(got.map((c) => c.text[0])).toEqual(['A', 'B', 'C']);
	expect(got[1].x).toBeGreaterThan(got[0].x);
	expect(got[0].y).toBe(got[1].y);
	expect(got[2].y).toBeGreaterThan(got[0].y);
	expect(await page.evaluate(() => (window as any).__board.getSelectedShapeIds().length)).toBe(3);
	await expect(scissors(page)).toHaveCount(0);
});

test('one undo brings the card back', async ({ page }) => {
	await open(page, board(h('A'), p('a'), h('B'), p('b')));
	await select(page);
	await scissors(page).click();
	await expect.poll(async () => (await cards(page)).length).toBe(2);
	await page.keyboard.press('Control+z');
	await expect.poll(async () => (await cards(page)).length).toBe(1);
	expect((await cards(page))[0].text).toBe('A\na\nB\nb');
});

test('no scissors for one line', async ({ page }) => {
	await open(page, board(p('just one')));
	await select(page);
	await expect(scissors(page)).toHaveCount(0);
});
