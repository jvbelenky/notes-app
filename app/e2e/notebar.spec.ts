import { expect, test, type Page } from '@playwright/test';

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
	triage: 'new',
	triageDue: 0,
	snoozeStep: 0,
	deleted: false,
	fieldTimes: {},
	...over
});

async function seed(page: Page, notes: Seed[], tags: Seed[] = []) {
	await page.goto('/');
	await page.locator('[data-rail]').waitFor();
	await page.waitForFunction(() => '__seed' in window);
	await page.evaluate(([n, t]) => (window as any).__seed(n, t), [notes, tags]);
}

const editor = (page: Page) => page.getByRole('textbox', { name: 'Note', exact: true });
const rail = (page: Page) => page.locator('[data-rail]');
const row = (page: Page, id: string) => rail(page).locator(`[data-id="${id}"]`);
const ids = (page: Page) =>
	rail(page)
		.locator('[data-id]')
		.evaluateAll((els) => els.map((e) => e.getAttribute('data-id')));
const bar = (page: Page) => page.locator('[data-main] .bar');
const barBtn = (page: Page, name: string) => bar(page).getByRole('button', { name, exact: true });
const idbNote = (page: Page, id: string) =>
	page.evaluate(
		(id) =>
			new Promise<any>((resolve) => {
				const open = indexedDB.open('notes');
				open.onsuccess = () => {
					const get = open.result.transaction('notes').objectStore('notes').get(id);
					get.onsuccess = () => resolve(get.result);
				};
			}),
		id
	);

test.describe('note bar, desktop', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('type switch on the left with words; Snooze, Pin, Archive, Trash, ⋯ on the right', async ({
		page
	}) => {
		await seed(page, [note('a')]);
		await row(page, 'a').click();
		const sw = bar(page).locator('[data-type-switch]');
		await expect(sw).toHaveText('PlainRichBoard');
		await expect(barBtn(page, 'Outline')).toHaveCount(0);
		await expect(bar(page).getByRole('button', { name: 'Note tags' })).toHaveCount(0);
		const names = await bar(page)
			.getByRole('button')
			.evaluateAll((els) =>
				els.filter((e) => (e as HTMLElement).offsetParent).map((e) => e.getAttribute('aria-label'))
			);
		expect(names).toEqual([
			'Plain text',
			'Rich text',
			'Board',
			'Snooze',
			'Pin',
			'Archive',
			'Trash',
			'Note menu'
		]);
		await expect(barBtn(page, 'Snooze')).toHaveText('Snooze');
		const s = (await sw.boundingBox())!;
		const z = (await barBtn(page, 'Snooze').boundingBox())!;
		expect(s.x).toBeLessThan(z.x);
	});

	test('Snooze is one click on a fresh note, and the note stays', async ({ page }) => {
		await page.goto('/');
		await page.getByRole('button', { name: 'New note' }).click();
		await editor(page).fill('call the bank');
		await barBtn(page, 'Snooze').click();
		await expect(page.getByRole('menu')).toHaveCount(0);
		await expect(page.locator('[data-meta]')).toContainText('· back');
		const cur = rail(page).locator('[aria-current="true"]');
		await expect(cur).toHaveAttribute('data-snoozed', '');
		const id = (await cur.getAttribute('data-id'))!;
		await expect.poll(async () => (await idbNote(page, id)).triage).toBe('on');
		// a new note after it does not take its place
		await page.keyboard.press('Control+n');
		await expect(row(page, id)).toHaveCount(1);
	});

	test('a blank new note can be snoozed, and keeps it once typed into', async ({ page }) => {
		await page.goto('/');
		await page.getByRole('button', { name: 'New note' }).click();
		await barBtn(page, 'Snooze').click();
		await editor(page).fill('later thing');
		await expect(page.locator('[data-meta]')).toContainText('· back');
	});

	test('Pin puts the note on top of Recent, and Unpin puts it back', async ({ page }) => {
		await seed(page, [
			note('new', { editedAt: T - 1000 }),
			note('mid', { editedAt: T - 2000 }),
			note('old', { editedAt: T - 3000 })
		]);
		await row(page, 'old').click();
		await barBtn(page, 'Pin').click();
		await expect(barBtn(page, 'Unpin')).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(() => ids(page)).toEqual(['old', 'new', 'mid']);
		await expect(row(page, 'old')).toHaveClass(/pinned/);
		await expect(row(page, 'old')).not.toContainText('Pin');
		// Projects keeps its own order
		await page.getByRole('button', { name: 'Projects' }).click();
		await expect(rail(page).locator('.pinned')).toHaveCount(0);
		await page.getByRole('button', { name: 'Recent' }).click();
		expect((await idbNote(page, 'old')).editedAt).toBe(T - 3000);
		await barBtn(page, 'Unpin').click();
		await expect.poll(() => ids(page)).toEqual(['new', 'mid', 'old']);
	});

	test('Archive and Trash follow the note’s place', async ({ page }) => {
		await seed(page, [note('a'), note('b', { editedAt: T - 5000 })]);
		await row(page, 'a').click();
		await barBtn(page, 'Archive').click();
		await expect(row(page, 'a')).toHaveCount(0);
		await page.locator('[data-tabbar]').getByRole('button', { name: 'Archive' }).click();
		await row(page, 'a').click();
		await expect(barBtn(page, 'Snooze')).toHaveCount(0);
		await expect(barBtn(page, 'Restore')).toBeVisible();
		await barBtn(page, 'Trash').click();
		await expect(row(page, 'a')).toHaveCount(0);
		await page.getByRole('button', { name: 'Trash' }).click();
		await row(page, 'a').click();
		await expect(barBtn(page, 'Restore')).toBeVisible();
		await barBtn(page, 'Delete for good').click();
		await expect(row(page, 'a')).toHaveCount(0);
		expect((await idbNote(page, 'a')).deleted).toBe(true);
	});

	test('Trash from a live note goes straight to the Trash', async ({ page }) => {
		await seed(page, [note('a'), note('b', { editedAt: T - 5000 })]);
		await row(page, 'a').click();
		await barBtn(page, 'Trash').click();
		await expect(row(page, 'a')).toHaveCount(0);
		await expect.poll(async () => (await idbNote(page, 'a')).trashedAt).not.toBeNull();
	});

	test('the ⋯ menu has Outline, and no Archive or Trash', async ({ page }) => {
		await seed(page, [note('a')]);
		await row(page, 'a').click();
		await barBtn(page, 'Note menu').click();
		const menu = page.getByRole('menu', { name: 'Note' });
		await expect(menu.getByRole('menuitem', { name: 'Outline' })).toBeDisabled();
		await expect(menu.getByRole('menuitem', { name: 'Move to Archive' })).toBeHidden();
		await expect(menu.getByRole('menuitem', { name: 'Move to Trash' })).toBeHidden();
	});

	test('tags sit under the title: + Tag opens the menu, a chip opens it too', async ({ page }) => {
		await seed(
			page,
			[note('a')],
			[
				{
					id: 'w',
					name: 'work',
					color: 'blue',
					parent: null,
					group: false,
					order: 0,
					x: null,
					y: null
				}
			]
		);
		await row(page, 'a').click();
		const line = page.locator('[data-main] [data-meta-line]');
		await expect(line).not.toContainText('Stream');
		await line.getByRole('button', { name: 'Note tags' }).click();
		const menu = page.getByRole('menu', { name: 'Tags' });
		await menu.getByRole('menuitemcheckbox', { name: 'work' }).click();
		await page.keyboard.press('Escape');
		await expect(menu).toHaveCount(0);
		const chip = line.getByRole('button', { name: 'work' });
		await expect(chip).toBeVisible();
		await chip.click();
		await expect(menu).toBeVisible();
		const m = (await menu.boundingBox())!;
		const c = (await chip.boundingBox())!;
		expect(m.y).toBeGreaterThan(c.y);
		expect(Math.abs(m.x - c.x)).toBeLessThan(2);
	});
});

test.describe('row hover actions, desktop', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('a live row pins and trashes from its hover actions', async ({ page }) => {
		await seed(page, [note('a', { editedAt: T - 1000 }), note('b', { editedAt: T - 2000 })]);
		await row(page, 'b').hover();
		await row(page, 'b').getByRole('button', { name: 'Pin' }).click();
		await expect.poll(() => ids(page)).toEqual(['b', 'a']);
		await expect(row(page, 'b')).toHaveClass(/pinned/);
		await row(page, 'b').hover();
		await row(page, 'b').getByRole('button', { name: 'Unpin' }).click();
		await expect.poll(() => ids(page)).toEqual(['a', 'b']);
		await row(page, 'a').hover();
		await row(page, 'a').getByRole('button', { name: 'Move to Trash' }).click();
		await expect.poll(() => ids(page)).toEqual(['b']);
		await expect.poll(async () => (await idbNote(page, 'a')).trashedAt).not.toBeNull();
	});

	test('pinned notes come first, newest edit first among them, snoozed ones still faded', async ({
		page
	}) => {
		await seed(page, [
			note('a', { editedAt: T - 1000 }),
			note('p1', { editedAt: T - 5000, pinned: true }),
			note('p2', { editedAt: T - 3000, pinned: true, triage: 'on', triageDue: T + 30 * DAY }),
			note('b', { editedAt: T - 4000 })
		]);
		await expect.poll(() => ids(page)).toEqual(['p2', 'p1', 'a', 'b']);
		await expect(row(page, 'p2')).toHaveAttribute('data-snoozed', '');
		await expect(rail(page)).not.toContainText('Later');
		// the pinned rows sit together on a raised shelf, nothing else on it
		const shelf = rail(page).locator('[data-pinned]');
		await expect(shelf.locator('[data-id]')).toHaveCount(2);
		await expect(shelf).toHaveCSS('border-top-left-radius', '8px');
		await expect(shelf).toHaveCSS('border-top-width', '1px');
		await expect(shelf).toHaveText(/^\s*p2.*p1.*$/s);
	});

	test('tucking snoozes away tucks a snoozed pin too; a live pin stays on the shelf', async ({
		page
	}) => {
		await seed(page, [
			note('a', { editedAt: T - 1000 }),
			note('p1', { editedAt: T - 5000, pinned: true }),
			note('p2', { editedAt: T - 3000, pinned: true, triage: 'on', triageDue: T + 30 * DAY })
		]);
		await page.getByRole('button', { name: 'Settings' }).first().click();
		await page
			.getByRole('dialog', { name: 'Settings' })
			.getByRole('group', { name: 'Snoozed notes' })
			.getByRole('button', { name: 'Tuck away' })
			.click();
		await page.keyboard.press('Escape');
		await expect.poll(() => ids(page)).toEqual(['p1', 'a']);
		await expect(rail(page).locator('[data-pinned] [data-id]')).toHaveCount(1);
	});
});

test.describe('pinned shelf, phone', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone'));

	test('pinned notes sit on the shelf at the top of the phone list', async ({ page }) => {
		await seed(page, [
			note('a', { editedAt: T - 1000 }),
			note('p', { editedAt: T - 9000, pinned: true })
		]);
		await expect.poll(() => ids(page)).toEqual(['p', 'a']);
		await expect(rail(page).locator('[data-pinned] [data-id]')).toHaveCount(1);
	});
});

test.describe('note bar, phone', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone'));

	test('the bar keeps to ‹ Notes, the type icons, Snooze and ⋯; the rest is in ⋯', async ({
		page
	}) => {
		await seed(page, [note('a'), note('b', { editedAt: T - 5000 })]);
		await row(page, 'a').click();
		const names = await bar(page)
			.getByRole('button')
			.evaluateAll((els) =>
				els.filter((e) => (e as HTMLElement).offsetParent).map((e) => e.getAttribute('aria-label'))
			);
		expect(names).toEqual([
			'Back to notes',
			'Plain text',
			'Rich text',
			'Board',
			'Snooze',
			'Note menu'
		]);
		await barBtn(page, 'Note menu').click();
		const menu = page.getByRole('menu', { name: 'Note' });
		await menu.getByRole('menuitem', { name: 'Pin' }).click();
		await expect.poll(async () => (await idbNote(page, 'a')).pinned).toBe(true);
		await barBtn(page, 'Note menu').click();
		await menu.getByRole('menuitem', { name: 'Move to Trash' }).click();
		await expect.poll(async () => (await idbNote(page, 'a')).trashedAt).not.toBeNull();
	});
});
