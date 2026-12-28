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
	triage: 'on',
	triageDue: T + 30 * DAY,
	snoozeStep: 0,
	deleted: false,
	fieldTimes: {},
	...over
});

/** A note that is not snoozed (the default `note` is snoozed for 30 days). */
const fresh = (id: string, over: Seed = {}): Seed => note(id, { triage: 'new', ...over });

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
const ids = (page: Page) =>
	rail(page)
		.locator('[data-id]')
		.evaluateAll((els) => els.map((e) => e.getAttribute('data-id')));
const tabs = (page: Page) => page.locator('[data-tabbar]');

test.describe('note list', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('Recent lists live notes newest first; tagged rows are tinted with bubbles; compact is one line', async ({
		page
	}) => {
		await seed(
			page,
			[
				note('a', { editedAt: T - 3000, tags: ['work'] }),
				note('b', { editedAt: T - 1000 }),
				note('c', { editedAt: T - 2000 }),
				note('gone', { deleted: true }),
				note('old', { archived: true })
			],
			[tag('work')]
		);
		await expect.poll(() => ids(page)).toEqual(['b', 'c', 'a']);
		await expect(row(page, 'a')).toHaveClass(/tinted/);
		await expect(row(page, 'a').locator('.tag')).toHaveText('work');
		await expect(row(page, 'b').locator('.tag')).toHaveCount(0);
		await expect(row(page, 'a').locator('.m')).toBeVisible();
		const tall = (await row(page, 'a').boundingBox())!.height;
		await page.getByRole('button', { name: 'Compact rows' }).click();
		await expect(row(page, 'a').locator('.m')).toBeHidden();
		expect((await row(page, 'a').boundingBox())!.height).toBeLessThan(tall - 10);
	});

	test('Projects: Stream first, then blobs; a group opens to its notes then subprojects, without repeating the tag', async ({
		page
	}) => {
		await seed(
			page,
			[note('loose'), note('inwork', { tags: ['work'] }), note('inkid', { tags: ['kid'] })],
			[
				tag('work', { order: 1 }),
				tag('kid', { parent: 'work', group: false }),
				tag('other', { order: 2, color: 'green' })
			]
		);
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		const heads = rail(page).locator('.proj');
		await expect(heads.first()).toHaveAttribute('data-stream', '1');
		await expect(heads.nth(1)).toHaveAttribute('data-tag', 'work');
		await expect(row(page, 'inwork')).toHaveCount(0);
		await rail(page).locator('[data-tag="work"]').click();
		await expect(row(page, 'inwork')).toBeVisible();
		const kid = (await rail(page).locator('[data-tag="kid"]').boundingBox())!;
		expect((await row(page, 'inwork').boundingBox())!.y).toBeLessThan(kid.y);
		await expect(row(page, 'inwork').locator('.tag')).toHaveCount(0);
		await rail(page).locator('[data-stream]').click();
		await expect(row(page, 'loose')).toBeVisible();
	});

	test('there is no Now box; a snoozed note fades in last-edit order with when it is back', async ({
		page
	}) => {
		await seed(page, [
			fresh('top', { editedAt: T - 1000 }),
			note('snz', { editedAt: T - 2000, triageDue: T + DAY + 3_600_000 }),
			fresh('low', { editedAt: T - 3000 })
		]);
		await expect(rail(page).locator('.now-box')).toHaveCount(0);
		await expect(rail(page).getByText('Now', { exact: true })).toHaveCount(0);
		await expect.poll(() => ids(page)).toEqual(['top', 'snz', 'low']);
		await expect(row(page, 'snz')).toHaveAttribute('data-snoozed', '');
		await expect(row(page, 'snz')).not.toHaveAttribute('data-later');
		await expect(row(page, 'snz').locator('.m')).toContainText('back tomorrow');
		await expect(row(page, 'snz').locator('.m svg')).not.toHaveCount(0);
		await expect(row(page, 'snz').locator('.s')).toHaveCSS('opacity', '0.5');
		await expect(row(page, 'top')).not.toHaveAttribute('data-snoozed');
		await page.getByRole('button', { name: 'Compact rows' }).click();
		await expect(row(page, 'snz').locator('.s .back')).toBeVisible();
		await expect(row(page, 'snz').locator('.s .back')).toHaveText('back tomorrow');
	});

	test('snoozes more than a week out sit under Later, soonest first, fainter', async ({ page }) => {
		await seed(page, [
			note('far2', { editedAt: T - 100, triageDue: T + 20 * DAY }),
			note('far1', { editedAt: T - 200, triageDue: T + 10 * DAY }),
			fresh('a', { editedAt: T - 5000 }),
			note('week', { editedAt: T - 6000, triageDue: T + 3 * DAY })
		]);
		await expect.poll(() => ids(page)).toEqual(['a', 'week', 'far1', 'far2']);
		const later = rail(page).locator('.sec', { hasText: 'Later' });
		await expect(later).toHaveText('Later');
		expect((await later.boundingBox())!.y).toBeGreaterThan(
			(await row(page, 'week').boundingBox())!.y
		);
		expect((await later.boundingBox())!.y).toBeLessThan((await row(page, 'far1').boundingBox())!.y);
		await expect(row(page, 'far1')).toHaveAttribute('data-later', '');
		await expect(row(page, 'far1').locator('.s')).toHaveCSS('opacity', '0.45');
		await expect(row(page, 'week')).not.toHaveAttribute('data-later');
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		await expect(rail(page).locator('.sec', { hasText: 'Later' })).toHaveCount(0);
	});

	test('search shows snoozed matches faded in place', async ({ page }) => {
		await seed(page, [
			fresh('x1', { content: 'lamp one', editedAt: T - 3000 }),
			note('x2', { content: 'lamp two', editedAt: T - 2000, triageDue: T + 20 * DAY }),
			fresh('x3', { content: 'lamp three', editedAt: T - 1000 })
		]);
		await page.getByRole('searchbox', { name: 'Search notes' }).fill('lamp');
		await expect.poll(() => ids(page)).toEqual(['x3', 'x2', 'x1']);
		await expect(row(page, 'x2')).toHaveAttribute('data-snoozed', '');
		await expect(row(page, 'x2')).not.toHaveAttribute('data-later');
		await expect(rail(page).locator('.sec', { hasText: 'Later' })).toHaveCount(0);
	});

	test('a kept note is not faded or grouped', async ({ page }) => {
		await seed(page, [
			note('k', { triage: 'now', triageDue: T + DAY, editedAt: T - 2000 }),
			fresh('o', { editedAt: T - 1000 })
		]);
		await expect.poll(() => ids(page)).toEqual(['o', 'k']);
		await expect(row(page, 'k')).not.toHaveAttribute('data-snoozed');
		await expect(row(page, 'k').locator('.s')).toHaveCSS('opacity', '1');
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		await rail(page).locator('[data-stream]').click();
		await expect(row(page, 'k')).toBeVisible();
	});

	test('a kept note comes back the next morning', async ({ page }) => {
		const evening = new Date(2026, 11, 17, 20, 0).getTime();
		const morning = new Date(2026, 11, 18, 9, 0).getTime();
		await page.clock.install({ time: evening });
		await seed(page, [
			note('k', { triage: 'now', triageDue: morning, editedAt: evening - 3 * DAY })
		]);
		const dot = tabs(page).getByRole('button', { name: 'Triage' }).locator('.dot');
		await expect(dot).toHaveCount(0);
		await page.clock.runFor(14 * 3_600_000);
		await expect(dot).toBeVisible();
	});

	test('the banner shows only while a note is due, and opens Triage', async ({ page }) => {
		const banner = page.getByRole('button', { name: 'Notes are waiting for you' });
		await seed(page, [note('x')]);
		await expect(banner).toHaveCount(0);
		await page.evaluate((n) => (window as any).__seed(n, []), [note('x', { triageDue: T - 1000 })]);
		await expect(banner).toBeVisible();
		await banner.click();
		await expect(page.getByRole('button', { name: 'Back to notes' })).toBeVisible();
	});

	test('rich and board rows carry the type icon when on; plain never', async ({ page }) => {
		await seed(page, [note('p'), note('r', { type: 'rich' }), note('w', { type: 'whiteboard' })]);
		await expect(row(page, 'r').locator('.kind-i')).toBeVisible();
		await expect(row(page, 'w').locator('.kind-i')).toBeVisible();
		await expect(row(page, 'p').locator('.kind-i')).toHaveCount(0);
		await page.getByRole('button', { name: 'Settings' }).first().click();
		await page.getByLabel('Note-type icon').uncheck();
		await expect(rail(page).locator('.kind-i')).toHaveCount(0);
	});

	test('search reaches the Archive; tag bubbles only while focused; picking one shows a chip', async ({
		page
	}) => {
		await seed(
			page,
			[
				note('wifi', { content: 'wifi password', archived: true }),
				note('shop', { content: 'groceries', tags: ['work'] })
			],
			[tag('work')]
		);
		const q = page.getByRole('searchbox', { name: 'Search notes' });
		const panel = page.getByRole('group', { name: 'Filter by tag' });
		await expect(panel).toBeHidden();
		await q.focus();
		await expect(panel.getByRole('button', { name: 'work' })).toBeVisible();
		await q.fill('wifi');
		await expect(rail(page).getByText('In the Archive')).toBeVisible();
		await expect(rail(page).locator('[data-id]')).toHaveCount(1);
		await expect(row(page, 'wifi')).toHaveClass(/arch-hit/);
		await expect(row(page, 'wifi').locator('.s')).toHaveCSS('opacity', '0.55');
		await q.fill('');
		await panel.getByRole('button', { name: 'work' }).click();
		await expect(rail(page).locator('[data-filter]')).toContainText('work');
		await expect(rail(page).locator('[data-id]')).toHaveCount(1);
		await expect(row(page, 'shop')).toBeVisible();
		await rail(page).getByRole('button', { name: 'Clear filter' }).click();
		await expect(rail(page).locator('[data-filter]')).toHaveCount(0);
		await page.locator('body').click({ position: { x: 800, y: 600 } });
		await expect(panel).toBeHidden();
	});

	test('Esc in the search box blurs it and closes the tag chips', async ({ page }) => {
		await seed(page, [note('a', { content: 'lamp' })], [tag('work')]);
		const q = page.getByRole('searchbox', { name: 'Search notes' });
		const panel = page.getByRole('group', { name: 'Filter by tag' });
		await q.fill('lamp');
		await expect(panel).toBeVisible();
		await q.press('Escape');
		await expect(q).not.toBeFocused();
		await expect(panel).toBeHidden();
		await expect(q).toHaveValue('lamp');
		await expect(rail(page)).toBeVisible();
	});

	test('the tag menu offers a group as a tag, its projects under it', async ({ page }) => {
		await seed(
			page,
			[note('a', { tags: ['lab'] })],
			[tag('lab', { group: true }), tag('uv', { parent: 'lab', order: 1 })]
		);
		await row(page, 'a').click();
		await page.getByRole('button', { name: 'Note tags' }).click();
		const menu = page.getByRole('menu', { name: 'Tags' });
		const opts = menu.getByRole('menuitemcheckbox');
		await expect(opts).toHaveText([/lab/, /uv/]);
		await expect(opts.first()).toHaveAttribute('aria-checked', 'true');
		await opts.first().click();
		await expect(menu.getByRole('menuitemradio', { name: /Stream/ })).toHaveAttribute(
			'aria-checked',
			'true'
		);
	});

	test('a search result opens with one click while the tag chips show', async ({ page }) => {
		await seed(
			page,
			[note('lamp', { content: 'lamp layout' }), note('other', { editedAt: T })],
			[tag('work'), tag('home'), tag('lab')]
		);
		await row(page, 'other').click();
		const q = page.getByRole('searchbox', { name: 'Search notes' });
		await q.fill('lamp');
		await expect(page.getByRole('group', { name: 'Filter by tag' })).toBeVisible();
		await row(page, 'lamp').click();
		await expect(page.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue(
			'lamp layout'
		);
		await expect(page.getByRole('group', { name: 'Filter by tag' })).toBeHidden();
	});

	test('Archive: Recent and Projects, empty projects hidden, Trash at the end, Empty clears it', async ({
		page
	}) => {
		await seed(
			page,
			[
				note('a1', { archived: true, tags: ['work'] }),
				note('a2', { archived: true }),
				note('t1', { archived: true, trashedAt: T - 12 * DAY, content: 'binned' })
			],
			[tag('work'), tag('unused', { color: 'green' })]
		);
		await tabs(page).getByRole('button', { name: 'Archive' }).click();
		await expect(rail(page).locator('h1')).toHaveText('Archive');
		await expect.poll(() => ids(page)).toEqual(['a1', 'a2']);
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		await expect(rail(page).locator('[data-tag="work"]')).toBeVisible();
		await expect(rail(page).locator('[data-tag="unused"]')).toHaveCount(0);
		await expect(rail(page).locator('[data-stream]')).toBeVisible();
		await page.getByRole('button', { name: 'Recent', exact: true }).click();
		const trash = rail(page).getByRole('button', { name: 'Trash', exact: true });
		await trash.click();
		await expect(rail(page).locator('h1')).toHaveText('Trash');
		await expect(row(page, 't1')).toContainText('gone in 18 days');
		await rail(page).getByRole('button', { name: 'Empty' }).click();
		await expect(rail(page).locator('[data-id]')).toHaveCount(0);
		await expect(page.getByRole('status')).toContainText('Trash emptied');
	});

	test('the rail shows no counts', async ({ page }) => {
		await seed(
			page,
			[
				note('a', { tags: ['work'] }),
				note('b', { triage: 'now' }),
				note('c', { archived: true }),
				note('d', { archived: true, trashedAt: T - DAY })
			],
			[tag('work')]
		);
		const digits = () =>
			rail(page).evaluate((el) => {
				const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
				const bad: string[] = [];
				for (let n = w.nextNode(); n; n = w.nextNode())
					if (/^\d+$/.test((n.textContent ?? '').trim())) bad.push(n.textContent!);
				return bad;
			});
		expect(await digits()).toEqual([]);
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		expect(await digits()).toEqual([]);
		await tabs(page).getByRole('button', { name: 'Archive' }).click();
		expect(await digits()).toEqual([]);
	});

	test('rename in place: double-click, Enter saves, Esc cancels, F2 starts it on the open note', async ({
		page
	}) => {
		await seed(page, [
			note('a', { content: 'alpha' }),
			note('b', { content: 'bravo', editedAt: T - 5000 })
		]);
		await row(page, 'a').dblclick();
		const input = rail(page).getByRole('textbox', { name: 'Note title' });
		await input.fill('Alpha title');
		await input.press('Enter');
		await expect(row(page, 'a').locator('.t')).toHaveText('Alpha title');
		await row(page, 'a').dblclick();
		await input.fill('nope');
		await input.press('Escape');
		await expect(row(page, 'a').locator('.t')).toHaveText('Alpha title');
		await row(page, 'b').click();
		await page.keyboard.press('F2');
		await expect(input).toBeFocused();
		await input.fill('Bravo title');
		await input.press('Enter');
		await expect(row(page, 'b').locator('.t')).toHaveText('Bravo title');
	});

	test('hover actions: archive, then restore or trash from the Archive', async ({ page }) => {
		await seed(page, [note('a'), note('b', { editedAt: T - 5000 })]);
		await row(page, 'a').hover();
		await row(page, 'a').getByRole('button', { name: 'Archive' }).click();
		await expect(row(page, 'a')).toHaveCount(0);
		await tabs(page).getByRole('button', { name: 'Archive' }).click();
		await row(page, 'a').hover();
		await row(page, 'a').getByRole('button', { name: 'Move to Trash' }).click();
		await expect(row(page, 'a')).toHaveCount(0);
		await rail(page).getByRole('button', { name: 'Trash', exact: true }).click();
		await expect(row(page, 'a')).toBeVisible();
	});

	test('a new note made in the Archive lands in Notes', async ({ page }) => {
		await seed(page, [note('a', { archived: true })]);
		await tabs(page).getByRole('button', { name: 'Archive' }).click();
		await page.keyboard.press('Control+n');
		await expect(rail(page).locator('h1')).toHaveText('Notes');
	});
});

test.describe('list follow-ups', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('filtering by an umbrella lists notes of tags deep inside it', async ({ page }) => {
		await seed(
			page,
			[note('deep', { tags: ['c'] }), note('other', { tags: ['x'] }), note('none')],
			[tag('a'), tag('b', { parent: 'a' }), tag('c', { parent: 'b' }), tag('x')]
		);
		const q = page.getByRole('searchbox', { name: 'Search notes' });
		await q.focus();
		await page
			.getByRole('group', { name: 'Filter by tag' })
			.getByRole('button', { name: 'a', exact: true })
			.click();
		await expect(rail(page).locator('[data-id]')).toHaveCount(1);
		await expect(row(page, 'deep')).toBeVisible();
	});

	test('a filter on a deleted tag is dropped', async ({ page }) => {
		await seed(page, [note('a', { tags: ['work'] }), note('b')], [tag('work')]);
		const q = page.getByRole('searchbox', { name: 'Search notes' });
		await q.focus();
		await page
			.getByRole('group', { name: 'Filter by tag' })
			.getByRole('button', { name: 'work' })
			.click();
		await expect(rail(page).locator('[data-id]')).toHaveCount(1);
		await page.evaluate(() => (window as any).__seed([], []));
		await page.evaluate((n) => (window as any).__seed(n, []), [note('a'), note('b')]);
		await expect(rail(page).locator('[data-filter]')).toHaveCount(0);
		await expect(rail(page).locator('[data-id]')).toHaveCount(2);
	});

	test('Projects header: Edit tags, and New project renames in place; blank removes it', async ({
		page
	}) => {
		await seed(page, [note('a')], [tag('work')]);
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		await rail(page).getByRole('button', { name: 'New project' }).click();
		const input = rail(page).getByRole('textbox', { name: 'Project name' });
		await expect(input).toBeFocused();
		await input.press('Enter');
		await expect(input).toHaveCount(0);
		await expect(rail(page).locator('.proj')).toHaveCount(2);
		await rail(page).getByRole('button', { name: 'New project' }).click();
		await input.fill('Garden');
		await input.press('Enter');
		await expect(rail(page).locator('[data-tag]').filter({ hasText: 'Garden' })).toBeVisible();
		await rail(page).getByRole('button', { name: 'Edit tags' }).click();
		await expect(page.getByRole('button', { name: 'Back to notes' })).toBeVisible();
	});

	test('Archive Projects hides Stream with no untagged archived note; one day is singular', async ({
		page
	}) => {
		await seed(
			page,
			[
				note('a1', { archived: true, tags: ['work'] }),
				note('t1', { archived: true, trashedAt: T - 29.5 * DAY })
			],
			[tag('work')]
		);
		await tabs(page).getByRole('button', { name: 'Archive' }).click();
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		await expect(rail(page).locator('[data-stream]')).toHaveCount(0);
		await expect(rail(page).locator('[data-tag="work"]')).toBeVisible();
		await rail(page).getByRole('button', { name: 'Trash', exact: true }).click();
		await expect(row(page, 't1')).toContainText('gone in 1 day');
		await expect(row(page, 't1')).not.toContainText('1 days');
		await row(page, 't1').click();
		const pill = page.locator('[data-meta-line]');
		await expect(pill).toContainText('Trash · gone in 1 day');
		await expect(pill).not.toContainText('1 days');
	});

	test('typing in the editor updates an untitled row', async ({ page }) => {
		await page.goto('/');
		await page.keyboard.press('Control+n');
		const ed = page.getByRole('textbox', { name: 'Note', exact: true });
		await ed.fill('first words');
		await expect(rail(page).locator('[data-id]').first()).toContainText('first words');
		await ed.fill('changed words');
		await expect(rail(page).locator('[data-id]').first()).toContainText('changed words');
	});
});

test.describe('phone list', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone'));

	test('a tapped search result opens while the tag chips show', async ({ page }) => {
		await seed(page, [note('lamp', { content: 'lamp layout' })], [tag('work'), tag('home')]);
		await page.getByRole('searchbox', { name: 'Search notes' }).fill('lamp');
		await expect(page.getByRole('group', { name: 'Filter by tag' })).toBeVisible();
		await row(page, 'lamp').tap();
		await expect(page.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue(
			'lamp layout'
		);
	});

	test('rows open the note; no hover actions; the banner is there', async ({ page }) => {
		await seed(page, [note('a', { triageDue: T - 1000 })]);
		await expect(page.getByRole('button', { name: 'Notes are waiting for you' })).toBeVisible();
		await expect(row(page, 'a').getByRole('button', { name: 'Archive' })).toBeHidden();
		await row(page, 'a').click();
		await expect(page.getByRole('textbox', { name: 'Note', exact: true })).toBeVisible();
	});
});

test.describe('nested projects, desktop', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	const chain = (n: number) =>
		Array.from({ length: n }, (_, i) => tag(`d${i + 1}`, { parent: i ? `d${i}` : null }));
	const openAll = async (page: Page, n: number) => {
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		for (let i = 1; i <= n; i++) await rail(page).locator(`[data-tag="d${i}"]`).click();
	};

	test('projects nest three deep', async ({ page }) => {
		await seed(
			page,
			[note('deep', { tags: ['c'] })],
			[tag('a'), tag('b', { parent: 'a' }), tag('c', { parent: 'b' })]
		);
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		for (const id of ['a', 'b', 'c']) await rail(page).locator(`[data-tag="${id}"]`).click();
		await expect(
			rail(page).locator(
				'.blob:has(> [data-tag="a"]) .blob:has(> [data-tag="b"]) .blob:has(> [data-tag="c"]) > [data-id="deep"]'
			)
		).toHaveCount(1);
		await expect(row(page, 'deep')).toHaveCount(1);
	});

	test('indent stops after four levels', async ({ page }) => {
		await seed(page, [], chain(7));
		await openAll(page, 7);
		const left = async (i: number) =>
			(await rail(page).locator(`[data-tag="d${i}"]`).boundingBox())!.x;
		const l = await Promise.all([1, 2, 3, 4, 5, 6, 7].map(left));
		expect(l[1]).toBeGreaterThan(l[0]);
		expect(l[3]).toBeGreaterThan(l[2]);
		expect(l[4]).toBeGreaterThan(l[3]);
		expect(l[5]).toBe(l[4]);
		expect(l[6]).toBe(l[4]);
	});

	test('archive shows an umbrella when only a descendant has archived notes', async ({ page }) => {
		await seed(
			page,
			[note('old', { archived: true, tags: ['c'] })],
			[tag('a'), tag('b', { parent: 'a' }), tag('c', { parent: 'b' }), tag('z', { color: 'green' })]
		);
		await tabs(page).getByRole('button', { name: 'Archive' }).click();
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		for (const id of ['a', 'b']) {
			await expect(rail(page).locator(`[data-tag="${id}"]`)).toBeVisible();
			await rail(page).locator(`[data-tag="${id}"]`).click();
		}
		await expect(rail(page).locator('[data-tag="c"]')).toBeVisible();
		await expect(row(page, 'old')).toHaveCount(0);
		await expect(rail(page).locator('[data-tag="z"]')).toHaveCount(0);
	});
});

test.describe('notes this build cannot edit', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('a whiteboard note opens read-only and typing leaves it unchanged', async ({ page }) => {
		const board = '{"x":1}';
		await seed(page, [note('w', { type: 'whiteboard', content: board })]);
		await row(page, 'w').click();
		const pane = page.locator('[data-main] .pane');
		const body = pane.locator('.readonly .text');
		await expect(body).toHaveText(board);
		await body.click();
		await page.keyboard.type('xyz');
		await expect(body).toHaveText(board);
		await expect(pane.locator('textarea, [contenteditable="true"]')).toHaveCount(0);
	});
});

test.describe('tucking snoozed notes away', () => {
	async function tuckAway(page: Page) {
		await page.getByRole('button', { name: 'Settings' }).first().click();
		const choice = page
			.getByRole('dialog', { name: 'Settings' })
			.getByRole('group', { name: 'Snoozed notes' });
		await expect(choice.getByRole('button')).toHaveText(['Fade', 'Tuck away']);
		await expect(choice.getByRole('button', { name: 'Fade' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await choice.getByRole('button', { name: 'Tuck away' }).click();
		await expect(choice.getByRole('button', { name: 'Tuck away' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
	}
	const head = (page: Page, key: string) =>
		rail(page).locator(`[data-snoozed-group="${key}"] > button`);

	test('Recent: every snooze waits in a closed Snoozed group, soonest back first', async ({
		page
	}) => {
		await seed(page, [
			fresh('top', { editedAt: T - 1000 }),
			note('soon', { editedAt: T - 500, triageDue: T + DAY + 3_600_000 }),
			note('far', { editedAt: T - 100, triageDue: T + 20 * DAY }),
			fresh('low', { editedAt: T - 3000 }),
			note('k', { triage: 'now', triageDue: T + DAY, editedAt: T - 2000 })
		]);
		await expect.poll(() => ids(page)).toEqual(['soon', 'top', 'k', 'low', 'far']);
		await tuckAway(page);
		await expect.poll(() => ids(page)).toEqual(['top', 'k', 'low']);
		await expect(head(page, 'recent')).toHaveText('Snoozed');
		await expect(head(page, 'recent')).toHaveAttribute('aria-expanded', 'false');
		await expect(rail(page).locator('.sec', { hasText: 'Later' })).toHaveCount(0);
		await head(page, 'recent').click();
		await expect.poll(() => ids(page)).toEqual(['top', 'k', 'low', 'soon', 'far']);
		await expect(row(page, 'soon').locator('.m')).toContainText('back tomorrow');
		// search still finds snoozed notes in place
		await page.getByRole('searchbox', { name: 'Search notes' }).fill('o');
		await expect(head(page, 'recent')).toHaveCount(0);
		await expect(row(page, 'soon')).toBeVisible();
		await page.getByRole('searchbox', { name: 'Search notes' }).fill('');
		// remembered, open group and all
		await page.reload();
		await expect.poll(() => ids(page)).toEqual(['top', 'k', 'low', 'soon', 'far']);
		await head(page, 'recent').click();
		await expect.poll(() => ids(page)).toEqual(['top', 'k', 'low']);
	});

	test('Projects: a blob keeps its snoozed rows in a closed group at its bottom', async ({
		page
	}) => {
		await seed(
			page,
			[
				fresh('a', { tags: ['work'], order: 3 }),
				note('s', { tags: ['work'], order: 2 }),
				fresh('b', { tags: ['work'], order: 1 }),
				note('loose')
			],
			[tag('work')]
		);
		await tuckAway(page);
		await page.getByRole('button', { name: 'Projects', exact: true }).click();
		await rail(page).locator('[data-tag="work"]').click();
		await expect(row(page, 'a')).toBeVisible();
		await expect(row(page, 's')).toHaveCount(0);
		await head(page, 'work').click();
		await expect(row(page, 's')).toBeVisible();
		await expect(head(page, 'work')).toHaveAttribute('aria-expanded', 'true');
		expect((await row(page, 's').boundingBox())!.y).toBeGreaterThan(
			(await row(page, 'b').boundingBox())!.y
		);
		await rail(page).locator('[data-stream]').click();
		await expect(head(page, 'stream')).toHaveText('Snoozed');
		await expect(row(page, 'loose')).toHaveCount(0);
	});
});
