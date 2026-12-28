import { expect, test, type Locator, type Page } from '@playwright/test';
import { fingerDown, fingerMove, fingerUp, touchDrag } from './touch';

const DAY = 86_400_000;
const T = Date.now();

type Seed = Record<string, unknown>;

/** Not snoozed: new, waiting for triage. */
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
	triage: 'new',
	triageDue: T + DAY,
	snoozeStep: 0,
	deleted: false,
	fieldTimes: {},
	...over
});
const snoozed = { triage: 'on', triageDue: T + 30 * DAY };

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
const space = (page: Page) => page.locator('[data-tagspace]');
const bub = (page: Page, id: string) => page.locator(`[data-bub="${id}"]`);
const act = (page: Page, key: string) => page.locator(`[data-act="${key}"]`);
const editor = (page: Page) => page.locator('[data-bubedit]');
const nameField = (page: Page) => page.getByRole('textbox', { name: 'Tag name' });
const tagsOf = (page: Page, id: string) =>
	row(page, id)
		.first()
		.locator('.tag')
		.evaluateAll((els) => els.map((e) => e.textContent?.trim()));
const stored = (page: Page) =>
	page.evaluate(() =>
		((window as any).__tags() as { id: string; name: string; color: string; parent: string }[]).map(
			(t) => ({ id: t.id, name: t.name, color: t.color, parent: t.parent })
		)
	);
/** The ids of the bubbles at the top layer, in shown order. */
const topBubbles = (page: Page) =>
	page
		.locator('[data-tagspace] > .ts-cloud > [data-bub]')
		.evaluateAll((els) => els.map((e) => e.getAttribute('data-bub')));

async function mid(l: Locator, fx = 0.5, fy = 0.5) {
	const b = (await l.boundingBox())!;
	return { x: b.x + b.width * fx, y: b.y + b.height * fy };
}

/** Picks a row up with the mouse, past the slop, and waits for the bubbles. */
async function lift(page: Page, from: Locator) {
	const a = await mid(from);
	await page.mouse.move(a.x, a.y);
	await page.mouse.down();
	await page.mouse.move(a.x + 4, a.y + 10, { steps: 3 });
	await expect(space(page)).toBeVisible();
}
/** Carries the lifted row to a point and lets go. */
async function carry(page: Page, to: Locator | { x: number; y: number }) {
	const b = 'x' in to ? to : await mid(to);
	await page.mouse.move(b.x, b.y, { steps: 12 });
	await page.waitForTimeout(50);
	// Chromium answers a drop with the operation from the previous dragover
	await page.mouse.move(b.x + 1, b.y);
	await page.mouse.up();
}

test.describe('dragging into the bubbles, desktop', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('a drag opens the bubbles over the note pane at once, with no Tag zone', async ({
		page
	}) => {
		await seed(page, [note('a')], [tag('lab')]);
		await lift(page, row(page, 'a'));
		await expect(page.locator('[data-tagzone]')).toHaveCount(0);
		const s = (await space(page).boundingBox())!;
		const r = (await rail(page).boundingBox())!;
		expect(s.x).toBeGreaterThanOrEqual(r.x + r.width - 1);
		await expect(rail(page)).toBeVisible();
		await expect(page.locator('.ts-chip')).toHaveCount(0);
		await carry(page, bub(page, 'lab'));
		await expect(space(page)).toHaveCount(0);
		expect(await tagsOf(page, 'a')).toEqual(['lab']);
	});

	test('a drop on a bubble keeps the tags the note had', async ({ page }) => {
		await seed(
			page,
			[note('a', { tags: ['home'] })],
			[tag('lab'), tag('home', { color: 'green' })]
		);
		await lift(page, row(page, 'a'));
		await carry(page, bub(page, 'lab'));
		await expect.poll(async () => (await tagsOf(page, 'a')).sort()).toEqual(['home', 'lab']);
	});

	test('a drop on + New makes a tag with the note on it and edits it there', async ({ page }) => {
		await seed(page, [note('a')], [tag('lab')]);
		await lift(page, row(page, 'a'));
		await carry(page, bub(page, '@new'));
		await expect(editor(page)).toBeVisible();
		await expect(nameField(page)).toBeFocused();
		await page.keyboard.type('garden');
		await editor(page).getByRole('button', { name: 'green' }).click();
		await page.keyboard.press('Enter');
		await expect(space(page)).toHaveCount(0);
		expect(await tagsOf(page, 'a')).toEqual(['garden']);
		expect((await stored(page)).find((t) => t.name === 'garden')?.color).toBe('green');
	});

	test('Esc on a new tag left empty takes it back, note untagged', async ({ page }) => {
		await seed(page, [note('a')], [tag('lab')]);
		await lift(page, row(page, 'a'));
		await carry(page, bub(page, '@new'));
		await expect(nameField(page)).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(editor(page)).toHaveCount(0);
		expect((await stored(page)).map((t) => t.id)).toEqual(['lab']);
		expect(await tagsOf(page, 'a')).toEqual([]);
	});

	test('Archive and Trash take the drop; Unsnooze shows only for a snoozed note', async ({
		page
	}) => {
		await seed(page, [note('a'), note('b', { editedAt: T - 2000 })]);
		await lift(page, row(page, 'a'));
		await expect(act(page, 'archive')).toBeVisible();
		await expect(act(page, 'trash')).toBeVisible();
		await expect(act(page, 'unsnooze')).toHaveCount(0);
		await carry(page, act(page, 'archive'));
		await expect(space(page)).toHaveCount(0);
		await expect(row(page, 'a')).toHaveCount(0);
		await expect(page.locator('.toast')).toHaveCount(0);
		await lift(page, row(page, 'b'));
		const tr = await mid(act(page, 'trash'));
		await page.mouse.move(tr.x, tr.y, { steps: 10 });
		// Chromium sends the dragover for where the mouse rests with the next move
		await page.mouse.move(tr.x + 1, tr.y);
		await expect(act(page, 'trash')).toHaveClass(/hot/);
		await carry(page, act(page, 'trash'));
		await expect(row(page, 'b')).toHaveCount(0);
		await page.locator('[data-archive-tab]').click();
		await expect(row(page, 'a')).toHaveCount(1);
		await page.getByRole('button', { name: 'Trash' }).click();
		await expect(row(page, 'b')).toHaveCount(1);
	});

	test('Pin puts the note on the shelf; dragged again it offers Unpin', async ({ page }) => {
		await seed(page, [note('a'), note('b', { editedAt: T - 2000 })]);
		await lift(page, row(page, 'b'));
		await expect(act(page, 'unpin')).toHaveCount(0);
		await carry(page, act(page, 'pin'));
		await expect(space(page)).toHaveCount(0);
		await expect(page.locator('.shelf [data-id="b"]')).toHaveCount(1);
		await lift(page, row(page, 'b'));
		await expect(act(page, 'pin')).toHaveCount(0);
		await carry(page, act(page, 'unpin'));
		await expect(page.locator('.shelf')).toHaveCount(0);
		await page.keyboard.press('Control+z');
		await expect(page.locator('.shelf [data-id="b"]')).toHaveCount(1);
	});

	test('Unsnooze brings a snoozed note back, undoable', async ({ page }) => {
		await seed(page, [note('a', snoozed)]);
		await expect(row(page, 'a')).toHaveAttribute('data-later', '');
		await lift(page, row(page, 'a'));
		await carry(page, act(page, 'unsnooze'));
		await expect(space(page)).toHaveCount(0);
		await expect(row(page, 'a')).not.toHaveAttribute('data-later', '');
		await page.keyboard.press('Control+z');
		await expect(row(page, 'a')).toHaveAttribute('data-later', '');
	});

	test('a picked group goes together: to a bubble, then to the Archive', async ({ page }) => {
		await seed(
			page,
			[note('a'), note('b', { editedAt: T - 2000 }), note('c', { editedAt: T - 3000 })],
			[tag('lab')]
		);
		for (const id of ['a', 'b']) await row(page, id).click({ modifiers: ['ControlOrMeta'] });
		await lift(page, row(page, 'a'));
		await carry(page, bub(page, 'lab'));
		await expect.poll(() => tagsOf(page, 'a')).toEqual(['lab']);
		expect(await tagsOf(page, 'b')).toEqual(['lab']);
		expect(await tagsOf(page, 'c')).toEqual([]);
		await lift(page, row(page, 'b'));
		await carry(page, act(page, 'archive'));
		await expect(row(page, 'a')).toHaveCount(0);
		await expect(row(page, 'b')).toHaveCount(0);
		await expect(row(page, 'c')).toHaveCount(1);
	});

	test('the list still takes drops: a project header tags, and the bubbles close', async ({
		page
	}) => {
		await seed(page, [note('a')], [tag('work')]);
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		await rail(page).locator('[data-stream]').click();
		await lift(page, row(page, 'a'));
		await carry(page, rail(page).locator('[data-tag="work"]'));
		await expect(space(page)).toHaveCount(0);
		await expect(rail(page).locator('.blob:has(> [data-tag="work"]) > [data-id="a"]')).toHaveCount(
			1
		);
	});

	test('Esc mid-drag closes the bubbles and changes nothing', async ({ page }) => {
		await seed(page, [note('a')], [tag('lab')]);
		await lift(page, row(page, 'a'));
		const at = await mid(bub(page, 'lab'));
		await page.mouse.move(at.x, at.y, { steps: 8 });
		await page.keyboard.press('Escape');
		await expect(space(page)).toHaveCount(0);
		await page.mouse.up();
		expect(await tagsOf(page, 'a')).toEqual([]);
	});
});

test.describe('editing tags in the bubbles', () => {
	async function openTap(page: Page, tags: Seed[]) {
		await seed(page, [note('n')], tags);
		await page.waitForFunction(() => '__openTagSpace' in window);
		await page.evaluate(() => (window as any).__openTagSpace('n', 'tap'));
		await space(page).waitFor();
	}
	/** Right-click on desktop, long-press on the phone. */
	async function openEditor(page: Page, id: string, phone: boolean) {
		if (phone) {
			const at = await mid(bub(page, id).locator(':scope > span').first());
			await touchDrag(page, at, [], 1, 650);
		} else
			await bub(page, id).locator(':scope > span').first().click({ button: 'right', force: true });
		await expect(editor(page)).toBeVisible();
	}

	test('+ New edits the new tag in place: name, color, inside', async ({ page }) => {
		await openTap(page, [tag('work'), tag('home', { color: 'green' })]);
		await bub(page, '@new').click({ force: true });
		await expect(nameField(page)).toBeFocused();
		await nameField(page).fill('garden');
		// the bubble shows the name as it is typed
		await expect(space(page).locator('[data-bub]', { hasText: 'garden' })).toHaveCount(1);
		await editor(page).getByRole('button', { name: 'pink' }).click();
		await editor(page).getByRole('button', { name: 'home' }).click();
		await editor(page).getByRole('button', { name: 'Done' }).click();
		await expect(editor(page)).toHaveCount(0);
		await expect(space(page)).toBeVisible();
		const g = (await stored(page)).find((t) => t.name === 'garden')!;
		expect([g.color, g.parent]).toEqual(['pink', 'home']);
		// on the note, inside home
		await expect(bub(page, 'home').locator(`[data-bub="${g.id}"]`)).toHaveClass(/on/);
	});

	test('right-click (long-press on the phone) edits a tag; Ctrl+Z undoes', async ({
		page
	}, info) => {
		const phone = info.project.name === 'phone';
		await openTap(page, [tag('work'), tag('home', { color: 'green', order: 1 })]);
		await openEditor(page, 'home', phone);
		await expect(nameField(page)).toHaveValue('home');
		await editor(page).getByRole('button', { name: 'orange' }).click();
		await editor(page).getByRole('button', { name: 'work' }).click();
		await nameField(page).fill('house');
		await nameField(page).press('Enter');
		await expect(editor(page)).toHaveCount(0);
		// nothing was tagged by it
		await expect(bub(page, 'home')).not.toHaveClass(/on/);
		const h = (await stored(page)).find((t) => t.id === 'home')!;
		expect(h).toEqual({ id: 'home', name: 'house', color: 'orange', parent: 'work' });
		await expect(bub(page, 'work').locator('[data-bub="home"]')).toHaveText('house');
		if (phone) return;
		await page.keyboard.press('Control+z');
		await expect
			.poll(async () => (await stored(page)).find((t) => t.id === 'home')!.name)
			.toBe('home');
	});

	test('Inside offers neither the tag itself nor what it holds', async ({ page }, info) => {
		await openTap(page, [tag('work'), tag('sub', { parent: 'work' }), tag('home', { order: 1 })]);
		await openEditor(page, 'work', info.project.name === 'phone');
		const inside = editor(page).locator('[data-inside]');
		await expect(inside.getByRole('button', { name: 'Top' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await expect(inside.getByRole('button', { name: 'home' })).toHaveCount(1);
		await expect(inside.getByRole('button', { name: 'sub' })).toHaveCount(0);
		await expect(inside.getByRole('button', { name: 'work' })).toHaveCount(0);
	});

	test('drag a bubble beside another to reorder, into one to nest', async ({ page }, info) => {
		const phone = info.project.name === 'phone';
		await openTap(page, [tag('a'), tag('b', { order: 1 }), tag('c', { order: 2 })]);
		expect(await topBubbles(page)).toEqual(['a', 'b', 'c', '@new']);
		const drag = async (id: string, to: { x: number; y: number }) => {
			const from = await mid(bub(page, id));
			if (phone) return touchDrag(page, from, [to, { hold: 100 }], 10, 650);
			await page.mouse.move(from.x, from.y);
			await page.mouse.down();
			await page.mouse.move(to.x, to.y, { steps: 10 });
			await page.mouse.up();
		};
		await drag('c', await mid(bub(page, 'a'), 0.1));
		await expect.poll(() => topBubbles(page)).toEqual(['c', 'a', 'b', '@new']);
		await expect(editor(page)).toHaveCount(0);
		await drag('b', await mid(bub(page, 'a')));
		await expect(bub(page, 'a').locator('[data-bub="b"]')).toHaveCount(1);
		expect((await stored(page)).find((t) => t.id === 'b')!.parent).toBe('a');
		// a drag is not a tap: nothing was tagged
		await expect(space(page).locator('[data-bub].on')).toHaveCount(0);
	});
});

test.describe('dragging into the bubbles, phone', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone'));

	test('the bubble sheet has Archive and Trash along its bottom, above the tab bar', async ({
		page
	}) => {
		await seed(page, [note('a'), note('b', { editedAt: T - 2000 })]);
		await touchDrag(page, '[data-rail] [data-id="a"]', [
			'[data-tagzone]',
			'[data-act="archive"]',
			{ hold: 150 }
		]);
		await expect(space(page)).toHaveCount(0);
		await expect(row(page, 'a')).toHaveCount(0);
		await touchDrag(page, '[data-rail] [data-id="b"]', [
			'[data-tagzone]',
			'[data-act="trash"]',
			{ hold: 150 }
		]);
		await expect(row(page, 'b')).toHaveCount(0);
		await page.locator('[data-archive-tab]').click();
		await expect(row(page, 'a')).toHaveCount(1);
	});

	test('Unsnooze shows for a snoozed note, clear of the tab bar, and brings it back', async ({
		page
	}) => {
		await seed(page, [note('a', snoozed)]);
		await expect(row(page, 'a')).toHaveAttribute('data-later', '');
		const from = await mid(row(page, 'a'));
		await fingerDown(page, from);
		await page.waitForTimeout(520);
		const zone = await mid(page.locator('[data-tagzone]'));
		await fingerMove(page, from, zone);
		await expect(act(page, 'unsnooze')).toBeVisible();
		const u = (await act(page, 'unsnooze').boundingBox())!;
		const bar = (await page.locator('[data-tabbar]').boundingBox())!;
		expect(u.y + u.height).toBeLessThanOrEqual(bar.y);
		const to = await mid(act(page, 'unsnooze'));
		await fingerMove(page, zone, to);
		await expect(act(page, 'unsnooze')).toHaveClass(/hot/);
		await fingerUp(page);
		await expect(space(page)).toHaveCount(0);
		await expect(row(page, 'a')).not.toHaveAttribute('data-later', '');
	});
});
