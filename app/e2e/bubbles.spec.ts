import { expect, test, type Page } from '@playwright/test';

const T = Date.now();

type Seed = Record<string, unknown>;

const note = (id: string, over: Seed = {}): Seed => ({
	id,
	type: 'plain',
	content: 'Buy milk',
	title: '',
	createdAt: T - 1000,
	editedAt: T - 1000,
	tags: [],
	order: 1,
	archived: false,
	trashedAt: null,
	triage: 'on',
	triageDue: T + 1000000,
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

const TAGS = [tag('work'), tag('home', { color: 'green' }), tag('sub', { parent: 'work' })];
/** work holds sub and deep; deep holds core. */
const NESTED = [
	...TAGS,
	tag('deep', { parent: 'work', order: 1 }),
	tag('core', { parent: 'deep' })
];

async function open(
	page: Page,
	mode: 'tap' | 'drag',
	notes: Seed[] = [note('n')],
	tags: Seed[] = TAGS
) {
	await page.goto('/');
	await page.locator('[data-rail]').waitFor();
	await page.waitForFunction(() => '__seed' in window && '__openTagSpace' in window);
	await page.evaluate(([n, t]) => (window as any).__seed(n, t), [notes, tags]);
	await page.evaluate((m) => (window as any).__openTagSpace('n', m), mode);
	await page.locator('[data-tagspace]').waitFor();
}

const bub = (page: Page, id: string) => page.locator(`[data-bub="${id}"]`);
/** Reopens in tap mode and reads which bubbles are on. */
async function onBubbles(page: Page) {
	await page.evaluate(() => (window as any).__openTagSpace('n', 'tap'));
	await page.locator('[data-tagspace]').waitFor();
	return page
		.locator('[data-bub].on')
		.evaluateAll((els) => els.map((e) => e.getAttribute('data-bub')));
}

async function center(page: Page, id: string) {
	const b = (await bub(page, id).boundingBox())!;
	return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}
/** A point on a membrane's own label, clear of the bubbles inside it. */
async function rimOf(page: Page, id: string) {
	const b = (await bub(page, id).locator('.gname').first().boundingBox())!;
	return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}
const level = (page: Page) => page.locator('[data-tagspace]');
const moveChip = (page: Page, p: { x: number; y: number }) =>
	page.evaluate(([x, y]) => (window as any).__tagSpace.moveChip(x, y), [p.x, p.y]);
const dropChip = (page: Page, p: { x: number; y: number }): Promise<boolean> =>
	page.evaluate(([x, y]) => (window as any).__tagSpace.drop(x, y), [p.x, p.y]);
/** Holds the chip still on a membrane's label until it zooms in. */
async function holdOn(page: Page, id: string) {
	await moveChip(page, await rimOf(page, id));
	await page.waitForTimeout(650);
	await expect(level(page)).toHaveAttribute('data-level', id);
}
/** Just outside the zoomed membrane's rim. */
async function outside(page: Page) {
	const b = (await page.locator('.ts-level').boundingBox())!;
	return { x: b.x + b.width / 2, y: b.y + b.height + 6 };
}

test.describe('tag bubbles', () => {
	test('tap mode toggles tags on and off and stays open, with a check when on', async ({
		page
	}) => {
		await open(page, 'tap');
		await bub(page, 'home').click({ force: true });
		await expect(bub(page, 'home')).toHaveClass(/on/);
		await expect(bub(page, 'home').locator('svg')).toHaveCount(1);
		await bub(page, 'sub').click({ force: true });
		await expect(bub(page, 'sub')).toHaveClass(/on/);
		await bub(page, 'home').click({ force: true });
		await expect(bub(page, 'home')).not.toHaveClass(/on/);
		await expect(bub(page, 'home').locator('svg')).toHaveCount(0);
		await expect(page.locator('[data-tagspace]')).toBeVisible();
	});

	test('bubbles the note already has show a check', async ({ page }) => {
		await open(page, 'tap', [note('n', { tags: ['work'] })]);
		await expect(bub(page, 'work')).toHaveClass(/on/);
		await expect(bub(page, 'work').locator('.gname svg')).toHaveCount(1);
	});

	test('+ New: typing a name and Enter creates the tag and assigns it', async ({ page }) => {
		await open(page, 'tap');
		await bub(page, '@new').click({ force: true });
		await page.getByRole('textbox', { name: 'Tag name' }).fill('house');
		await page.keyboard.press('Enter');
		await expect(page.locator('[data-bub]', { hasText: 'house' })).toHaveClass(/on/);
	});

	test('+ New named like a tag there is uses that tag', async ({ page }) => {
		await open(page, 'tap');
		const before = await page.locator('[data-bub]').count();
		await bub(page, '@new').click({ force: true });
		await page.getByRole('textbox', { name: 'Tag name' }).fill('Home');
		await page.keyboard.press('Enter');
		await expect(bub(page, 'home')).toHaveClass(/on/);
		await expect(page.locator('[data-bub]')).toHaveCount(before);
	});

	test('+ New: Esc left unnamed takes it back without closing', async ({ page }) => {
		await open(page, 'tap');
		const before = await page.locator('[data-bub]').count();
		await bub(page, '@new').click({ force: true });
		await expect(page.locator('[data-bub]')).toHaveCount(before + 1);
		await page.keyboard.press('Escape');
		await expect(page.locator('[data-bubedit]')).toHaveCount(0);
		await expect(page.locator('[data-bub]')).toHaveCount(before);
		await expect(page.locator('[data-tagspace]')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
	});

	test('tap mode shows the note at the bottom beside Done, which closes', async ({ page }) => {
		await open(page, 'tap', [note('n', { tags: ['home'] })]);
		const foot = page.locator('[data-tagspace] .ts-foot');
		await expect(foot).toContainText('home');
		await expect(foot).toContainText('Buy milk');
		await foot.locator('.ts-note').click();
		await expect(page.locator('[data-tagspace]')).toBeVisible();
		await bub(page, 'home').click({ force: true });
		await expect(foot).toContainText('Stream');
		await foot.getByRole('button', { name: 'Done' }).click();
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
	});

	test('drag mode has no footer', async ({ page }) => {
		await open(page, 'drag');
		await expect(page.locator('[data-tagspace] .ts-foot')).toHaveCount(0);
	});

	test('Esc and a tap on empty space close', async ({ page }) => {
		await open(page, 'tap');
		await page.keyboard.press('Escape');
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
		await page.evaluate(() => (window as any).__openTagSpace('n', 'tap'));
		await page.locator('[data-tagspace]').waitFor();
		const box = (await page.locator('[data-tagspace]').boundingBox())!;
		await page.mouse.click(box.x + box.width - 5, box.y + box.height - 5);
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
	});

	test('Ctrl+N closes the bubbles and focuses a new note', async ({ page }) => {
		await open(page, 'tap');
		await page.keyboard.press('Control+n');
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
		const ed = page.getByRole('textbox', { name: 'Note', exact: true });
		await expect(ed).toBeFocused();
		await expect(ed).toHaveValue('');
	});

	test('drag mode: dropping on a bubble tags and closes; hot class while over', async ({
		page
	}) => {
		await open(page, 'drag');
		const { x, y } = await center(page, 'home');
		await page.evaluate(([x, y]) => (window as any).__tagSpace.moveChip(x, y + 26), [x, y]);
		await expect(bub(page, 'home')).toHaveClass(/hot/);
		await expect(page.locator('.ts-chip')).toContainText('Buy milk');
		const ok = await page.evaluate(([x, y]) => (window as any).__tagSpace.drop(x, y + 26), [x, y]);
		expect(ok).toBe(true);
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
		await expect(page.locator('.ts-chip')).toHaveCount(0);
		expect(await onBubbles(page)).toEqual(['home']);
	});

	test('drag mode: a second drop while closing is ignored; one buzz per new bubble', async ({
		page
	}) => {
		await open(page, 'drag');
		await page.evaluate(() => {
			(window as any).__buzz = 0;
			navigator.vibrate = () => ((window as any).__buzz++, true);
		});
		const h = await center(page, 'home');
		const w = await center(page, 'work');
		const buzz = () => page.evaluate(() => (window as any).__buzz);
		await page.evaluate(([x, y]) => (window as any).__tagSpace.moveChip(x, y), [h.x, h.y]);
		await page.evaluate(([x, y]) => (window as any).__tagSpace.moveChip(x + 1, y), [h.x, h.y]);
		expect(await buzz()).toBe(1);
		await page.evaluate(([x, y]) => (window as any).__tagSpace.moveChip(x, y), [w.x, w.y]);
		expect(await buzz()).toBe(2);
		const first = await page.evaluate(
			([x, y]) => (window as any).__tagSpace.drop(x, y),
			[h.x, h.y]
		);
		const second = await page.evaluate(
			([x, y]) => (window as any).__tagSpace.drop(x, y),
			[w.x, w.y]
		);
		expect([first, second]).toEqual([true, false]);
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
		expect(await onBubbles(page)).toEqual(['home']);
	});

	test('drag mode: after a drop on New, a stray drop does nothing', async ({ page }) => {
		await open(page, 'drag');
		const nw = await center(page, '@new');
		const h = await center(page, 'home');
		const first = await page.evaluate(
			([x, y]) => (window as any).__tagSpace.drop(x, y),
			[nw.x, nw.y]
		);
		const second = await page.evaluate(
			([x, y]) => (window as any).__tagSpace.drop(x, y),
			[h.x, h.y]
		);
		expect([first, second]).toEqual([false, false]);
		await expect(page.getByRole('textbox', { name: 'Tag name' })).toBeVisible();
		await page.keyboard.press('Escape');
		expect(await onBubbles(page)).toEqual([]);
	});

	test('drag mode: a drop in open space closes and changes nothing', async ({ page }) => {
		await open(page, 'drag');
		const ok = await page.evaluate(() => (window as any).__tagSpace.drop(2, 2));
		expect(ok).toBe(false);
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
		expect(await onBubbles(page)).toEqual([]);
	});

	test('holding the chip over a membrane zooms in', async ({ page }) => {
		await open(page, 'drag', [note('n')], NESTED);
		await expect(level(page)).toHaveAttribute('data-level', '');
		await expect(bub(page, 'core')).toBeVisible();
		// passing over without stopping does not zoom
		await moveChip(page, await rimOf(page, 'work'));
		await page.waitForTimeout(200);
		await moveChip(page, await center(page, 'home'));
		await page.waitForTimeout(500);
		await expect(level(page)).toHaveAttribute('data-level', '');
		await holdOn(page, 'work');
		await expect(bub(page, 'home')).toHaveCount(0);
		await expect(page.locator('.ts-level')).toContainText('work');
		await expect(bub(page, 'sub')).toBeVisible();
		await expect(bub(page, 'core')).toBeVisible();
		// a leaf never zooms
		await moveChip(page, await center(page, 'sub'));
		await page.waitForTimeout(650);
		await expect(level(page)).toHaveAttribute('data-level', 'work');
		await holdOn(page, 'deep');
		await expect(bub(page, 'sub')).toHaveCount(0);
		await expect(bub(page, 'core')).toBeVisible();
		expect(await onBubbles(page)).toEqual([]);
	});

	test('releasing tags with the innermost bubble', async ({ page }) => {
		await open(page, 'drag', [note('n')], NESTED);
		await moveChip(page, await center(page, 'core'));
		expect(await dropChip(page, await center(page, 'core'))).toBe(true);
		await expect(level(page)).toHaveCount(0);
		expect(await onBubbles(page)).toEqual(['core']);

		await page.evaluate(() => (window as any).__openTagSpace('n', 'drag'));
		await holdOn(page, 'work');
		// inside the zoomed membrane but on none of its bubbles: the membrane itself
		const b = (await page.locator('.ts-level').boundingBox())!;
		const p = { x: b.x + b.width / 2, y: b.y + b.height - 24 };
		await moveChip(page, p);
		await expect(bub(page, 'work')).toHaveClass(/hot/);
		expect(await dropChip(page, p)).toBe(true);
		expect((await onBubbles(page)).sort()).toEqual(['core', 'work']);

		await page.evaluate(() => (window as any).__openTagSpace('n', 'drag'));
		await holdOn(page, 'work');
		expect(await dropChip(page, await rimOf(page, 'deep'))).toBe(true);
		expect((await onBubbles(page)).sort()).toEqual(['core', 'deep', 'work']);
	});

	test('moving out past the rim zooms out', async ({ page }) => {
		await open(page, 'drag', [note('n')], NESTED);
		await holdOn(page, 'work');
		await holdOn(page, 'deep');
		const out = await outside(page);
		await moveChip(page, out);
		await expect(level(page)).toHaveAttribute('data-level', 'work');
		// one step per exit
		await moveChip(page, { x: out.x + 3, y: out.y + 2 });
		await expect(level(page)).toHaveAttribute('data-level', 'work');
		await moveChip(page, await center(page, 'sub'));
		await moveChip(page, await outside(page));
		await expect(level(page)).toHaveAttribute('data-level', '');
		await expect(bub(page, 'home')).toBeVisible();
		// over empty space at the top, a drop still cancels
		expect(await dropChip(page, { x: 2, y: 2 })).toBe(false);
		await expect(level(page)).toHaveCount(0);
		expect(await onBubbles(page)).toEqual([]);
	});

	test('tap mode: tap zooms, tap a leaf tags, long-press tags a parent', async ({ page }) => {
		await open(page, 'tap', [note('n')], NESTED);
		await bub(page, 'work').locator('.gname').first().click({ force: true });
		await expect(level(page)).toHaveAttribute('data-level', 'work');
		await expect(bub(page, 'work')).not.toHaveClass(/on/);
		await bub(page, 'sub').click({ force: true });
		await expect(bub(page, 'sub')).toHaveClass(/on/);
		const d = await rimOf(page, 'deep');
		await page.mouse.move(d.x, d.y);
		await page.mouse.down();
		await page.waitForTimeout(650);
		await page.mouse.up();
		await expect(bub(page, 'deep')).toHaveClass(/on/);
		await expect(level(page)).toHaveAttribute('data-level', 'work');
		await bub(page, 'deep').locator('.gname').first().click({ force: true });
		await expect(level(page)).toHaveAttribute('data-level', 'deep');
		await bub(page, 'core').click({ force: true });
		await expect(bub(page, 'core')).toHaveClass(/on/);
		// a tap outside the rim steps out, one level at a time
		const out = await outside(page);
		await page.mouse.click(out.x, out.y);
		await expect(level(page)).toHaveAttribute('data-level', 'work');
		await page.mouse.click(out.x, out.y);
		await expect(level(page)).toHaveAttribute('data-level', '');
		await expect(level(page)).toBeVisible();
		expect((await onBubbles(page)).sort()).toEqual(['core', 'deep', 'sub']);
	});

	test('zoomed, the rim keeps clear of every screen edge; leaving it into that band steps out', async ({
		page
	}, info) => {
		test.skip(info.project.name !== 'phone');
		await open(page, 'drag', [note('n')], NESTED);
		await holdOn(page, 'work');
		const vp = page.viewportSize()!;
		const r = (await page.locator('.ts-level').boundingBox())!;
		const bar = (await page.locator('[data-tabbar]').boundingBox())!;
		expect(r.x).toBeGreaterThanOrEqual(48);
		expect(r.y).toBeGreaterThanOrEqual(48);
		expect(vp.width - (r.x + r.width)).toBeGreaterThanOrEqual(48);
		expect(bar.y - (r.y + r.height)).toBeGreaterThanOrEqual(48);
		// in, then into the band beside the rim, clear of the outer 20px
		await moveChip(page, await center(page, 'sub'));
		await moveChip(page, { x: r.x / 2 + 12, y: r.y + r.height / 2 });
		await expect(level(page)).toHaveAttribute('data-level', '');
	});

	test('a still chip keeps zooming, membrane after membrane', async ({ page }) => {
		// a chain, each membrane holding the next one at the top middle of its space
		const chain = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i, all) =>
			tag(id, { parent: i ? all[i - 1] : null, name: id === 'f' ? 'a long, long tag name' : id })
		);
		await open(page, 'drag', [note('n')], chain);
		const top = (await page.locator('[data-tagspace]').evaluate((el) => {
			const r = (id: string) => el.querySelector(`[data-bub="${id}"]`)!.getBoundingClientRect();
			return [r('c').left + r('c').width / 2, r('d').top - 12];
		})) as number[];
		await moveChip(page, { x: top[0], y: top[1] });
		await expect(bub(page, 'c')).toHaveClass(/hot/);
		// rest there and never move: c opens, then what sits under the finger inside it
		await page.waitForTimeout(650);
		await expect(level(page)).toHaveAttribute('data-level', 'c');
		await expect(level(page)).toHaveAttribute('data-level', 'e', { timeout: 2500 });
	});

	test('zooming puts away the tag being named, keeping its name', async ({ page }) => {
		await open(page, 'tap', [note('n')], NESTED);
		await bub(page, '@new').click({ force: true });
		await page.getByRole('textbox', { name: 'Tag name' }).fill('house');
		await bub(page, 'work').locator('.gname').first().click({ force: true });
		await expect(level(page)).toHaveAttribute('data-level', 'work');
		await expect(page.locator('[data-bubedit]')).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(level(page)).toHaveAttribute('data-level', '');
		await expect(page.locator('[data-bub]', { hasText: 'house' })).toHaveClass(/on/);
	});

	test('zoomed, a tap on the membrane name tags the note with it', async ({ page }) => {
		await open(page, 'tap', [note('n')], NESTED);
		await bub(page, 'work').locator('.gname').first().click({ force: true });
		await expect(level(page)).toHaveAttribute('data-level', 'work');
		await page.locator('.ts-level .lname').click();
		await expect(page.locator('.ts-level')).toHaveClass(/on/);
		expect(await onBubbles(page)).toEqual(['work']);
	});

	test('tap mode: long-press a top-layer parent tags it; Esc steps out one level', async ({
		page
	}) => {
		await open(page, 'tap', [note('n')], NESTED);
		const w = await rimOf(page, 'work');
		await page.mouse.move(w.x, w.y);
		await page.mouse.down();
		await page.waitForTimeout(650);
		await page.mouse.up();
		await expect(bub(page, 'work')).toHaveClass(/on/);
		await expect(level(page)).toHaveAttribute('data-level', '');
		await bub(page, 'work').locator('.gname').first().click({ force: true });
		await bub(page, 'deep').locator('.gname').first().click({ force: true });
		await expect(level(page)).toHaveAttribute('data-level', 'deep');
		await page.keyboard.press('Escape');
		await expect(level(page)).toHaveAttribute('data-level', 'work');
		await page.keyboard.press('Escape');
		await expect(level(page)).toHaveAttribute('data-level', '');
		await expect(level(page)).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(level(page)).toHaveCount(0);
	});

	test('a chip resting on a membrane near the edge zooms once and stays in', async ({
		page
	}, info) => {
		test.skip(info.project.name !== 'phone');
		// a long name widens the row, pushing work out to the left edge
		await open(page, 'drag', [note('n')], [...TAGS, tag('hh', { name: 'households' })]);
		const w = (await bub(page, 'work').boundingBox())!;
		const p = { x: w.x + 4, y: w.y + 4 };
		// well out past where the zoomed rim will be
		expect(p.x).toBeLessThan(30);
		await moveChip(page, p);
		await page.waitForTimeout(650);
		await expect(level(page)).toHaveAttribute('data-level', 'work');
		// small moves in the band outside the new rim neither step out nor zoom again
		const now = () => level(page).getAttribute('data-level');
		for (const [dx, dy] of [
			[2, 1],
			[3, 2],
			[1, 2]
		]) {
			await moveChip(page, { x: p.x + dx, y: p.y + dy });
			expect(await now()).toBe('work');
			await page.waitForTimeout(300);
		}
		expect(await now()).toBe('work');
		// once in, leaving steps out
		await moveChip(page, await center(page, 'sub'));
		await moveChip(page, await outside(page));
		await expect(level(page)).toHaveAttribute('data-level', '');
	});

	test('bubbles scrolled out of the membrane cannot be hit', async ({ page }, info) => {
		test.skip(info.project.name !== 'phone');
		const many = Array.from({ length: 48 }, (_, i) => tag('k' + i, { parent: 'big', order: i }));
		await open(page, 'drag', [note('n')], [tag('big'), ...many]);
		await holdOn(page, 'big');
		const cloud = page.locator('.ts-level .ts-cloud');
		await cloud.evaluate((el) => (el.scrollTop = 240));
		// the membrane's own label, with bubbles scrolled up behind it
		const l = await rimOf(page, 'big');
		expect(await dropChip(page, l)).toBe(true);
		expect(await onBubbles(page)).toEqual(['big']);
	});
});
