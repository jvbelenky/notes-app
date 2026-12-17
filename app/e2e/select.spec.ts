import { expect, test, type Locator, type Page } from '@playwright/test';
import { longPress, touchSwipe } from './touch';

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
const bar = (page: Page) => page.locator('[data-selectbar]');
const header = (page: Page, id: string) => rail(page).locator(`[data-tag="${id}"]`);
const stream = (page: Page) => rail(page).locator('[data-stream]');
const toast = (page: Page) => page.locator('.toast');
const inBlob = (page: Page, sel: string) =>
	rail(page)
		.locator(`.blob:has(> ${sel}) > [data-id]`)
		.evaluateAll((els) => els.map((e) => e.getAttribute('data-id')));
const selected = (page: Page) =>
	rail(page)
		.locator('.item[aria-selected="true"]')
		.evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute('data-id')))].sort());

/** Newest first: a b c d e. */
const five = () =>
	['a', 'b', 'c', 'd', 'e'].map((id, i) => note(id, { editedAt: T - 1000 * (i + 1) }));

async function pick(page: Page, ...ids: string[]) {
	for (const id of ids)
		await row(page, id)
			.first()
			.click({ modifiers: ['ControlOrMeta'] });
}

async function mid(l: Locator) {
	const b = (await l.boundingBox())!;
	return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

async function mouseDrag(page: Page, from: Locator, to: Locator, fy = 0.5) {
	const a = await mid(from);
	await page.mouse.move(a.x, a.y);
	await page.mouse.down();
	await page.mouse.move(a.x + 4, a.y + 4, { steps: 2 });
	await page.waitForTimeout(50);
	const bb = (await to.boundingBox())!;
	const b = { x: bb.x + bb.width / 2, y: bb.y + bb.height * fy };
	await page.mouse.move(b.x, b.y, { steps: 12 });
	await page.waitForTimeout(50);
	await page.mouse.move(b.x, b.y + 1);
	await page.mouse.up();
}

test.describe('select several notes, desktop', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('Ctrl-click picks rows, Shift-click picks the range; the bar shows no number', async ({
		page
	}) => {
		await seed(page, five());
		await pick(page, 'a', 'c');
		expect(await selected(page)).toEqual(['a', 'c']);
		await expect(bar(page)).toBeVisible();
		await row(page, 'e').click({ modifiers: ['Shift'] });
		expect(await selected(page)).toEqual(['a', 'c', 'd', 'e']);
		await expect(bar(page)).not.toHaveText(/\d/);
		// Ctrl-click again lets one go
		await pick(page, 'd');
		expect(await selected(page)).toEqual(['a', 'c', 'e']);
		// a new view starts with nothing picked
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		await expect(bar(page)).toHaveCount(0);
		expect(await selected(page)).toEqual([]);
	});

	test("the bar's Archive archives them all, and the toast's Undo brings them back", async ({
		page
	}) => {
		await seed(page, five());
		await pick(page, 'b', 'd');
		await bar(page).getByRole('button', { name: 'Archive' }).click();
		await expect(row(page, 'b')).toHaveCount(0);
		await expect(row(page, 'd')).toHaveCount(0);
		await expect(row(page, 'a')).toHaveCount(1);
		await expect(bar(page)).toHaveCount(0);
		await expect(toast(page)).toContainText('Archived');
		await toast(page).getByRole('button', { name: 'Undo' }).click();
		await expect(row(page, 'b')).toHaveCount(1);
		await expect(row(page, 'd')).toHaveCount(1);
	});

	test('in the Archive the bar offers Restore and Tag only', async ({ page }) => {
		await seed(page, [note('a', { archived: true }), note('b', { archived: true })]);
		await page.locator('[data-archive-tab]').click();
		await pick(page, 'a', 'b');
		await expect(bar(page).getByRole('button')).toHaveCount(3);
		await expect(bar(page).getByRole('button', { name: 'Archive' })).toHaveCount(0);
		await expect(bar(page).getByRole('button', { name: 'Move to Stream' })).toHaveCount(0);
		await bar(page).getByRole('button', { name: 'Restore' }).click();
		await expect(row(page, 'a')).toHaveCount(0);
		await expect(toast(page)).toContainText('Restored');
	});

	test('Tag, then a tag, tags all of them; Stream untags them', async ({ page }) => {
		await seed(page, [note('a'), note('b'), note('c')], [tag('lab')]);
		await pick(page, 'a', 'b');
		await bar(page).getByRole('button', { name: 'Tag' }).click();
		await page.getByRole('menuitemcheckbox', { name: 'lab' }).click();
		await expect(toast(page)).toContainText('Tagged');
		await expect(row(page, 'a').locator('.tag')).toHaveText('lab');
		await expect(row(page, 'b').locator('.tag')).toHaveText('lab');
		await expect(row(page, 'c').locator('.tag')).toHaveCount(0);
		await expect(page.getByRole('menuitemcheckbox', { name: 'lab' })).toHaveAttribute(
			'aria-checked',
			'true'
		);
		await page.keyboard.press('Escape');
		await expect(page.getByRole('menu')).toHaveCount(0);
		// the menu took that Esc: the notes are still picked
		expect(await selected(page)).toEqual(['a', 'b']);
		await bar(page).getByRole('button', { name: 'Move to Stream' }).click();
		await expect(toast(page)).toContainText('Moved to Stream');
		await expect(row(page, 'a').locator('.tag')).toHaveCount(0);
		await expect(row(page, 'b').locator('.tag')).toHaveCount(0);
	});

	test('dragging one picked row onto a project tags every picked note', async ({ page }) => {
		await seed(page, [note('a'), note('b'), note('c')], [tag('work')]);
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		await stream(page).click();
		await header(page, 'work').click();
		await pick(page, 'a', 'b');
		await mouseDrag(page, row(page, 'a'), header(page, 'work'));
		await expect
			.poll(async () => (await inBlob(page, '[data-tag="work"]')).sort())
			.toEqual(['a', 'b']);
		expect(await inBlob(page, '[data-stream]')).toEqual(['c']);
	});

	test('dragging an unpicked row moves just that row and keeps the picks', async ({ page }) => {
		await seed(page, [note('a'), note('b'), note('c')], [tag('work')]);
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		await stream(page).click();
		await header(page, 'work').click();
		await pick(page, 'a', 'b');
		await mouseDrag(page, row(page, 'c'), header(page, 'work'));
		await expect.poll(() => inBlob(page, '[data-tag="work"]')).toEqual(['c']);
		expect(await selected(page)).toEqual(['a', 'b']);
	});

	test('dragging them onto a project nested two deep tags every picked note with it', async ({
		page
	}) => {
		await seed(
			page,
			[note('a'), note('b'), note('c')],
			[tag('g'), tag('h', { parent: 'g' }), tag('k', { parent: 'h' })]
		);
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		await stream(page).click();
		await header(page, 'g').click();
		await header(page, 'h').click();
		await pick(page, 'a', 'c');
		await mouseDrag(page, row(page, 'c'), header(page, 'k'));
		await expect
			.poll(async () => (await inBlob(page, '[data-tag="k"]')).sort())
			.toEqual(['a', 'c']);
		expect(await inBlob(page, '[data-stream]')).toEqual(['b']);
	});

	test('Esc clears the picks; a plain click opens the note and clears them too', async ({
		page
	}) => {
		await seed(page, five());
		await pick(page, 'a', 'b');
		expect(await selected(page)).toEqual(['a', 'b']);
		await page.keyboard.press('Escape');
		expect(await selected(page)).toEqual([]);
		await expect(bar(page)).toHaveCount(0);
		await pick(page, 'a', 'b');
		await row(page, 'c').click();
		expect(await selected(page)).toEqual([]);
		await expect(row(page, 'c')).toHaveAttribute('aria-current', 'true');
	});
});

test.describe('only what is shown stays selected, desktop', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('under a filter, Move to Stream takes the notes out of the list and the picks with them', async ({
		page
	}) => {
		await seed(page, [note('a', { tags: ['lab'] }), note('b', { tags: ['lab'] })], [tag('lab')]);
		await page.getByRole('searchbox', { name: 'Search notes' }).focus();
		await rail(page).locator('.chip', { hasText: 'lab' }).click();
		await pick(page, 'a', 'b');
		await bar(page).getByRole('button', { name: 'Move to Stream' }).click();
		await expect(row(page, 'a')).toHaveCount(0);
		await expect(bar(page)).toHaveCount(0);
		// back in the full list, nothing is still picked
		await rail(page).getByRole('button', { name: 'Clear filter' }).click();
		await expect(row(page, 'a')).toHaveCount(1);
		expect(await selected(page)).toEqual([]);
	});

	test('closing a project lets go of the picks inside it', async ({ page }) => {
		await seed(page, [note('a', { tags: ['work'] }), note('b')], [tag('work')]);
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		await stream(page).click();
		await header(page, 'work').click();
		await pick(page, 'a', 'b');
		expect(await selected(page)).toEqual(['a', 'b']);
		await header(page, 'work').click();
		await expect(row(page, 'a')).toHaveCount(0);
		await header(page, 'work').click();
		await expect(row(page, 'a')).toHaveCount(1);
		expect(await selected(page)).toEqual(['b']);
	});

	test('a picked row archived by its own button is no longer picked', async ({ page }) => {
		await seed(page, five());
		await pick(page, 'a', 'b');
		await row(page, 'a').hover();
		await row(page, 'a').getByRole('button', { name: 'Archive' }).click();
		await expect(row(page, 'a')).toHaveCount(0);
		// brought back, it comes back unpicked
		await toast(page).getByRole('button', { name: 'Undo' }).click();
		await expect(row(page, 'a')).toHaveCount(1);
		expect(await selected(page)).toEqual(['b']);
	});

	test('dragging a group brings no Tag zone', async ({ page }) => {
		await seed(page, five());
		await pick(page, 'a', 'b');
		const a = await mid(row(page, 'a'));
		await page.mouse.move(a.x, a.y);
		await page.mouse.down();
		await page.mouse.move(a.x + 4, a.y + 10, { steps: 3 });
		await page.waitForTimeout(150);
		await expect(page.locator('[data-tagzone]')).toHaveCount(0);
		await page.mouse.up();
		// a lone row still brings it
		await page.keyboard.press('Escape');
		const c = await mid(row(page, 'c'));
		await page.mouse.move(c.x, c.y);
		await page.mouse.down();
		await page.mouse.move(c.x + 4, c.y + 10, { steps: 3 });
		await expect(page.locator('[data-tagzone]')).toBeVisible();
		await page.mouse.up();
	});

	test('leaving the list for another screen clears the picks', async ({ page }) => {
		await seed(page, five(), [tag('lab')]);
		await pick(page, 'a', 'b');
		await bar(page).getByRole('button', { name: 'Tag' }).click();
		await page.getByRole('menuitem', { name: 'Edit tags' }).click();
		await expect(bar(page)).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(row(page, 'a')).toBeVisible();
		expect(await selected(page)).toEqual([]);
	});

	test('Space picks the focused row, Shift+Space picks the range, Enter opens', async ({
		page
	}) => {
		await seed(page, five());
		await row(page, 'b').focus();
		await page.keyboard.press(' ');
		expect(await selected(page)).toEqual(['b']);
		await row(page, 'd').focus();
		await page.keyboard.press('Shift+ ');
		expect(await selected(page)).toEqual(['b', 'c', 'd']);
		await page.keyboard.press(' ');
		expect(await selected(page)).toEqual(['b', 'c']);
		await row(page, 'e').focus();
		await page.keyboard.press('Enter');
		await expect(row(page, 'e')).toHaveAttribute('aria-current', 'true');
		expect(await selected(page)).toEqual([]);
	});

	test('dragging a picked row among the others moves every picked row, keeping their order', async ({
		page
	}) => {
		await seed(
			page,
			[
				note('a', { tags: ['work'], order: 5 }),
				note('b', { tags: ['work'], order: 4 }),
				note('c', { tags: ['work'], order: 3 }),
				note('d', { tags: ['work'], order: 2 }),
				note('e', { tags: ['work'], order: 1 })
			],
			[tag('work')]
		);
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		await header(page, 'work').click();
		await pick(page, 'a', 'c');
		// over another picked row: no place to drop
		const a = await mid(row(page, 'a'));
		await page.mouse.move(a.x, a.y);
		await page.mouse.down();
		await page.mouse.move(a.x + 4, a.y + 4, { steps: 2 });
		await page.waitForTimeout(50);
		const c = await mid(row(page, 'c'));
		await page.mouse.move(c.x, c.y + 2, { steps: 10 });
		await expect(row(page, 'c')).not.toHaveClass(/drop-/);
		await page.mouse.up();
		await mouseDrag(page, row(page, 'a'), row(page, 'd'), 0.8);
		await expect.poll(() => inBlob(page, '[data-tag="work"]')).toEqual(['b', 'd', 'a', 'c', 'e']);
		await expect(toast(page)).toContainText('Moved');
	});
});

test.describe('select several notes, phone', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone'));

	test('Select enters select mode, taps pick rows, Done leaves', async ({ page }) => {
		await seed(page, five());
		await page.getByRole('button', { name: 'Select', exact: true }).tap();
		await row(page, 'a').tap();
		await row(page, 'c').tap();
		expect(await selected(page)).toEqual(['a', 'c']);
		// a tap picked it: the note did not open
		await expect(rail(page)).toBeVisible();
		await expect(bar(page)).toBeVisible();
		await expect(bar(page)).not.toHaveText(/\d/);
		await row(page, 'a').tap();
		expect(await selected(page)).toEqual(['c']);
		await page.getByRole('button', { name: 'Done', exact: true }).tap();
		expect(await selected(page)).toEqual([]);
		await expect(bar(page)).toHaveCount(0);
		// out of select mode, a tap opens the note
		await row(page, 'b').tap();
		await expect(rail(page)).toBeHidden();
	});

	test('in select mode, a swipe and a long-press leave a row alone', async ({ page }) => {
		await seed(page, five());
		await page.getByRole('button', { name: 'Select', exact: true }).tap();
		await touchSwipe(page, '[data-rail] [data-id="a"]', -170);
		await page.waitForTimeout(400);
		await expect(row(page, 'a')).toHaveCount(1);
		await expect(toast(page)).toHaveCount(0);
		await longPress(page, '[data-rail] [data-id="b"]', 700);
		await expect(rail(page).getByRole('textbox', { name: 'Note title' })).toHaveCount(0);
	});

	test('widening to the desktop leaves select mode', async ({ page }) => {
		await seed(page, five());
		await page.getByRole('button', { name: 'Select', exact: true }).tap();
		await row(page, 'a').tap();
		await page.setViewportSize({ width: 1280, height: 800 });
		await row(page, 'b').click();
		await expect(row(page, 'b')).toHaveAttribute('aria-current', 'true');
		expect(await selected(page)).toEqual([]);
	});

	test("the bar's Archive works on the phone", async ({ page }) => {
		await seed(page, five());
		await page.getByRole('button', { name: 'Select', exact: true }).tap();
		await row(page, 'a').tap();
		await row(page, 'b').tap();
		await bar(page).getByRole('button', { name: 'Archive' }).tap();
		await expect(row(page, 'a')).toHaveCount(0);
		await expect(row(page, 'b')).toHaveCount(0);
		await expect(toast(page)).toContainText('Archived');
	});
});
