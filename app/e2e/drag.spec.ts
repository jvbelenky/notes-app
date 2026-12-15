import { expect, test, type Locator, type Page } from '@playwright/test';
import { longPress, touchDrag } from './touch';

const DAY = 86_400_000;
const T = Date.now();

type Seed = Record<string, unknown>;

const note = (id: string, over: Seed = {}): Seed => ({
	id,
	type: 'plain',
	content: id,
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

const tag = (id: string, over: Seed = {}): Seed => ({
	id,
	name: id,
	color: 'blue',
	parent: null,
	group: false,
	order: 0,
	x: null,
	y: null,
	...over
});

async function seed(page: Page, notes: Seed[], tags: Seed[] = []) {
	await page.goto('/');
	await page.locator('[data-rail]').waitFor();
	await page.waitForFunction(() => '__seed' in window);
	await page.evaluate(([n, t]) => (window as any).__seed(n, t), [notes, tags]);
}

const rail = (page: Page) => page.locator('[data-rail]');
const row = (page: Page, id: string) => rail(page).locator(`[data-id="${id}"]`);
/** The note ids shown directly inside a project's (or Stream's) blob, in order. */
const inBlob = (page: Page, sel: string) =>
	rail(page)
		.locator(`.blob:has(> ${sel}) > [data-id]`)
		.evaluateAll((els) => els.map((e) => e.getAttribute('data-id')));
const header = (page: Page, id: string) => rail(page).locator(`[data-tag="${id}"]`);
const stream = (page: Page) => rail(page).locator('[data-stream]');
const archiveTab = (page: Page) => page.locator('[data-archive-tab]');
const zone = (page: Page) => page.locator('[data-tagzone]');
const space = (page: Page) => page.locator('[data-tagspace]');

async function projects(page: Page, open: string[]) {
	await page.getByRole('button', { name: 'Projects', exact: true }).click();
	for (const id of open) await (id === 'stream' ? stream(page) : header(page, id)).click();
}

async function mid(l: Locator, fy = 0.5) {
	const b = (await l.boundingBox())!;
	return { x: b.x + b.width / 2, y: b.y + b.height * fy };
}

/** Mouse drag in small steps, so HTML drag and drop sees every target on the way. */
async function mouseDrag(
	page: Page,
	from: Locator,
	to: Locator | { x: number; y: number },
	fy = 0.5
) {
	const a = await mid(from);
	await page.mouse.move(a.x, a.y);
	await page.mouse.down();
	await page.mouse.move(a.x + 4, a.y + 4, { steps: 2 });
	await page.waitForTimeout(50);
	const b = 'x' in to ? to : await mid(to, fy);
	await page.mouse.move(b.x, b.y, { steps: 12 });
	await page.waitForTimeout(50);
	await page.mouse.move(b.x, b.y + 1);
	await page.mouse.up();
}

test.describe('drag and drop, desktop', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('dragging a row between two rows in a project reorders it, and the order sticks', async ({
		page
	}) => {
		await seed(
			page,
			[
				note('a', { tags: ['work'], order: 3 }),
				note('b', { tags: ['work'], order: 2 }),
				note('c', { tags: ['work'], order: 1 })
			],
			[tag('work')]
		);
		await projects(page, ['work']);
		await expect.poll(() => inBlob(page, '[data-tag="work"]')).toEqual(['a', 'b', 'c']);
		await mouseDrag(page, row(page, 'c'), row(page, 'b'), 0.2);
		await expect.poll(() => inBlob(page, '[data-tag="work"]')).toEqual(['a', 'c', 'b']);
		await expect(page.locator('.toast')).toContainText('Moved');
		await page.waitForTimeout(400);
		await page.reload();
		await rail(page).waitFor();
		await expect.poll(() => inBlob(page, '[data-tag="work"]')).toEqual(['a', 'c', 'b']);
	});

	test('dropping on a project tags the note, keeping its other tags; on Stream it is untagged', async ({
		page
	}) => {
		await seed(
			page,
			[note('a', { tags: ['home'] }), note('s')],
			[tag('work'), tag('home', { color: 'green' })]
		);
		await projects(page, ['stream', 'work', 'home']);
		await mouseDrag(page, row(page, 'a'), header(page, 'work'));
		await expect.poll(() => inBlob(page, '[data-tag="work"]')).toEqual(['a']);
		await expect.poll(() => inBlob(page, '[data-tag="home"]')).toEqual(['a']);
		await mouseDrag(page, row(page, 'a').first(), stream(page));
		await expect.poll(() => inBlob(page, '[data-stream]')).toEqual(['a', 's']);
		await expect.poll(() => inBlob(page, '[data-tag="work"]')).toEqual([]);
	});

	test('a row from another project dropped on its rows files it into that project', async ({
		page
	}) => {
		await seed(
			page,
			[note('a', { tags: ['work'] }), note('h', { tags: ['home'] })],
			[tag('work'), tag('home', { color: 'green' })]
		);
		await projects(page, ['work', 'home']);
		await mouseDrag(page, row(page, 'a'), row(page, 'h'));
		await expect
			.poll(async () => (await inBlob(page, '[data-tag="home"]')).sort())
			.toEqual(['a', 'h']);
		await expect.poll(() => inBlob(page, '[data-tag="work"]')).toEqual(['a']);
	});

	test('Recent has no reordering', async ({ page }) => {
		await seed(page, [note('a', { editedAt: T - 1000 }), note('b', { editedAt: T - 2000 })]);
		await mouseDrag(page, row(page, 'b'), row(page, 'a'), 0.2);
		await expect(row(page, 'a')).not.toHaveClass(/drop-/);
		await expect(page.locator('.toast')).toHaveCount(0);
	});

	test('dropping on Archive archives the note, with Undo', async ({ page }) => {
		await seed(page, [note('a'), note('b')]);
		await mouseDrag(page, row(page, 'a'), archiveTab(page));
		await expect(row(page, 'a')).toHaveCount(0);
		await expect(page.locator('.toast')).toContainText('Archived');
		await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
		await expect(row(page, 'a')).toHaveCount(1);
	});

	test('while dragging, the Tag zone sits over the list; dropping there opens the bubbles', async ({
		page
	}) => {
		await seed(page, [note('a')], [tag('lab')]);
		const a = await mid(row(page, 'a'));
		await page.mouse.move(a.x, a.y);
		await page.mouse.down();
		await page.mouse.move(a.x + 4, a.y + 10, { steps: 3 });
		await expect(zone(page)).toBeVisible();
		await expect(zone(page)).toHaveText('Tag');
		const z = (await zone(page).boundingBox())!;
		const r = (await rail(page).boundingBox())!;
		expect(z.x).toBeGreaterThanOrEqual(r.x);
		expect(z.x + z.width).toBeLessThanOrEqual(r.x + r.width);
		// right over its label: the icon and label never take the drag from the zone
		const at = { x: z.x + z.width / 2, y: z.y + z.height / 2 };
		expect(
			await page.evaluate(
				({ x, y }) => document.elementFromPoint(x, y)?.hasAttribute('data-tagzone'),
				at
			)
		).toBe(true);
		await page.mouse.move(at.x, at.y, { steps: 10 });
		await expect(zone(page)).toHaveClass(/hot/);
		// Chromium answers a drop with the operation from the previous dragover
		await page.mouse.move(at.x + 1, at.y);
		await page.mouse.up();
		await expect(space(page)).toBeVisible();
		await expect(zone(page)).toHaveCount(0);
		await page.locator('[data-bub="lab"]').click({ force: true });
		await expect(page.locator('[data-bub="lab"]')).toHaveClass(/on/);
	});

	test('click and hold a row opens the bubbles; the note does not open', async ({ page }) => {
		await seed(page, [note('a'), note('b', { editedAt: T })]);
		await row(page, 'b').click();
		const a = await mid(row(page, 'a'));
		await page.mouse.move(a.x, a.y);
		await page.mouse.down();
		await page.waitForTimeout(550);
		await expect(space(page)).toBeVisible();
		await page.mouse.up();
		await expect(row(page, 'a')).not.toHaveAttribute('aria-current', 'true');
	});

	test('dragging near the bottom of the list scrolls it', async ({ page }) => {
		await seed(
			page,
			Array.from({ length: 40 }, (_, i) => note('n' + i, { editedAt: T - i * 1000 }))
		);
		const list = rail(page).locator('.list');
		const a = await mid(row(page, 'n0'));
		await page.mouse.move(a.x, a.y);
		await page.mouse.down();
		await page.mouse.move(a.x, a.y + 20, { steps: 3 });
		const bottom = await page.evaluate(() =>
			Math.min(
				document.querySelector('[data-rail] .list')!.getBoundingClientRect().bottom,
				document.querySelector('[data-tabbar]')!.getBoundingClientRect().top
			)
		);
		await page.mouse.move(a.x, bottom - 10, { steps: 10 });
		for (let i = 0; i < 10; i++) {
			await page.mouse.move(a.x + (i % 2), bottom - 10);
			await page.waitForTimeout(30);
		}
		await page.mouse.up();
		expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	});
});

const tagIds = (page: Page) =>
	rail(page)
		.locator('[data-tag]')
		.evaluateAll((els) => els.map((e) => e.getAttribute('data-tag')));
const tagName = (page: Page, id: string) => header(page, id).locator('.pname');

test.describe('projects in the list, desktop', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('dragging a project among its siblings reorders it, and the order sticks', async ({
		page
	}) => {
		await seed(page, [], [tag('a', { order: 0 }), tag('b', { order: 1 }), tag('c', { order: 2 })]);
		await projects(page, []);
		await expect.poll(() => tagIds(page)).toEqual(['a', 'b', 'c']);
		await mouseDrag(page, header(page, 'c'), header(page, 'a'), 0.2);
		await expect.poll(() => tagIds(page)).toEqual(['c', 'a', 'b']);
		await expect(page.locator('.toast')).toContainText('Moved');
		await page.waitForTimeout(400);
		await page.reload();
		await rail(page).waitFor();
		await expect.poll(() => tagIds(page)).toEqual(['c', 'a', 'b']);
	});

	test('a project dropped on a group header is filed into the group', async ({ page }) => {
		await seed(
			page,
			[],
			[
				tag('g', { group: true, color: 'green', order: 0 }),
				tag('k', { parent: 'g', order: 0 }),
				tag('p', { order: 1 })
			]
		);
		await projects(page, []);
		await mouseDrag(page, header(page, 'p'), header(page, 'g'));
		await expect(rail(page).locator('.blob:has(> [data-tag="g"]) [data-tag="p"]')).toBeVisible();
		await expect.poll(() => tagIds(page)).toEqual(['g', 'k', 'p']);
	});

	test('dropping a project into its own parent does nothing', async ({ page }) => {
		await seed(
			page,
			[],
			[
				tag('g', { group: true, order: 0 }),
				tag('k', { parent: 'g', order: 0 }),
				tag('m', { parent: 'g', order: 1 })
			]
		);
		await projects(page, ['g']);
		await expect.poll(() => tagIds(page)).toEqual(['g', 'k', 'm']);
		await mouseDrag(page, header(page, 'k'), header(page, 'g'));
		await page.waitForTimeout(200);
		await expect(page.locator('.toast')).toHaveCount(0);
		await expect.poll(() => tagIds(page)).toEqual(['g', 'k', 'm']);
	});

	test('dragging a project into its own descendant does nothing', async ({ page }) => {
		await seed(page, [], [tag('a'), tag('b', { parent: 'a' }), tag('c', { parent: 'b' })]);
		await projects(page, ['a', 'b']);
		await mouseDrag(page, header(page, 'a'), header(page, 'c'));
		await expect(page.locator('.toast')).toHaveCount(0);
		await expect(rail(page).locator('.blob:has(> [data-tag="c"]) [data-tag="a"]')).toHaveCount(0);
		await expect.poll(() => tagIds(page)).toEqual(['a', 'b', 'c']);
	});

	test('dragging a project into another nests it', async ({ page }) => {
		await seed(page, [], [tag('a', { order: 0 }), tag('b', { order: 1 }), tag('c', { order: 2 })]);
		await projects(page, []);
		await mouseDrag(page, header(page, 'c'), header(page, 'a'));
		await expect(
			rail(page).locator('.blob:has(> [data-tag="a"]) > .blob > [data-tag="c"]')
		).toBeVisible();
		await mouseDrag(page, header(page, 'b'), header(page, 'c'));
		await expect(
			rail(page).locator('.blob:has(> [data-tag="a"]) .blob:has(> [data-tag="c"]) [data-tag="b"]')
		).toBeVisible();
	});

	test('rename by the pencil or a double-click; Esc cancels', async ({ page }) => {
		await seed(page, [], [tag('a')]);
		await projects(page, []);
		await header(page, 'a').hover();
		await header(page, 'a').getByRole('button', { name: 'Rename' }).click();
		await page.keyboard.type('Alpha');
		await page.keyboard.press('Enter');
		await expect(tagName(page, 'a')).toHaveText('Alpha');
		await header(page, 'a').dblclick();
		await expect(header(page, 'a').locator('input')).toBeFocused();
		await page.keyboard.type('Nope');
		await page.keyboard.press('Escape');
		await expect(tagName(page, 'a')).toHaveText('Alpha');
		await expect(header(page, 'a')).toHaveAttribute('aria-expanded', 'false');
	});

	test('the trash deletes a project; Undo brings it back with its notes', async ({ page }) => {
		await seed(page, [note('n', { tags: ['a'] })], [tag('a'), tag('b')]);
		await projects(page, []);
		await header(page, 'a').hover();
		await header(page, 'a').getByRole('button', { name: 'Delete' }).click();
		await expect(header(page, 'a')).toHaveCount(0);
		await expect(page.locator('.toast')).toContainText('Deleted');
		await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
		await expect(header(page, 'a')).toHaveCount(1);
		await header(page, 'a').click();
		await expect.poll(() => inBlob(page, '[data-tag="a"]')).toEqual(['n']);
	});

	test('in the Archive, projects have no actions and do not drag', async ({ page }) => {
		await seed(page, [note('n', { tags: ['a'], archived: true })], [tag('a')]);
		await archiveTab(page).click();
		await projects(page, []);
		await header(page, 'a').hover();
		await expect(header(page, 'a').getByRole('button')).toHaveCount(0);
		await expect(header(page, 'a')).not.toHaveAttribute('draggable', 'true');
	});

	test('holding a trashed row does not open the bubbles', async ({ page }) => {
		await seed(page, [note('t', { archived: true, trashedAt: T - 1000 })]);
		await archiveTab(page).click();
		await page.getByRole('button', { name: 'Trash' }).click();
		const t = await mid(row(page, 't'));
		await page.mouse.move(t.x, t.y);
		await page.mouse.down();
		await page.waitForTimeout(600);
		await page.mouse.up();
		await expect(space(page)).toHaveCount(0);
	});
});

test.describe('drag and drop, phone', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone'));

	test('long-press then release without moving renames in place', async ({ page }) => {
		await seed(page, [note('a')]);
		await longPress(page, '[data-rail] [data-id="a"]', 600);
		await expect(row(page, 'a').locator('input.rename')).toBeVisible();
		await expect(row(page, 'a').locator('input.rename')).toBeFocused();
		await expect(row(page, 'a').locator('input.rename')).toHaveCSS('user-select', 'text');
		await expect(page.locator('[data-main]')).toBeHidden();
	});

	test('a short tap still opens the note', async ({ page }) => {
		await seed(page, [note('a')]);
		await row(page, 'a').tap();
		await expect(page.locator('[data-main]')).toBeVisible();
	});

	test('long-press a project and release renames it; carry it to reorder', async ({ page }) => {
		await seed(page, [], [tag('a', { order: 0 }), tag('b', { order: 1 }), tag('c', { order: 2 })]);
		await projects(page, []);
		await longPress(page, '[data-rail] [data-tag="b"]', 600);
		await expect(header(page, 'b').locator('input')).toBeFocused();
		await page.keyboard.press('Escape');
		const a = await mid(header(page, 'a'), 0.2);
		await touchDrag(page, '[data-rail] [data-tag="c"]', [a, { hold: 100 }]);
		await expect.poll(() => tagIds(page)).toEqual(['c', 'a', 'b']);
	});

	test('long-press and drag onto the Archive tab archives', async ({ page }) => {
		await seed(page, [note('a'), note('b')]);
		await touchDrag(page, '[data-rail] [data-id="a"]', ['[data-archive-tab]']);
		await expect(row(page, 'a')).toHaveCount(0);
		await expect(page.locator('.toast')).toContainText('Archived');
		await expect(page.locator('.toast').getByRole('button', { name: 'Undo' })).toBeVisible();
	});

	test('long-press, carry into the Tag zone, then onto a bubble tags the note', async ({
		page
	}) => {
		await seed(page, [note('a')], [tag('lab'), tag('home', { color: 'green' })]);
		await touchDrag(page, '[data-rail] [data-id="a"]', [
			'[data-tagzone]',
			'[data-bub="lab"]',
			{ hold: 150 }
		]);
		await expect(space(page)).toHaveCount(0);
		await expect(row(page, 'a').locator('.tag')).toHaveText('lab');
	});

	test('dragging near the bottom of the list scrolls it', async ({ page }) => {
		await seed(
			page,
			Array.from({ length: 40 }, (_, i) => note('n' + i, { editedAt: T - i * 1000 }))
		);
		const list = rail(page).locator('.list');
		const a = await mid(row(page, 'n0'));
		const bottom = await page.evaluate(() =>
			Math.min(
				document.querySelector('[data-rail] .list')!.getBoundingClientRect().bottom,
				document.querySelector('[data-tabbar]')!.getBoundingClientRect().top
			)
		);
		await touchDrag(page, a, [{ x: a.x, y: bottom - 15 }, { hold: 600 }]);
		expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	});
});
