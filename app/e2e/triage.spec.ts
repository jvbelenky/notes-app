import { expect, test, type Page } from '@playwright/test';
import { touchSwipe } from './touch';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T = Date.now();

type Seed = Record<string, unknown>;

const note = (id: string, over: Seed = {}): Seed => ({
	id,
	type: 'plain',
	content: 'note ' + id,
	title: '',
	createdAt: T - 10 * DAY,
	editedAt: T - 5 * DAY,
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
/** Due notes, oldest due first: `a` is a fresh note, the rest were snoozed before. */
const dueNotes = (ids: string[]): Seed[] =>
	ids.map((id, i) =>
		i === 0
			? note(id, { triage: 'new', editedAt: T - 10 * HOUR })
			: note(id, { triageDue: T - (5 - i) * HOUR })
	);

async function seed(page: Page, notes: Seed[], tags: Seed[] = []) {
	await page.goto('/');
	await page.locator('[data-tabbar]').waitFor();
	await page.waitForFunction(() => '__seed' in window);
	await page.evaluate(([n, t]) => (window as any).__seed(n, t), [notes, tags]);
}

const tag = (id: string, parent: string | null = null): Seed => ({
	id,
	name: id,
	color: 'blue',
	parent,
	group: false,
	order: 0,
	x: null,
	y: null
});

const tabs = (page: Page) => page.locator('[data-tabbar]');
const front = (page: Page) => page.locator('.tri-card.front');
const stamp = (page: Page) => front(page).locator('.tc-fate');
const toast = (page: Page) => page.locator('.toast');
const end = (page: Page) => page.locator('.tri-end');
const editor = (page: Page) => page.locator('[data-triage-editor]');
const leave = (page: Page) => page.getByRole('button', { name: 'Back to notes' });

async function openTriage(page: Page, notes: Seed[]) {
	await seed(page, notes);
	await tabs(page).getByRole('button', { name: 'Triage' }).click();
	await front(page).waitFor();
}

async function center(page: Page) {
	const b = (await front(page).boundingBox())!;
	return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** The note as saved. */
async function stored(page: Page, id: string): Promise<{ triageDue: number; snoozeStep: number }> {
	return page.evaluate(
		(id) =>
			new Promise((resolve, reject) => {
				const open = indexedDB.open('notes');
				open.onerror = () => reject(open.error);
				open.onsuccess = () => {
					const get = open.result.transaction('notes').objectStore('notes').get(id);
					get.onsuccess = () => resolve(get.result);
				};
			}),
		id
	);
}

/** Snoozed once with the default length: back tomorrow at 9:00. */
async function expectSnoozedOnce(page: Page, id: string) {
	const tomorrow = await page.evaluate(() => {
		const d = new Date();
		return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 9).getTime();
	});
	await expect.poll(async () => (await stored(page, id)).triageDue).toBe(tomorrow);
}

async function archivedCount(page: Page) {
	await page.keyboard.press('Escape');
	await tabs(page).getByRole('button', { name: 'Archive' }).click();
	await expect(page.locator('[data-rail] h1')).toHaveText('Archive');
	return page.locator('[data-rail] .item[data-id]').count();
}

test.describe('triage, desktop', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('the Triage button shows a dot only while something is due', async ({ page }) => {
		await seed(page, [note('x')]);
		const dot = tabs(page).getByRole('button', { name: 'Triage' }).locator('.dot');
		await expect(dot).toHaveCount(0);
		await page.evaluate((n) => (window as any).__seed(n, []), dueNotes(['a']));
		await expect(dot).toBeVisible();
		const red = await page.evaluate(() => {
			const probe = document.createElement('i');
			probe.style.color = 'var(--t-red)';
			document.body.append(probe);
			const c = getComputedStyle(probe).color;
			probe.remove();
			return c;
		});
		await expect(dot).toHaveCSS('background-color', red);
	});

	test('buttons in order, each showing its key; no counts or hints', async ({ page }) => {
		await openTriage(page, dueNotes(['a', 'b', 'c']));
		const acts = page.locator('.tri-acts > *');
		await expect(acts).toHaveText([
			/←\s*Snooze\s*tomorrow/,
			/↓\s*Let go/,
			/Space\s*Skip/,
			/↑\s*Tag/,
			/→\s*Keep/
		]);
		await expect(page.locator('main')).not.toContainText(/swipe|\d+ left|\d+ of/i);
	});

	test('the ▾ snoozes once for the length picked; the ladder still climbs', async ({ page }) => {
		await openTriage(page, dueNotes(['a', 'b', 'c']));
		await page.getByRole('button', { name: 'Snooze length' }).click();
		const pop = page.getByRole('menu', { name: 'Snooze' });
		await expect(pop.getByRole('menuitem')).toHaveCount(4);
		await expect(pop.getByRole('menuitem').nth(1)).toHaveText(/This weekend\s*Sat \d{1,2} \w{3}/);
		await expect(pop).not.toContainText(/swipe|tap|\d+ (notes|left)/i);
		await pop.getByRole('menuitem', { name: /Next week/ }).click();
		await expect(pop).toHaveCount(0);
		const monday = await page.evaluate(() => {
			const d = new Date();
			return new Date(
				d.getFullYear(),
				d.getMonth(),
				d.getDate() + ((8 - d.getDay()) % 7 || 7),
				9
			).getTime();
		});
		await expect.poll(async () => (await stored(page, 'a')).triageDue).toBe(monday);
		await expect.poll(async () => (await stored(page, 'a')).snoozeStep).toBe(1);
		await expect(front(page)).toHaveAttribute('data-id', 'b');
		// the pick is not remembered: the next card's default is its own ladder's
		await expect(page.locator('.tri-acts .snz')).toContainText('tomorrow');
		await page.getByRole('button', { name: 'Snooze length' }).click();
		const day = await page.evaluate(() => {
			const d = new Date(Date.now() + 3 * 864e5);
			return [
				d.toISOString().slice(0, 10),
				new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9).getTime()
			];
		});
		await page.getByLabel('Snooze date').fill(day[0] as string);
		await expect.poll(async () => (await stored(page, 'b')).triageDue).toBe(day[1]);
		await expect.poll(async () => (await stored(page, 'b')).snoozeStep).toBe(1);
		await expect(front(page)).toHaveAttribute('data-id', 'c');
	});

	test('a note snoozed again and again waits longer each time', async ({ page }) => {
		await openTriage(page, [
			note('a', { triageDue: T - 3 * HOUR, snoozeStep: 2 }),
			note('b', { triageDue: T - 2 * HOUR, snoozeStep: 9 })
		]);
		await expect(page.locator('.tri-acts .snz')).toContainText('1 week');
		await page.keyboard.press('ArrowLeft');
		await expect(toast(page)).toContainText('Snoozed · 1 week');
		const week = await page.evaluate(() => {
			const d = new Date();
			return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7, 9).getTime();
		});
		await expect.poll(async () => (await stored(page, 'a')).triageDue).toBe(week);
		await expect.poll(async () => (await stored(page, 'a')).snoozeStep).toBe(3);
		await expect(front(page)).toHaveAttribute('data-id', 'b');
		await expect(page.locator('.tri-acts .snz')).toContainText('3 months');
	});

	test('Enter on the focused ▾ opens the length picker and leaves the card', async ({ page }) => {
		await openTriage(page, dueNotes(['a', 'b']));
		await page.getByRole('button', { name: 'Snooze length' }).focus();
		await page.keyboard.press('Enter');
		await expect(page.getByRole('menu', { name: 'Snooze' })).toBeVisible();
		await expect(editor(page)).toHaveCount(0);
		await expect(front(page)).toHaveAttribute('data-id', 'a');
	});

	test('← snoozes, ↓ lets go, → keeps, ↑ opens the bubbles, Space skips', async ({ page }) => {
		await openTriage(page, dueNotes(['a', 'b', 'c', 'd']));
		await expect(front(page)).toHaveAttribute('data-id', 'a');
		await expect(front(page)).toContainText('new');

		await page.keyboard.press('ArrowUp');
		await expect(page.locator('[data-tagspace]')).toBeVisible();
		await page.keyboard.press('ArrowUp');
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
		await expect(front(page)).toHaveAttribute('data-id', 'a');
		await expect(toast(page)).toHaveCount(0);

		await page.keyboard.press('ArrowLeft');
		await expect(toast(page)).toContainText('Snoozed · tomorrow');
		await expect(front(page)).toHaveAttribute('data-id', 'b');
		await expectSnoozedOnce(page, 'a');

		await page.keyboard.press(' ');
		await expect(front(page)).toHaveAttribute('data-id', 'c');
		await page.keyboard.press('ArrowRight');
		await expect(toast(page)).toContainText('Kept');
		await expect(front(page)).toHaveAttribute('data-id', 'd');
		await page.keyboard.press('ArrowDown');
		await expect(toast(page)).toContainText('Archived');
		// the skipped note comes back at the end
		await expect(front(page)).toHaveAttribute('data-id', 'b');
		await page.keyboard.press('ArrowDown');
		await expect(end(page)).toBeVisible();
		expect(await archivedCount(page)).toBe(2);
	});

	test('rapid double answer acts once', async ({ page }) => {
		await openTriage(page, dueNotes(['a', 'b', 'c']));
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('ArrowDown');
		await expect(front(page)).toHaveAttribute('data-id', 'b');
		// long enough for a second answer, had one been taken, to land
		await page.waitForTimeout(600);
		await expect(front(page)).toHaveAttribute('data-id', 'b');
		expect(await archivedCount(page)).toBe(1);
	});

	test('leaving and coming back while a card is leaving still answers it once', async ({
		page
	}) => {
		await openTriage(page, dueNotes(['a']));
		await page.keyboard.press('ArrowLeft');
		await page.keyboard.press('Escape');
		await tabs(page).getByRole('button', { name: 'Triage' }).click();
		await expect(end(page)).toBeVisible();
		await page.keyboard.press('ArrowLeft');
		await expect(end(page)).toHaveCount(0);
		await expectSnoozedOnce(page, 'a');
	});

	test('a card held when a key answers it does not carry into the bubbles', async ({ page }) => {
		await openTriage(page, dueNotes(['a', 'b']));
		const c = await center(page);
		await page.mouse.move(c.x, c.y);
		await page.mouse.down();
		await page.mouse.move(c.x, c.y - 40, { steps: 4 });
		await page.keyboard.press('ArrowDown');
		await page.mouse.move(c.x, c.y - 200, { steps: 8 });
		await page.mouse.up();
		await expect(front(page)).toHaveAttribute('data-id', 'b');
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
		await expect(page.locator('.ts-chip')).toHaveCount(0);
		expect(await archivedCount(page)).toBe(1);
	});

	test('Enter on a focused ‹ Notes presses it instead of opening the editor', async ({ page }) => {
		await openTriage(page, dueNotes(['a']));
		await leave(page).focus();
		await page.keyboard.press('Enter');
		await expect(front(page)).toHaveCount(0);
		await expect(editor(page)).toHaveCount(0);
	});

	test('dragging shows the stamp, snaps back short of the line, a still press opens the editor', async ({
		page
	}) => {
		await openTriage(page, dueNotes(['a', 'b']));
		const c = await center(page);
		await page.mouse.move(c.x, c.y);
		await page.mouse.down();
		await page.mouse.move(c.x - 60, c.y, { steps: 6 });
		await expect(stamp(page)).toContainText('Snooze');
		await expect(stamp(page)).toContainText('Snooze · tomorrow');
		await expect(page.locator('.tri-acts button.hot')).toContainText('Snooze');
		await page.mouse.up();
		await expect(stamp(page)).not.toContainText('Snooze');
		await expect(front(page)).toHaveAttribute('data-id', 'a');
		await expect(toast(page)).toHaveCount(0);

		// past the line, it answers
		await page.mouse.move(c.x, c.y);
		await page.mouse.down();
		await page.mouse.move(c.x + 140, c.y, { steps: 8 });
		await expect(stamp(page)).toContainText('Keep');
		await page.mouse.up();
		await expect(toast(page)).toContainText('Kept');
		await expect(front(page)).toHaveAttribute('data-id', 'b');

		const c2 = await center(page);
		await page.mouse.move(c2.x, c2.y);
		await page.mouse.down();
		await page.mouse.move(c2.x + 3, c2.y + 2);
		await page.mouse.up();
		await expect(editor(page)).toBeVisible();
	});

	test('in-place editor: Done, Esc and Ctrl+S return to the same card with the edit', async ({
		page
	}) => {
		await openTriage(page, dueNotes(['a', 'b']));
		for (const close of ['Done', 'Escape', 'Control+s']) {
			await front(page).click();
			const text = editor(page).getByRole('textbox', { name: 'Note' });
			await expect(text).toBeFocused();
			await text.press('End');
			await text.pressSequentially(' ' + close);
			if (close === 'Done') await page.getByRole('button', { name: 'Done', exact: true }).click();
			else await page.keyboard.press(close);
			await expect(editor(page)).toHaveCount(0);
			await expect(front(page)).toHaveAttribute('data-id', 'a');
			await expect(front(page)).toContainText(close);
		}
		await expect(leave(page)).toBeVisible();
	});

	test('Ctrl+N from the editor opens a new note', async ({ page }) => {
		await openTriage(page, dueNotes(['a']));
		await front(page).click();
		await editor(page).getByRole('textbox', { name: 'Note' }).press('Control+n');
		await expect(page.locator('.tri-card, [data-triage-editor]')).toHaveCount(0);
		await expect(page.locator('[data-editor]')).toBeFocused();
	});

	test('end of stack: All clear, Notes button; Enter returns to the list', async ({ page }) => {
		await openTriage(page, dueNotes(['a']));
		await page.keyboard.press('ArrowDown');
		await expect(end(page)).toContainText('All clear');
		await expect(end(page).getByRole('button', { name: /Notes/ })).toBeVisible();
		await page.keyboard.press('Enter');
		await expect(end(page)).toHaveCount(0);
		await expect(leave(page)).toHaveCount(0);
	});

	test('‹ Notes with its Esc label sits top left and leaves triage', async ({ page }) => {
		await openTriage(page, dueNotes(['a']));
		await expect(leave(page)).toHaveText(/‹\s*Notes\s*Esc/);
		const b = (await leave(page).boundingBox())!;
		const m = (await page.locator('main').boundingBox())!;
		expect(b.x - m.x).toBeLessThan(30);
		expect(b.y - m.y).toBeLessThan(30);
		await leave(page).click();
		await expect(front(page)).toHaveCount(0);
	});

	test('the stepped-into note has a blank title field with the Untitled placeholder', async ({
		page
	}) => {
		await openTriage(page, dueNotes(['a']));
		await front(page).click();
		const title = editor(page).getByRole('textbox', { name: 'Title' });
		await expect(title).toHaveValue('');
		await expect(title).toHaveAttribute('placeholder', 'Untitled');
	});

	test('Undo in the triage bar reverts the last answer', async ({ page }) => {
		await openTriage(page, dueNotes(['a', 'b']));
		const undo = page.locator('main').getByRole('button', { name: 'Undo' });
		await expect(undo).toBeDisabled();
		await front(page).click();
		await expect(editor(page)).toBeVisible();
		await expect(undo).toBeHidden();
		await page.keyboard.press('Escape');
		await expect(undo).toBeVisible();
		await page.keyboard.press('ArrowDown');
		await expect(front(page)).toHaveAttribute('data-id', 'b');
		await undo.click();
		await expect(front(page)).toHaveAttribute('data-id', 'a');
		expect(await archivedCount(page)).toBe(0);
	});

	const card = (text: string) => ({
		kind: 'text',
		doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
		x: 0,
		y: 0,
		w: 480
	});
	const boards = () =>
		dueNotes(['a', 'b']).map((n) => ({
			...n,
			type: 'whiteboard',
			content: JSON.stringify({ board: 1, seed: [card('plan ' + n.id)] })
		}));
	const thumb = (page: Page) => front(page).locator('svg[aria-label="Board"]');
	const shapeX = (page: Page) =>
		page.evaluate(() => (window as any).__board.getCurrentPageShapes()[0].x as number);
	const selected = (page: Page) =>
		page.evaluate(() => (window as any).__board.getSelectedShapeIds().length as number);
	const shapeCentre = (page: Page) =>
		page.evaluate(() => {
			const ed = (window as any).__board;
			const b = ed.getShapePageBounds(ed.getCurrentPageShapes()[0].id);
			return ed.pageToScreen({ x: b.x + b.w / 2, y: b.y + b.h / 2 }) as { x: number; y: number };
		});

	test('a board card shows a small board', async ({ page }) => {
		await openTriage(page, boards());
		await expect(thumb(page)).toBeVisible();
		await expect(thumb(page)).toContainText('plan a');
		const c = await center(page);
		await page.mouse.move(c.x, c.y);
		await page.mouse.down();
		await page.mouse.move(c.x + 140, c.y, { steps: 8 });
		await expect(stamp(page)).toContainText('Keep');
		await page.mouse.up();
		await expect(front(page)).toHaveAttribute('data-id', 'b');
	});

	test('stepping into a board opens the full board', async ({ page }) => {
		await openTriage(page, boards());
		const rectX = () => thumb(page).locator('rect[data-card]').getAttribute('x');
		await front(page).click();
		await expect(editor(page).locator('.tl-container')).toBeVisible({ timeout: 15_000 });
		await expect.poll(() => page.evaluate(() => !!(window as any).__board)).toBe(true);
		const x0 = await shapeX(page);
		const c = await shapeCentre(page);
		await page.mouse.move(c.x, c.y);
		await page.mouse.down();
		await page.mouse.move(c.x + 50, c.y, { steps: 6 });
		await page.mouse.move(c.x + 100, c.y, { steps: 6 });
		await page.mouse.up();
		await expect.poll(() => shapeX(page)).not.toBe(x0);
		await page.getByRole('button', { name: 'Done' }).click();
		await expect(editor(page)).toHaveCount(0);
		// the only card now: its thumbnail's single rect sits where the board put it
		await expect(thumb(page)).toBeVisible();
		await expect.poll(async () => Number(await rectX())).toBeCloseTo(x0 + 100, -1);
	});

	test('esc first deselects, then leaves', async ({ page }) => {
		await openTriage(page, boards());
		await front(page).click();
		await expect(editor(page).locator('.tl-container')).toBeVisible({ timeout: 15_000 });
		await expect.poll(() => page.evaluate(() => !!(window as any).__board)).toBe(true);
		const c = await shapeCentre(page);
		await page.mouse.click(c.x, c.y);
		await expect.poll(() => selected(page)).toBe(1);
		await page.keyboard.press('Escape');
		await expect.poll(() => selected(page)).toBe(0);
		await expect(editor(page)).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(editor(page)).toHaveCount(0);
		await expect(front(page)).toHaveAttribute('data-id', 'a');
	});

	test('an Esc outside the board is not swallowed after an earlier one deselected', async ({
		page
	}) => {
		await openTriage(page, boards());
		await front(page).click();
		await expect(editor(page).locator('.tl-container')).toBeVisible({ timeout: 15_000 });
		await expect.poll(() => page.evaluate(() => !!(window as any).__board)).toBe(true);
		const c = await shapeCentre(page);
		await page.mouse.click(c.x, c.y);
		await expect.poll(() => selected(page)).toBe(1);
		await page.keyboard.press('Escape');
		await expect.poll(() => selected(page)).toBe(0);
		await editor(page).getByRole('textbox', { name: 'Title' }).click();
		await page.keyboard.press('Escape');
		await expect(editor(page)).toHaveCount(0);
	});

	test('text on a board card is legible', async ({ page }) => {
		await openTriage(page, boards());
		const h = await thumb(page)
			.locator('text')
			.first()
			.evaluate((t) => t.getBoundingClientRect().height);
		// a line's box is about 1.2 em tall
		expect(h).toBeGreaterThan(11 * 1.1);
	});
});

test.describe('triage, phone', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone'));

	const rail = (page: Page) => page.locator('[data-rail]');
	const triageTab = (page: Page) => tabs(page).getByRole('button', { name: 'Triage' });

	test('android back from the in-place editor returns to the stack, then to the list', async ({
		page
	}) => {
		await openTriage(page, dueNotes(['a', 'b']));
		await front(page).tap();
		await expect(editor(page)).toBeVisible();
		await page.goBack();
		await expect(editor(page)).toHaveCount(0);
		await expect(front(page)).toHaveAttribute('data-id', 'a');
		await page.goBack();
		await expect(front(page)).toHaveCount(0);
		await expect(rail(page)).toBeVisible();
	});

	test('the answer toast keeps to one line', async ({ page }) => {
		await openTriage(page, [note('a', { triageDue: T - HOUR })]);
		await page.keyboard.press('ArrowLeft');
		await expect(toast(page)).toContainText('Snoozed · tomorrow');
		const lines = await toast(page)
			.locator('span')
			.first()
			.evaluate((el) => {
				const r = document.createRange();
				r.selectNodeContents(el);
				return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size;
			});
		expect(lines).toBe(1);
	});

	test('opening the app lands on triage only while something is due', async ({ page }) => {
		await seed(page, [note('x')]);
		await page.reload();
		await expect(rail(page)).toBeVisible();
		await expect(front(page)).toHaveCount(0);

		await page.evaluate((n) => (window as any).__seed(n, []), dueNotes(['a']));
		await page.reload();
		await expect(front(page)).toBeVisible();
		await expect(rail(page)).toBeHidden();
	});

	test('coming back to the app with something due lands on triage', async ({ page }) => {
		await seed(page, [note('x')]);
		await page.reload();
		await expect(rail(page)).toBeVisible();
		await page.evaluate((n) => (window as any).__seed(n, []), dueNotes(['a']));
		await expect(front(page)).toHaveCount(0);
		await page.evaluate(() => {
			Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await expect(front(page)).toBeVisible();
		await expect(rail(page)).toBeHidden();
	});

	test('the control beside Skip opens the sheet; a length or a date snoozes the card', async ({
		page
	}) => {
		await openTriage(page, [
			...dueNotes(['a', 'b']),
			note('c', { triageDue: T - HOUR, snoozeStep: 1 })
		]);
		const ctl = page.getByRole('button', { name: /^Snooze · tomorrow/ });
		await expect(ctl).toBeVisible();
		await ctl.tap();
		const sheet = page.getByRole('dialog', { name: 'Snooze' });
		await sheet.getByRole('button', { name: /This weekend/ }).tap();
		await expect(sheet).toHaveCount(0);
		await expect.poll(async () => (await stored(page, 'a')).triageDue).toBeGreaterThan(Date.now());
		await expect(front(page)).toHaveAttribute('data-id', 'b');
		await page.getByRole('button', { name: /^Snooze · tomorrow/ }).tap();
		const day = await page.evaluate(() =>
			new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10)
		);
		await page.getByLabel('Snooze date').fill(day);
		await expect.poll(async () => (await stored(page, 'b')).triageDue).toBeGreaterThan(Date.now());
		await expect(front(page)).toHaveAttribute('data-id', 'c');
		await expect(page.getByRole('button', { name: /^Snooze · 3 days/ })).toBeVisible();
	});

	test('only a Skip button; the tab bar stays put with Triage highlighted', async ({ page }) => {
		await seed(page, dueNotes(['a', 'b']));
		const bar = (await tabs(page).boundingBox())!;
		await page.reload();
		await front(page).waitFor();
		for (const name of ['Snooze', 'Let go', 'Tag', 'Keep']) {
			await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
		}
		await page.getByRole('button', { name: 'Skip' }).tap();
		await expect(front(page)).toHaveAttribute('data-id', 'b');
		await expect(triageTab(page)).toHaveAttribute('aria-pressed', 'true');
		expect(await tabs(page).boundingBox()).toEqual(bar);
		const card = (await front(page).boundingBox())!;
		expect(card.y + card.height).toBeLessThan(bar.y);
	});

	test('swiping up opens the bubbles with the chip under the finger', async ({ page }) => {
		await seed(page, dueNotes(['a']));
		await page.reload();
		await front(page).waitFor();
		const c = await center(page);
		const s = await page.context().newCDPSession(page);
		const at = (y: number) => [{ x: Math.round(c.x), y: Math.round(y) }];
		await s.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(c.y) });
		for (let i = 1; i <= 10; i++) {
			await s.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: at(c.y - 16 * i)
			});
		}
		await expect(page.locator('[data-tagspace]')).toBeVisible();
		const chip = (await page.locator('.ts-chip').boundingBox())!;
		expect(Math.abs(chip.x + chip.width / 2 - c.x)).toBeLessThan(40);
		expect(chip.y + chip.height).toBeLessThanOrEqual(c.y - 160 + 4);
		await s.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await expect(page.locator('[data-tagspace]')).toHaveCount(0);
		await expect(front(page)).toHaveAttribute('data-id', 'a');
		await expect(toast(page)).toHaveCount(0);
	});

	test('swiping up, holding on a membrane zooms in; letting go tags the innermost bubble', async ({
		page
	}) => {
		await seed(page, dueNotes(['a']), [tag('work'), tag('sub', 'work'), tag('core', 'sub')]);
		await page.reload();
		await front(page).waitFor();
		const c = await center(page);
		const s = await page.context().newCDPSession(page);
		const to = (x: number, y: number) =>
			s.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [{ x: Math.round(x), y: Math.round(y) }]
			});
		await s.send('Input.dispatchTouchEvent', {
			type: 'touchStart',
			touchPoints: [{ x: Math.round(c.x), y: Math.round(c.y) }]
		});
		for (let i = 1; i <= 10; i++) await to(c.x, c.y - 16 * i);
		const space = page.locator('[data-tagspace]');
		await expect(space).toBeVisible();
		const w = (await page.locator('[data-bub="work"] .gname').first().boundingBox())!;
		await to(w.x + w.width / 2, w.y + w.height / 2);
		await page.waitForTimeout(650);
		await expect(space).toHaveAttribute('data-level', 'work');
		const k = (await page.locator('[data-bub="core"]').boundingBox())!;
		await to(k.x + k.width / 2, k.y + k.height / 2);
		await s.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await expect(space).toHaveCount(0);
		await expect(front(page).locator('.tc-top .tag')).toHaveText('core');
	});

	test('swiping down lets go; any swipe on the end screen returns to the list', async ({
		page
	}) => {
		await seed(page, dueNotes(['a']));
		await page.reload();
		await front(page).waitFor();
		const c = await center(page);
		const s = await page.context().newCDPSession(page);
		await s.send('Input.dispatchTouchEvent', {
			type: 'touchStart',
			touchPoints: [{ x: c.x, y: c.y }]
		});
		for (let i = 1; i <= 10; i++) {
			await s.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [{ x: c.x, y: c.y + 15 * i }]
			});
		}
		await s.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await expect(toast(page)).toContainText('Archived');
		await expect(end(page)).toContainText('All clear');
		await touchSwipe(page, '.tri-end', -120);
		await expect(rail(page)).toBeVisible();
		await expect(end(page)).toHaveCount(0);
	});
});
