import { expect, test, type Locator, type Page } from '@playwright/test';
import { placeChildren } from '../src/lib/model/membranes';
import type { Tag } from '../src/lib/model/types';
import { longPress, touchDrag } from './touch';

type Seed = Record<string, unknown>;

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

const TAGS = [
	tag('illuminate', { group: true, color: 'purple', order: 0, x: 40, y: 40 }),
	tag('lab', { parent: 'illuminate', color: 'purple', order: 0 }),
	tag('guv-calcs', { color: 'orange', order: 1, x: 400, y: 60 }),
	tag('home', { color: 'green', order: 2, x: 400, y: 200 })
];

async function openTags(page: Page, tags: Seed[] = TAGS) {
	await page.goto('/');
	await page.locator('[data-main]').waitFor({ state: 'attached' });
	await page.waitForFunction(() => '__seed' in window);
	await page.evaluate((t) => (window as any).__seed([], t), tags);
	// a reload comes back to the tag editor, which covers the tab bar on the desktop
	const title = page.locator('[data-main] .bar b', { hasText: 'Tags' });
	if (!(await title.isVisible()))
		await page.locator('[data-tabbar]').getByRole('button', { name: 'Tags' }).click();
	await title.waitFor();
}

const box = async (l: Locator) => (await l.boundingBox())!;
const mid = async (l: Locator) => {
	const b = await box(l);
	return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
	a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

test.describe('tag canvas (desktop)', () => {
	test.beforeEach(async ({ page }, info) => {
		test.skip(info.project.name !== 'desktop');
		await openTags(page);
		await cv(page).waitFor();
	});

	const cv = (page: Page) => page.locator('[data-canvas]');
	const t = (page: Page, id: string) => cv(page).locator(`[data-t="${id}"]`);
	const xy = (p: { x: number; y: number }): [number, number] => [p.x, p.y];
	const crumbs = (page: Page) => page.getByRole('navigation', { name: 'Breadcrumb' });
	/** A point inside a membrane, near its top, clear of what it holds. */
	const rim = async (l: Locator) => {
		const b = await box(l);
		return { x: b.x + b.width / 2, y: b.y + 10 };
	};
	const nameField = (page: Page) => cv(page).getByRole('textbox', { name: 'Name' });
	const insp = (page: Page) => page.locator('[data-insp]');
	const bar = (page: Page) => page.locator('.bar');
	const tops = (page: Page) => cv(page).locator('[data-top]');

	async function drag(page: Page, from: Locator, to: { x: number; y: number }) {
		const a = await mid(from);
		await page.mouse.move(a.x, a.y);
		await page.mouse.down();
		await page.mouse.move(a.x + 10, a.y + 10, { steps: 3 });
		await page.mouse.move(to.x, to.y, { steps: 8 });
		await page.mouse.up();
	}

	/** Bubbles drawn as circles never touch. */
	async function expectApart(page: Page, ids: string[]) {
		const cs = await Promise.all(
			ids.map(async (id) => {
				const b = await box(t(page, id));
				return { x: b.x + b.width / 2, y: b.y + b.height / 2, r: b.width / 2 };
			})
		);
		for (let i = 0; i < cs.length; i++)
			for (let j = i + 1; j < cs.length; j++)
				expect(Math.hypot(cs[i].x - cs[j].x, cs[i].y - cs[j].y)).toBeGreaterThan(cs[i].r + cs[j].r);
	}

	async function expectNoOverlaps(page: Page) {
		const boxes = await tops(page).evaluateAll((els) =>
			els.map((e) => {
				const r = e.getBoundingClientRect();
				return { x: r.x, y: r.y, width: r.width, height: r.height };
			})
		);
		for (let i = 0; i < boxes.length; i++)
			for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i], boxes[j])).toBe(false);
	}

	test('+ Tag opens with the name ready; Esc or a blank name takes it back', async ({ page }) => {
		await expect(tops(page)).toHaveCount(3);
		await bar(page).getByRole('button', { name: '+ Tag' }).click();
		await expect(nameField(page)).toBeFocused();
		await expect(tops(page)).toHaveCount(4);
		await page.keyboard.press('Escape');
		await expect(tops(page)).toHaveCount(3);
		await expect(cv(page)).toBeVisible();

		await bar(page).getByRole('button', { name: '+ Tag' }).click();
		await expect(nameField(page)).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(tops(page)).toHaveCount(3);
		await expect(bar(page).getByRole('button', { name: 'Undo' })).toBeDisabled();

		await bar(page).getByRole('button', { name: '+ Tag' }).click();
		await page.keyboard.type('reading');
		await page.keyboard.press('Enter');
		await expect(cv(page).locator('[data-t]', { hasText: 'reading' })).toBeVisible();
		await expectNoOverlaps(page);
	});

	test('a new tag can be coloured before it is named', async ({ page }) => {
		await bar(page).getByRole('button', { name: '+ Tag' }).click();
		await insp(page).getByRole('button', { name: 'red' }).click();
		await expect(tops(page)).toHaveCount(4);
		await expect(nameField(page)).toBeFocused();
		await page.keyboard.type('reading');
		await page.keyboard.press('Enter');
		const b = cv(page).locator('[data-t]', { hasText: 'reading' });
		await expect(b).toBeVisible();
		await expect(tops(page)).toHaveCount(4);
		expect(await b.evaluate((e) => e.getAttribute('style'))).toContain('--t-red');
	});

	test('a new tag left unnamed after colouring is taken back on a canvas click', async ({
		page
	}) => {
		await bar(page).getByRole('button', { name: '+ Tag' }).click();
		await insp(page).getByRole('button', { name: 'red' }).click();
		await expect(tops(page)).toHaveCount(4);
		await cv(page).click({ position: { x: 5, y: 5 } });
		await expect(tops(page)).toHaveCount(3);
	});

	test('a press on a swatch keeps the focus in the name, as Safari does', async ({ page }) => {
		await bar(page).getByRole('button', { name: '+ Tag' }).click();
		const at = await mid(insp(page).getByRole('button', { name: 'red' }));
		await page.mouse.move(at.x, at.y);
		await page.mouse.down();
		await expect(nameField(page)).toBeFocused();
		await expect(tops(page)).toHaveCount(4);
		await page.mouse.up();
		await expect(tops(page)).toHaveCount(4);
	});

	test('a new tag has no Take out, so none is left unnamed', async ({ page }) => {
		// on the rim: a bounding-box corner is outside the round membrane
		const r = await rim(t(page, 'illuminate'));
		await page.mouse.dblclick(r.x, r.y);
		await crumbs(page).waitFor();
		const before = await cv(page).locator('[data-t]').count();
		await bar(page).getByRole('button', { name: '+ Tag' }).click();
		await expect(nameField(page)).toBeVisible();
		await expect(insp(page).getByRole('button', { name: 'Take out' })).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(cv(page).locator('[data-t]')).toHaveCount(before);
	});

	test('there is no + Group on the desktop', async ({ page }) => {
		await expect(bar(page).getByRole('button', { name: '+ Group' })).toHaveCount(0);
	});

	test('dropping a bubble inside another nests it', async ({ page }) => {
		await drag(page, t(page, 'home'), await rim(t(page, 'illuminate')));
		await expect(t(page, 'home')).toHaveAttribute('data-in', 'illuminate');
		await expect(t(page, 'home')).toHaveAttribute('style', /--t-green/);
		await expect(page.locator('.toast')).toContainText('illuminate');
		await expect(tops(page)).toHaveCount(2);
		// a bubble with nothing inside takes a drop too
		await drag(page, t(page, 'guv-calcs'), await mid(t(page, 'home')));
		await expect(t(page, 'guv-calcs')).toHaveAttribute('data-in', 'home');
		await expect(t(page, 'home')).toHaveClass(/mem/);
		await expectApart(page, ['lab', 'home']);
		await bar(page).getByRole('button', { name: 'Undo' }).click();
		await expect(t(page, 'guv-calcs')).toHaveAttribute('data-in', '');
	});

	test('dropping a tag into its own child does nothing', async ({ page }) => {
		const from = await rim(t(page, 'illuminate'));
		const to = await mid(t(page, 'lab'));
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(from.x + 5, from.y + 5, { steps: 3 });
		await expect(t(page, 'lab')).not.toHaveClass(/drop/);
		await page.mouse.move(to.x, to.y, { steps: 8 });
		await expect(t(page, 'lab')).not.toHaveClass(/drop/);
		await page.mouse.up();
		await expect(t(page, 'lab')).toHaveAttribute('data-in', 'illuminate');
		await expect(t(page, 'illuminate')).toHaveAttribute('data-in', '');
	});

	test('a short move of a membrane moves it', async ({ page }) => {
		const before = await box(t(page, 'illuminate'));
		const a = await mid(t(page, 'lab'));
		await page.mouse.move(a.x, a.y);
		await page.mouse.down();
		await page.mouse.move(a.x + 20, a.y + 20, { steps: 5 });
		await page.mouse.up();
		await expect.poll(async () => (await box(t(page, 'illuminate'))).x).toBeGreaterThan(before.x);
		await expect(t(page, 'lab')).toHaveAttribute('data-in', 'illuminate');
	});

	test('dropping outside the zoomed membrane steps the tag out', async ({ page }) => {
		await openTags(page, [
			tag('a', { x: 40, y: 40 }),
			tag('b', { parent: 'a' }),
			tag('c', { parent: 'b' })
		]);
		await page.mouse.dblclick(...xy(await rim(t(page, 'a'))));
		await page.mouse.dblclick(...xy(await rim(t(page, 'b'))));
		await expect(crumbs(page).getByRole('button')).toHaveText(['All tags', 'a', 'b']);
		const lvl = await box(cv(page).locator('[data-level]'));
		// just outside the rim: into a, whose faint rim is there
		await drag(page, t(page, 'c'), { x: lvl.x + lvl.width / 2, y: lvl.y - 4 });
		await expect(t(page, 'c')).toHaveCount(0);
		await crumbs(page).getByRole('button', { name: 'a', exact: true }).click();
		await expect(t(page, 'c')).toHaveAttribute('data-in', 'a');
		await bar(page).getByRole('button', { name: 'Undo' }).click();
		await expect(t(page, 'c')).toHaveAttribute('data-in', 'b');

		// far outside every rim: the top level
		await page.mouse.dblclick(...xy(await rim(t(page, 'b'))));
		await expect(crumbs(page).getByRole('button')).toHaveText(['All tags', 'a', 'b']);
		const c = await box(cv(page));
		await drag(page, t(page, 'c'), { x: c.x + 10, y: c.y + c.height - 10 });
		await expect(t(page, 'c')).toHaveCount(0);
		await crumbs(page).getByRole('button', { name: 'All tags' }).click();
		await expect(t(page, 'c')).toHaveAttribute('data-in', '');
		await expect(t(page, 'c')).toHaveAttribute('data-top', '');
		await expectNoOverlaps(page);
		await bar(page).getByRole('button', { name: 'Undo' }).click();
		await expect(t(page, 'c')).toHaveAttribute('data-in', 'b');
	});

	test('zoomed two deep, the first rim band is the parent', async ({ page }) => {
		await openTags(page, [
			tag('a', { x: 40, y: 40 }),
			tag('b', { parent: 'a' }),
			tag('c', { parent: 'b' }),
			tag('d', { parent: 'c' })
		]);
		await page.mouse.dblclick(...xy(await rim(t(page, 'a'))));
		await page.mouse.dblclick(...xy(await rim(t(page, 'b'))));
		await page.mouse.dblclick(...xy(await rim(t(page, 'c'))));
		await expect(crumbs(page).getByRole('button')).toHaveText(['All tags', 'a', 'b', 'c']);
		const lvl = await box(cv(page).locator('[data-level]'));
		await drag(page, t(page, 'd'), { x: lvl.x + lvl.width / 2, y: lvl.y - 4 });
		await expect(t(page, 'd')).toHaveCount(0);
		await crumbs(page).getByRole('button', { name: 'b', exact: true }).click();
		await expect(t(page, 'd')).toHaveAttribute('data-in', 'b');
	});

	test('a bubble inside a membrane moves the membrane', async ({ page }) => {
		const before = await box(t(page, 'illuminate'));
		await drag(page, t(page, 'lab'), { x: 900, y: 500 });
		await expect(t(page, 'lab')).toHaveAttribute('data-in', 'illuminate');
		await expect.poll(async () => (await box(t(page, 'illuminate'))).x).toBeGreaterThan(before.x);
	});

	test('double-click a membrane zooms in and the breadcrumb steps back', async ({ page }) => {
		const r = await rim(t(page, 'illuminate'));
		await page.mouse.dblclick(r.x, r.y);
		await expect(crumbs(page).getByRole('button')).toHaveText(['All tags', 'illuminate']);
		await expect(tops(page)).toHaveCount(1);
		await expect(t(page, 'lab')).toHaveAttribute('data-top', '');
		await expect(t(page, 'guv-calcs')).toHaveCount(0);
		await expect(nameField(page)).toHaveCount(0);
		await crumbs(page).getByRole('button', { name: 'All tags' }).click();
		await expect(tops(page)).toHaveCount(3);
		await expect(crumbs(page)).toHaveCount(0);
		// Enter on a selected membrane zooms too
		await t(page, 'illuminate').click({ position: { x: 60, y: 8 } });
		await page.keyboard.press('Enter');
		await expect(t(page, 'lab')).toHaveAttribute('data-top', '');
	});

	test('clicking outside the membrane steps out one level', async ({ page }) => {
		const r = await rim(t(page, 'illuminate'));
		await page.mouse.dblclick(r.x, r.y);
		await expect(tops(page)).toHaveCount(1);
		const lvl = cv(page).locator('[data-level]');
		// empty space inside stays in, and clears the selection
		await t(page, 'lab').click();
		await expect(t(page, 'lab')).toHaveClass(/sel/);
		await page.mouse.click((await mid(lvl)).x, (await box(lvl)).y + 12);
		await expect(t(page, 'lab')).not.toHaveClass(/sel/);
		await expect(tops(page)).toHaveCount(1);
		// a drag outside box-selects
		const c = await box(cv(page));
		const l = await box(t(page, 'lab'));
		const corner = { x: c.x + 8, y: c.y + c.height - 8 };
		await page.mouse.move(corner.x, corner.y);
		await page.mouse.down();
		await page.mouse.move(l.x + l.width / 2, l.y + l.height / 2, { steps: 6 });
		await page.mouse.up();
		await expect(t(page, 'lab')).toHaveClass(/sel/);
		await expect(tops(page)).toHaveCount(1);
		// a click outside steps out and clears the selection
		await page.mouse.click(corner.x, corner.y);
		await expect(tops(page)).toHaveCount(3);
		await expect(cv(page).locator('.sel')).toHaveCount(0);
	});

	test('Esc steps out, then closes', async ({ page }) => {
		const r = await rim(t(page, 'illuminate'));
		await page.mouse.dblclick(r.x, r.y);
		await expect(tops(page)).toHaveCount(1);
		await page.keyboard.press('Escape');
		await expect(tops(page)).toHaveCount(3);
		await expect(cv(page)).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(cv(page)).toHaveCount(0);
	});

	test('a new tag while zoomed goes inside', async ({ page }) => {
		const r = await rim(t(page, 'illuminate'));
		await page.mouse.dblclick(r.x, r.y);
		await expect(tops(page)).toHaveCount(1);
		await bar(page).getByRole('button', { name: '+ Tag' }).click();
		await page.keyboard.type('inner');
		await page.keyboard.press('Enter');
		const inner = cv(page).locator('[data-t]', { hasText: 'inner' });
		await expect(inner).toHaveAttribute('data-in', 'illuminate');
		await expect(tops(page)).toHaveCount(2);
		const lvl = await box(cv(page).locator('[data-level]'));
		await page.mouse.dblclick(lvl.x + lvl.width / 2, lvl.y + 14);
		await page.keyboard.type('rim');
		await page.keyboard.press('Enter');
		await expect(cv(page).locator('[data-t]', { hasText: 'rim' })).toHaveAttribute(
			'data-in',
			'illuminate'
		);
		await expect(tops(page)).toHaveCount(3);
		const ids = await tops(page).evaluateAll((els) =>
			els.map((e) => (e as HTMLElement).dataset.t!)
		);
		await expectApart(page, ids);
		await page.keyboard.press('Escape');
		await expect(tops(page)).toHaveCount(3);
		await expect(cv(page).locator('[data-t]', { hasText: 'inner' })).toHaveAttribute(
			'data-in',
			'illuminate'
		);
	});

	test('group them and take out', async ({ page }) => {
		const a = await box(t(page, 'guv-calcs'));
		const b = await box(t(page, 'home'));
		const c = await box(cv(page));
		await page.mouse.move(a.x - 20, a.y - 20);
		await page.mouse.down();
		await page.mouse.move(Math.max(a.x + a.width, b.x + b.width) + 20, b.y + b.height + 20, {
			steps: 6
		});
		await page.mouse.up();
		expect(a.x - 20).toBeGreaterThan(c.x);
		await expect(t(page, 'guv-calcs')).toHaveClass(/sel/);
		await expect(t(page, 'home')).toHaveClass(/sel/);
		await expect(insp(page).getByRole('button', { name: 'Take out' })).toHaveCount(0);
		await insp(page).getByRole('button', { name: 'Group them' }).click();
		await expect(nameField(page)).toBeFocused();
		await page.keyboard.type('Side');
		await page.keyboard.press('Enter');
		const side = cv(page).locator('.mem', { hasText: 'Side' });
		const id = (await side.getAttribute('data-t'))!;
		await expect(cv(page).locator(`[data-in="${id}"]`)).toHaveCount(2);
		await expect(tops(page)).toHaveCount(2);
		await expectNoOverlaps(page);

		await t(page, 'home').click();
		await expect(side).toHaveClass(/sel/);
		await page.keyboard.press('Enter');
		await expect(tops(page)).toHaveCount(2);
		await t(page, 'home').click();
		await insp(page).getByRole('button', { name: 'Take out' }).click();
		await expect(t(page, 'home')).toHaveCount(0);
		await expect(tops(page)).toHaveCount(1);
		await page.keyboard.press('Escape');
		await expect(t(page, 'home')).toHaveAttribute('data-in', '');
		await expect(t(page, 'home')).toHaveAttribute('data-top', '');
		await expectNoOverlaps(page);
	});

	test('a synced loop still renders', async ({ page }) => {
		await openTags(page, [tag('a', { parent: 'b' }), tag('b', { parent: 'a' })]);
		await page.reload();
		await page.locator('[data-main] .bar b', { hasText: 'Tags' }).waitFor();
		await expect(cv(page).locator('[data-t]')).toHaveCount(2);
		await expect(tops(page)).toHaveCount(1);
		const top = (await tops(page).getAttribute('data-t'))!;
		await expect(t(page, top === 'a' ? 'b' : 'a')).toHaveAttribute('data-in', top);
	});

	test('inspector recolors, renames and deletes', async ({ page }) => {
		await t(page, 'home').click();
		await expect(insp(page)).toBeVisible();
		await expect(insp(page).locator('button[aria-label]')).toHaveCount(9);
		await expect(insp(page).getByLabel('Custom color')).toBeAttached();
		const ib = await box(insp(page));
		const hb = await box(t(page, 'home'));
		expect(ib.y).toBeGreaterThan(hb.y + hb.height - 1);
		await insp(page).getByRole('button', { name: 'red' }).click();
		await expect(t(page, 'home')).toHaveAttribute('style', /--t-red/);

		await insp(page).getByRole('button', { name: 'Rename' }).click();
		await expect(nameField(page)).toBeFocused();
		await page.keyboard.press('Control+A');
		await page.keyboard.type('house');
		await page.keyboard.press('Enter');
		await expect(t(page, 'home')).toHaveText('house');

		await t(page, 'home').click();
		await expect(insp(page).getByRole('button', { name: 'Take out' })).toHaveCount(0);
		await insp(page).getByRole('button', { name: 'Delete' }).click();
		await expect(t(page, 'home')).toHaveCount(0);
		await expect(page.locator('.toast')).toContainText('Deleted');
	});

	test('Tidy lays everything out apart, and undo puts it back', async ({ page }) => {
		await openTags(page, [
			tag('a', { x: 300, y: 300 }),
			tag('b', { x: 310, y: 305 }),
			tag('grp', { group: true, x: 290, y: 290 }),
			tag('c', { parent: 'grp' })
		]);
		const before = await box(t(page, 'a'));
		await bar(page).getByRole('button', { name: 'Tidy' }).click();
		await expectNoOverlaps(page);
		await expect.poll(async () => (await box(t(page, 'a'))).x).not.toBe(before.x);
		const tidied = await box(t(page, 'a'));
		await bar(page).getByRole('button', { name: 'Tidy' }).click();
		expect((await box(t(page, 'a'))).x).toBe(tidied.x);
		await bar(page).getByRole('button', { name: 'Undo' }).click();
		await expect.poll(async () => (await box(t(page, 'a'))).x).toBe(before.x);
		await expect(bar(page).getByRole('button', { name: 'Undo' })).toBeDisabled();
	});

	test('Esc in the middle of a drag leaves cleanly', async ({ page }) => {
		const errors: string[] = [];
		page.on('pageerror', (e) => errors.push(e.message));
		for (const from of [t(page, 'home'), t(page, 'illuminate'), null]) {
			const a = from ? await mid(from) : { x: 1000, y: 600 };
			await page.mouse.move(a.x, a.y);
			await page.mouse.down();
			await page.mouse.move(a.x + 60, a.y + 40, { steps: 5 });
			await page.keyboard.press('Escape');
			await expect(cv(page)).toHaveCount(0);
			await page.mouse.up();
			await page.locator('[data-tabbar]').getByRole('button', { name: 'Tags' }).click();
			await cv(page).waitFor();
		}
		await expect(page.locator('.cv-ghost')).toHaveCount(0);
		await expect(bar(page).getByRole('button', { name: 'Undo' })).toBeDisabled();
		expect(errors).toEqual([]);
	});

	test('Enter on a focused inspector button presses it, without renaming', async ({ page }) => {
		await t(page, 'home').click();
		await insp(page).getByRole('button', { name: 'red' }).focus();
		await page.keyboard.press('Enter');
		await expect(t(page, 'home')).toHaveAttribute('style', /--t-red/);
		await expect(nameField(page)).toHaveCount(0);
	});

	test('undo and redo buttons', async ({ page }) => {
		const undo = bar(page).getByRole('button', { name: 'Undo' });
		const redo = bar(page).getByRole('button', { name: 'Redo' });
		await expect(undo).toBeDisabled();
		await expect(redo).toBeDisabled();
		await t(page, 'home').dblclick();
		await page.keyboard.press('Control+A');
		await page.keyboard.type('house');
		await page.keyboard.press('Enter');
		await expect(t(page, 'home')).toHaveText('house');
		await undo.click();
		await expect(t(page, 'home')).toHaveText('home');
		await expect(redo).toBeEnabled();
		await redo.click();
		await expect(t(page, 'home')).toHaveText('house');
	});

	test('the Delete key deletes the selection, but not while typing a name', async ({ page }) => {
		await t(page, 'home').dblclick();
		await expect(nameField(page)).toBeFocused();
		await page.keyboard.press('Delete');
		await page.keyboard.press('Escape');
		await expect(t(page, 'home')).toBeVisible();
		await t(page, 'guv-calcs').click();
		await page.keyboard.press('Delete');
		await expect(t(page, 'guv-calcs')).toHaveCount(0);
		await expect(t(page, 'home')).toBeVisible();
	});

	test('‹ Notes and Esc leave', async ({ page }) => {
		await page.getByRole('button', { name: 'Back to notes' }).click();
		await expect(cv(page)).toHaveCount(0);
		await page.locator('[data-tabbar]').getByRole('button', { name: 'Tags' }).click();
		await expect(cv(page)).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(cv(page)).toHaveCount(0);
	});

	test('nothing spawns on top of anything', async ({ page }) => {
		await openTags(page, [
			tag('placed', { x: 30, y: 30 }),
			tag('g1', { group: true, x: 30, y: 140 }),
			tag('k', { parent: 'g1' }),
			...['one', 'two', 'three', 'four', 'five'].map((id, i) => tag(id, { order: i + 1 })),
			tag('g2', { group: true, order: 9 })
		]);
		await expect(tops(page)).toHaveCount(8);
		await expectNoOverlaps(page);
		await bar(page).getByRole('button', { name: '+ Tag' }).click();
		await page.keyboard.type('another');
		await page.keyboard.press('Enter');
		await bar(page).getByRole('button', { name: '+ Tag' }).click();
		await page.keyboard.type('new tag');
		await page.keyboard.press('Enter');
		await expect(tops(page)).toHaveCount(10);
		await expectNoOverlaps(page);
	});
});

test.describe('tag editor (phone)', () => {
	test.beforeEach(async ({ page }, info) => {
		test.skip(info.project.name !== 'phone');
		await openTags(page, [
			tag('illuminate', { color: 'purple' }),
			tag('sub', { parent: 'illuminate', color: 'purple' }),
			tag('deep', { parent: 'sub', color: 'purple' }),
			tag('guv-calcs', { color: 'orange', order: 1 }),
			tag('lab', { color: 'green', order: 2 })
		]);
		await bub(page, 'guv-calcs').waitFor();
	});

	const cloud = (page: Page) => page.locator('[data-tagsheet] .tp-cloud');
	const bub = (page: Page, id: string) => cloud(page).locator(`[data-t="${id}"]`);
	const label = (id: string) => `[data-tagsheet] [data-t="${id}"] > .cv-label`;
	const plus = (page: Page) => page.locator('[data-tagsheet] [data-new]');
	const level = (page: Page) => cloud(page).locator('[data-level]');
	const sheet = (page: Page) => page.locator('[data-sheet]');
	const crumbs = (page: Page) => page.locator('nav[aria-label="Breadcrumb"]');
	/** Drags at once (a hold would open the sheet); Chrome drops a tap that follows a drag too closely. */
	const drag = async (page: Page, from: string, to: (string | { x: number; y: number })[]) => {
		await touchDrag(page, from, to, 10, 0);
		await page.waitForTimeout(400);
	};
	const centre = (b: { x: number; y: number; width: number; height: number }) => ({
		x: b.x + b.width / 2,
		y: b.y + b.height / 2
	});

	test('bubbles hold still', async ({ page }) => {
		const anims = await cloud(page)
			.locator('[data-t]')
			.evaluateAll((els) => els.map((e) => getComputedStyle(e).animationName));
		expect(anims.length).toBeGreaterThan(3);
		for (const a of anims) expect(a).toBe('none');
	});

	test('bubbles nest to any depth, as circles inside circles', async ({ page }) => {
		await expect(bub(page, 'sub')).toHaveAttribute('data-in', 'illuminate');
		await expect(bub(page, 'deep')).toHaveAttribute('data-in', 'sub');
		const [i, s, d] = await Promise.all(
			['illuminate', 'sub', 'deep'].map((id) => box(bub(page, id)))
		);
		const within = (a: typeof i, b: typeof i) =>
			Math.hypot(centre(a).x - centre(b).x, centre(a).y - centre(b).y) + a.width / 2 <=
			b.width / 2 + 1;
		expect(within(s, i)).toBe(true);
		expect(within(d, s)).toBe(true);
	});

	test('tap a tag for its sheet, and file it from the Inside chips', async ({ page }) => {
		await bub(page, 'guv-calcs').tap();
		await expect(sheet(page).getByRole('textbox', { name: 'Name' })).toHaveValue('guv-calcs');
		const dots = sheet(page).locator('.tp-sw button');
		await expect(dots).toHaveCount(9);
		const tops = await dots.evaluateAll((els) =>
			els.map((e) => Math.round(e.getBoundingClientRect().top))
		);
		expect(new Set(tops).size).toBe(1);
		// the sheet slides in, then rests on the tab bar
		const tb = await box(page.locator('[data-tabbar]'));
		await expect
			.poll(async () => {
				const sb = await box(sheet(page));
				return Math.round(sb.y + sb.height - tb.y);
			})
			.toBe(0);
		await expect(sheet(page).getByText('Inside')).toBeVisible();
		await sheet(page).getByRole('button', { name: 'illuminate' }).tap();
		await expect(bub(page, 'guv-calcs')).toHaveAttribute('data-in', 'illuminate');
		await expect(page.locator('.toast')).toContainText('illuminate');
		await page.locator('.toast').getByRole('button', { name: 'Undo' }).tap();
		await expect(bub(page, 'guv-calcs')).toHaveAttribute('data-in', '');
	});

	test('android back closes the sheet first, then leaves', async ({ page }) => {
		await bub(page, 'lab').tap();
		await expect(sheet(page)).toBeVisible();
		await page.goBack();
		await expect(sheet(page)).toHaveCount(0);
		await expect(cloud(page)).toBeVisible();
		await page.goBack();
		await expect(cloud(page)).toHaveCount(0);
		await expect(page.locator('[data-rail]')).toBeVisible();
	});

	test('recolor and rename from the sheet', async ({ page }) => {
		await bub(page, 'lab').tap();
		await sheet(page).getByRole('button', { name: 'red' }).tap();
		await expect(bub(page, 'lab')).toHaveAttribute('style', /--t-red/);
		const name = sheet(page).getByRole('textbox', { name: 'Name' });
		await name.fill('bench');
		await sheet(page).getByRole('button', { name: 'Done' }).tap();
		await expect(sheet(page)).toHaveCount(0);
		await expect(bub(page, 'lab')).toHaveText('bench');
	});

	test('Inside chips leave out the tag and its descendants', async ({ page }) => {
		const chips = sheet(page).locator('.tp-chips button');
		const pressed = sheet(page).locator('.tp-chips button[aria-pressed="true"]');
		await longPress(page, label('illuminate'), 700);
		await expect(sheet(page).getByRole('textbox', { name: 'Name' })).toHaveValue('illuminate');
		await expect(chips).toHaveText(['Top', 'guv-calcs', 'lab']);
		await expect(pressed).toHaveText('Top');
		await sheet(page).getByRole('button', { name: 'Done' }).tap();

		await longPress(page, label('sub'), 700);
		await expect(sheet(page).getByRole('textbox', { name: 'Name' })).toHaveValue('sub');
		await expect(chips).toHaveText(['Top', 'illuminate', 'guv-calcs', 'lab']);
		await expect(pressed).toHaveText('illuminate');
		await sheet(page).getByRole('button', { name: 'Top' }).tap();
		await expect(bub(page, 'sub')).toHaveAttribute('data-in', '');
		await expect(bub(page, 'deep')).toHaveAttribute('data-in', 'sub');
		await expect(pressed).toHaveText('Top');
	});

	test('tap zooms into a bubble with tags inside', async ({ page }) => {
		await expect(crumbs(page)).toHaveCount(0);
		await page.locator(label('illuminate')).tap();
		await expect(sheet(page)).toHaveCount(0);
		await expect(crumbs(page).locator('.here')).toHaveText('illuminate');
		await expect(bub(page, 'guv-calcs')).toHaveCount(0);
		await expect(bub(page, 'deep')).toHaveAttribute('data-in', 'sub');
		await page.locator(label('sub')).tap();
		await expect(crumbs(page).locator('.here')).toHaveText('sub');
		await expect(bub(page, 'deep')).toBeVisible();
		await expect(bub(page, 'sub')).toHaveCount(0);
		// a leaf still opens its sheet on tap
		await bub(page, 'deep').tap();
		await expect(sheet(page).getByRole('textbox', { name: 'Name' })).toHaveValue('deep');
		await expect(crumbs(page).locator('.here')).toHaveText('sub');
		await sheet(page).getByRole('button', { name: 'Done' }).tap();
		await crumbs(page).getByRole('button', { name: 'All tags' }).tap();
		await expect(crumbs(page)).toHaveCount(0);
		await expect(bub(page, 'guv-calcs')).toBeVisible();
	});

	test('Enter on a bubble with tags inside zooms', async ({ page }) => {
		await bub(page, 'illuminate').focus();
		await page.keyboard.press('Enter');
		await expect(crumbs(page).locator('.here')).toHaveText('illuminate');
		await bub(page, 'sub').focus();
		await page.keyboard.press(' ');
		await expect(crumbs(page).locator('.here')).toHaveText('sub');
	});

	test('long-press opens the sheet', async ({ page }) => {
		await longPress(page, label('illuminate'), 700);
		await expect(sheet(page).getByRole('textbox', { name: 'Name' })).toHaveValue('illuminate');
		await expect(crumbs(page)).toHaveCount(0);
		await sheet(page).getByRole('button', { name: 'Done' }).tap();
		await longPress(page, label('lab'), 700);
		await expect(sheet(page).getByRole('textbox', { name: 'Name' })).toHaveValue('lab');
	});

	test('tap outside steps out', async ({ page }) => {
		await page.locator(label('illuminate')).tap();
		await page.locator(label('sub')).tap();
		await expect(crumbs(page).locator('.here')).toHaveText('sub');
		const here = await box(level(page));
		const cb = await box(cloud(page));
		const below = { x: here.x + here.width / 2, y: (here.y + here.height + cb.y + cb.height) / 2 };
		expect(below.y).toBeGreaterThan(here.y + here.height + 10);
		await page.touchscreen.tap(below.x, below.y);
		await expect(crumbs(page).locator('.here')).toHaveText('illuminate');
		// a tap inside the bubble in view, clear of what it holds, does not
		const inside = await box(level(page));
		await page.touchscreen.tap(inside.x + inside.width / 2, inside.y + inside.height - 8);
		await expect(crumbs(page).locator('.here')).toHaveText('illuminate');
		await page.touchscreen.tap(below.x, below.y);
		await expect(crumbs(page)).toHaveCount(0);
		await expect(bub(page, 'guv-calcs')).toBeVisible();
	});

	test('dragging a bubble into its own child does nothing', async ({ page }) => {
		await drag(page, label('illuminate'), [`[data-tagsheet] [data-t="deep"]`]);
		await drag(page, label('illuminate'), [label('sub')]);
		await expect(bub(page, 'deep')).toHaveAttribute('data-in', 'sub');
		await expect(bub(page, 'sub')).toHaveAttribute('data-in', 'illuminate');
		await expect(bub(page, 'illuminate')).toHaveAttribute('data-in', '');
		await expect(page.locator('.toast')).toHaveCount(0);
	});

	test('drag a tag into a bubble files it; into open space takes it out', async ({ page }) => {
		await drag(page, '[data-tagsheet] [data-t="lab"]', [label('illuminate')]);
		await expect(bub(page, 'lab')).toHaveAttribute('data-in', 'illuminate');
		await expect(sheet(page)).toHaveCount(0);
		const cb = await box(cloud(page));
		await drag(page, '[data-tagsheet] [data-t="lab"]', [
			{ x: cb.x + cb.width - 20, y: cb.y + cb.height - 20 }
		]);
		await expect(bub(page, 'lab')).toHaveAttribute('data-in', '');
		// into a leaf, which then holds it
		await drag(page, '[data-tagsheet] [data-t="lab"]', ['[data-tagsheet] [data-t="guv-calcs"]']);
		await expect(bub(page, 'lab')).toHaveAttribute('data-in', 'guv-calcs');
	});

	test('zoomed, a drop moves the bubble to that spot, as the desktop stores it', async ({
		page
	}) => {
		await page.locator(label('illuminate')).tap();
		await page.locator(label('sub')).tap();
		await plus(page).tap();
		await sheet(page).getByRole('textbox', { name: 'Name' }).fill('fresh');
		await sheet(page).getByRole('button', { name: 'Done' }).tap();
		const here = await box(level(page));
		const c = centre(here);
		const R = here.width / 2;
		const target = { x: c.x - 0.3 * R, y: c.y + 0.2 * R };
		const before = centre(await box(bub(page, 'deep')));
		await drag(page, '[data-tagsheet] [data-t="deep"]', [target]);
		const gap = (p: { x: number; y: number }) => Math.hypot(p.x - target.x, p.y - target.y);
		// it lands at the free spot nearest the drop, in sight
		await expect.poll(async () => gap(centre(await box(bub(page, 'deep'))))).toBeLessThan(0.25 * R);
		const now = centre(await box(bub(page, 'deep')));
		expect(gap(before) - gap(now)).toBeGreaterThan(20);
		const stored = await page.evaluate(() =>
			(window as any).__tags().find((t: { id: string }) => t.id === 'deep')
		);
		const lv = await box(level(page));
		const R2 = lv.width / 2;
		expect(stored.px).toBeCloseTo((now.x - centre(lv).x) / R2, 2);
		expect(stored.py).toBeCloseTo((now.y - centre(lv).y) / R2, 2);
		await expect(page.locator('.toast')).toHaveCount(0);
		await expect(page.locator('.bar').getByRole('button', { name: 'Undo' })).toBeEnabled();
	});

	test('zoomed, a drag into open space files it at the level in view', async ({ page }) => {
		await drag(page, '[data-tagsheet] [data-t="lab"]', ['[data-tagsheet] [data-t="deep"]']);
		await expect(bub(page, 'lab')).toHaveAttribute('data-in', 'deep');
		await page.locator(label('illuminate')).tap();
		const here = await box(level(page));
		await drag(page, '[data-tagsheet] [data-t="lab"]', [
			{ x: here.x + here.width / 2, y: here.y + here.height - 30 }
		]);
		await expect(bub(page, 'lab')).toHaveAttribute('data-in', 'illuminate');
	});

	test('the tab scrolls from inside a big bubble', async ({ page }) => {
		const kids = Array.from({ length: 14 }, (_, i) => tag('k' + i, { parent: 'big', order: i }));
		const far = [600, 900, 1200, 1500].map((y, i) => tag('far' + i, { x: 40, y, order: 1 + i }));
		await openTags(page, [tag('big', { x: 20, y: 20 }), ...kids, ...far]);
		await bub(page, 'k0').waitFor();
		const b = await box(bub(page, 'big'));
		// a point on the big bubble itself, clear of its name and what it holds
		const at = await page.evaluate((b) => {
			for (let dy = b.height * 0.45; dy > 0; dy -= 4)
				for (const dx of [0, -20, 20, -40, 40]) {
					const x = b.x + b.width / 2 + dx;
					const y = b.y + b.height / 2 + dy;
					if ((document.elementFromPoint(x, y) as HTMLElement)?.dataset.t === 'big')
						return { x, y };
				}
			return null;
		}, b);
		expect(at).not.toBeNull();
		const top = () => cloud(page).evaluate((e) => e.scrollTop);
		expect(await top()).toBe(0);
		await touchDrag(page, at!, [{ x: at!.x, y: at!.y - 250 }], 10, 0);
		await expect.poll(top).toBeGreaterThan(50);
		await expect(bub(page, 'big')).toHaveAttribute('data-in', '');
		await expect(sheet(page)).toHaveCount(0);
	});

	test('a wide top level keeps a readable size and pans sideways', async ({ page }) => {
		await openTags(page, [
			tag('m', { x: 40, y: 40 }),
			tag('in', { parent: 'm' }),
			tag('mid', { x: 700, y: 60, order: 1 }),
			tag('far', { x: 1400, y: 40, order: 2 })
		]);
		await bub(page, 'far').waitFor({ state: 'attached' });
		for (const id of ['in', 'mid', 'far'])
			expect((await box(bub(page, id))).width).toBeGreaterThanOrEqual(44);
		const font = await bub(page, 'mid').evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
		expect(font).toBeGreaterThanOrEqual(12);
		// the top left of the arrangement is in view
		const cb = await box(cloud(page));
		const m = await box(bub(page, 'm'));
		expect(m.x).toBeGreaterThanOrEqual(cb.x);
		expect(m.y).toBeGreaterThanOrEqual(cb.y);
		const left = () => cloud(page).evaluate((e) => e.scrollLeft);
		expect(await left()).toBe(0);
		const farX = (await box(bub(page, 'far'))).x;
		const from = { x: cb.x + cb.width - 40, y: cb.y + cb.height - 60 };
		await touchDrag(page, from, [{ x: from.x - 250, y: from.y }], 10, 0);
		await expect.poll(left).toBeGreaterThan(50);
		expect((await box(bub(page, 'far'))).x).toBeLessThan(farX - 50);
		await expect(sheet(page)).toHaveCount(0);
	});

	test('+ Tag while zoomed goes inside', async ({ page }) => {
		await page.locator(label('illuminate')).tap();
		await plus(page).tap();
		const name = sheet(page).getByRole('textbox', { name: 'Name' });
		await expect(name).toBeFocused();
		await name.fill('fresh');
		await sheet(page).getByRole('button', { name: 'Done' }).tap();
		await expect(
			cloud(page).locator('[data-t][data-in="illuminate"]', { hasText: 'fresh' })
		).toBeVisible();
		await crumbs(page).getByRole('button', { name: 'All tags' }).tap();
		await expect(
			cloud(page).locator('[data-t][data-in="illuminate"]', { hasText: 'fresh' })
		).toBeVisible();
	});

	test('Done beside the name saves a new tag', async ({ page }) => {
		await plus(page).tap();
		await page.keyboard.type('reading');
		await sheet(page).getByRole('button', { name: 'Done' }).tap();
		await expect(sheet(page)).toHaveCount(0);
		await expect(cloud(page).locator('[data-t]', { hasText: 'reading' })).toBeVisible();
	});

	test('+ Tag left unnamed disappears on Done', async ({ page }) => {
		const count = await cloud(page).locator('[data-t]').count();
		await plus(page).tap();
		await expect(sheet(page).getByRole('textbox', { name: 'Name' })).toBeFocused();
		await expect(cloud(page).locator('[data-t]')).toHaveCount(count + 1);
		await sheet(page).getByRole('button', { name: 'Done' }).tap();
		await expect(sheet(page)).toHaveCount(0);
		await expect(cloud(page).locator('[data-t]')).toHaveCount(count);
	});

	test('a new tag recolored, then left unnamed, cannot come back', async ({ page }) => {
		const count = await cloud(page).locator('[data-t]').count();
		await plus(page).tap();
		await sheet(page).getByRole('button', { name: 'red' }).tap();
		await expect(page.locator('.toast')).toBeVisible();
		await sheet(page).getByRole('button', { name: 'Done' }).tap();
		await expect(cloud(page).locator('[data-t]')).toHaveCount(count);
		await expect(page.locator('.toast')).toHaveCount(0);
		await expect(page.locator('.bar').getByRole('button', { name: 'Undo' })).toBeDisabled();
		await expect(page.locator('.bar').getByRole('button', { name: 'Redo' })).toBeDisabled();
	});

	test('there is no + Group on the phone', async ({ page }) => {
		await expect(page.locator('.bar').getByRole('button', { name: '+ Group' })).toHaveCount(0);
	});
});

test.describe('same circles on phone and desktop', () => {
	const SEED = [
		tag('m', { x: 40, y: 40 }),
		tag('a', { parent: 'm', px: -0.3, py: 0.1 }),
		tag('b', { parent: 'm', px: 0.35, py: -0.2, order: 1 }),
		tag('c', { parent: 'm', order: 2 }),
		tag('n', { x: 500, y: 300, order: 1 })
	];

	test('a zoomed bubble holds its tags where the geometry puts them', async ({ page }, info) => {
		await openTags(page, SEED);
		const root = page.locator(info.project.name === 'phone' ? '[data-tagsheet]' : '[data-canvas]');
		const t = (id: string) => root.locator(`[data-t="${id}"]`);
		await t('a').waitFor();
		if (info.project.name === 'phone') await t('m').locator('> .cv-label').tap();
		else {
			const b = await box(t('m'));
			await page.mouse.dblclick(b.x + b.width / 2, b.y + 10);
		}
		const lv = await box(root.locator('[data-level]'));
		const R = lv.width / 2;
		const want = placeChildren(SEED as unknown as Tag[], 'm');
		for (const id of ['a', 'b', 'c']) {
			const b = await box(t(id));
			const got = {
				px: (b.x + b.width / 2 - (lv.x + R)) / R,
				py: (b.y + b.height / 2 - (lv.y + R)) / R
			};
			expect(got.px).toBeCloseTo(want.get(id)!.px, 2);
			expect(got.py).toBeCloseTo(want.get(id)!.py, 2);
		}
	});
});

test.describe('shown color', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	const note = (id: string, tags: string[]): Seed => ({
		id,
		type: 'plain',
		content: id,
		title: '',
		createdAt: 1,
		editedAt: Date.now(),
		tags,
		order: 1,
		archived: false,
		trashedAt: null,
		triage: 'on',
		triageDue: Date.now() + 30 * 86_400_000,
		snoozeStep: 0,
		deleted: false,
		fieldTimes: {}
	});

	test('an umbrella tag is fainter than its leaf', async ({ page }) => {
		await page.goto('/');
		await page.locator('[data-rail]').waitFor();
		await page.waitForFunction(() => '__seed' in window);
		await page.evaluate(
			([n, t]) => (window as any).__seed(n, t),
			[
				[note('in-a', ['a']), note('in-b', ['b'])],
				[tag('a'), tag('b', { parent: 'a' })]
			]
		);
		const rail = page.locator('[data-rail]');
		// the row's --c is the shown color; resolve it to opaque rgb and measure its chroma
		const chroma = (id: string) =>
			rail.locator(`[data-id="${id}"]`).evaluate((el) => {
				const c = getComputedStyle(el).getPropertyValue('--c');
				const probe = document.createElement('i');
				probe.style.color = c;
				document.body.append(probe);
				const resolved = getComputedStyle(probe).color;
				probe.remove();
				const cv = document.createElement('canvas');
				cv.width = cv.height = 1;
				const cx = cv.getContext('2d')!;
				cx.fillStyle = resolved;
				cx.fillRect(0, 0, 1, 1);
				const [r, g, b] = cx.getImageData(0, 0, 1, 1).data;
				return Math.max(r, g, b) - Math.min(r, g, b);
			});
		const umbrella = await chroma('in-a');
		const leaf = await chroma('in-b');
		expect(leaf).toBeGreaterThan(100);
		expect(umbrella).toBeGreaterThan(0);
		expect(umbrella).toBeLessThan(leaf * 0.9);
	});
});

test.describe('pills, edges and the tag menu', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	const DAY = 86_400_000;
	const NOW = Date.now();
	const mk = (id: string, tags: string[]): Seed => ({
		id,
		type: 'plain',
		content: id,
		title: '',
		createdAt: NOW - DAY,
		editedAt: NOW - 1000,
		tags,
		order: 1,
		archived: false,
		trashedAt: null,
		triage: 'on',
		triageDue: NOW + 30 * DAY,
		snoozeStep: 0,
		deleted: false,
		fieldTimes: {}
	});
	const NEST = [tag('a'), tag('b', { parent: 'a' }), tag('c', { parent: 'b' })];

	async function seedNotes(page: Page, notes: Seed[], tags: Seed[] = NEST) {
		await page.goto('/');
		await page.locator('[data-rail]').waitFor();
		await page.waitForFunction(() => '__seed' in window);
		await page.evaluate(([n, t]) => (window as any).__seed(n, t), [notes, tags]);
	}
	const shown = (l: Locator) => l.evaluate((el) => getComputedStyle(el).getPropertyValue('--c'));

	async function openMenu(page: Page) {
		await page.locator('[data-rail] [data-id="n"]').click();
		await page.getByRole('button', { name: 'Note tags' }).click();
		return page.getByRole('menu', { name: 'Tags' });
	}

	test('a pill shows a dot per outer tag', async ({ page }) => {
		await seedNotes(page, [mk('n', ['c'])]);
		const menu = await openMenu(page);
		const opt = (name: string) => menu.getByRole('menuitemcheckbox', { name });
		const dots = opt('c').locator('.dot');
		await expect(dots).toHaveCount(2);
		expect(await shown(dots.nth(0))).toBe(await shown(opt('a').locator('.tag')));
		expect(await shown(dots.nth(1))).toBe(await shown(opt('b').locator('.tag')));
		await expect(opt('a').locator('.dot')).toHaveCount(0);
		// the note's tag line carries them too
		await expect(page.locator('[data-meta-line] .dot')).toHaveCount(2);
		// and the row's tag pill
		await expect(page.locator('[data-rail] [data-id="n"] .m .dot')).toHaveCount(2);
	});

	test('a row edge has a stripe per level', async ({ page }) => {
		await seedNotes(page, [mk('n', ['c']), mk('top', ['a']), mk('none', [])]);
		const row = (id: string) => page.locator(`[data-rail] [data-id="${id}"]`);
		const stripes = row('n').locator('.edge > span');
		await expect(stripes).toHaveCount(3);
		for (const s of await stripes.all()) expect((await s.boundingBox())!.width).toBe(4);
		const xs = await Promise.all((await stripes.all()).map(async (s) => (await box(s)).x));
		expect(xs).toEqual([...xs].sort((p, q) => p - q));
		const edge = await box(row('n').locator('.edge'));
		expect((await box(row('n').locator('.t'))).x).toBeGreaterThanOrEqual(edge.x + edge.width);
		await expect(row('top').locator('.edge > span')).toHaveCount(1);
		await expect(row('none').locator('.edge')).toHaveCount(0);
	});

	test('the tag menu lists nested tags as a tree', async ({ page }) => {
		await seedNotes(page, [mk('n', [])]);
		const menu = await openMenu(page);
		const opts = menu.getByRole('menuitemcheckbox');
		await expect(opts).toHaveText([/a/, /b/, /c/]);
		const xs = await Promise.all(
			(await opts.all()).map(async (o) => (await box(o.locator('.tag'))).x)
		);
		expect(xs[1]).toBeGreaterThan(xs[0]);
		expect(xs[2]).toBeGreaterThan(xs[1]);
		await expect(menu.getByRole('menuitemradio')).toHaveText(/Stream/);
	});

	test('a new tag from the menu goes inside the highlighted tag', async ({ page }) => {
		await seedNotes(page, [mk('n', [])]);
		const menu = await openMenu(page);
		const field = menu.getByRole('textbox', { name: 'New tag' });
		await menu.getByRole('menuitemcheckbox', { name: 'b' }).hover();
		await field.fill('inner');
		await field.press('Enter');
		const inner = menu.getByRole('menuitemcheckbox', { name: 'inner' });
		await expect(inner.locator('.dot')).toHaveCount(2);
		// nothing under the mouse: top level
		await page.mouse.move(0, 0);
		await field.fill('outer');
		await field.press('Enter');
		await expect(menu.getByRole('menuitemcheckbox', { name: 'outer' }).locator('.dot')).toHaveCount(
			0
		);
	});

	test('a new tag goes inside the option that last had keyboard focus', async ({ page }) => {
		await seedNotes(page, [mk('n', [])]);
		const menu = await openMenu(page);
		await page.mouse.move(0, 0);
		await menu.getByRole('menuitemcheckbox', { name: 'b' }).focus();
		const field = menu.getByRole('textbox', { name: 'New tag' });
		await field.focus();
		await field.fill('kbd');
		await field.press('Enter');
		await expect(menu.getByRole('menuitemcheckbox', { name: 'kbd' }).locator('.dot')).toHaveCount(
			2
		);
	});

	test('a new tag goes inside the option just clicked under the mouse', async ({ page }) => {
		await seedNotes(page, [mk('n', [])]);
		const menu = await openMenu(page);
		await menu.getByRole('menuitemcheckbox', { name: 'a' }).click();
		const field = menu.getByRole('textbox', { name: 'New tag' });
		await field.fill('clicked');
		await field.press('Enter');
		await expect(
			menu.getByRole('menuitemcheckbox', { name: 'clicked' }).locator('.dot')
		).toHaveCount(1);
	});
});
