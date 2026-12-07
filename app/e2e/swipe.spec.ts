import { expect, test, type Page } from '@playwright/test';
import { touchSwipe } from './touch';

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

async function seed(page: Page, notes: Seed[]) {
	await page.goto('/');
	await page.locator('[data-rail]').waitFor();
	await page.waitForFunction(() => '__seed' in window);
	await page.evaluate((n) => (window as any).__seed(n, []), notes);
}

const rail = (page: Page) => page.locator('[data-rail]');
const row = (page: Page, id: string) => rail(page).locator(`[data-id="${id}"]`);
const tabs = (page: Page) => page.locator('[data-tabbar]');
const toast = (page: Page) => page.locator('.toast');
const swipe = (page: Page, id: string, dx: number) => touchSwipe(page, `[data-rail] [data-id="${id}"]`, dx);
const banner = (page: Page) => page.getByRole('button', { name: 'Notes are waiting for you' });

async function undo(page: Page) {
	await toast(page).getByRole('button', { name: 'Undo' }).click();
}

async function toArchive(page: Page) {
	await tabs(page).getByRole('button', { name: 'Archive' }).click();
	await expect(rail(page).locator('h1')).toHaveText('Archive');
}

async function toTrash(page: Page) {
	await toArchive(page);
	await rail(page).getByRole('button', { name: 'Trash', exact: true }).click();
	await expect(rail(page).locator('h1')).toHaveText('Trash');
}

test.describe('row swipes, phone', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone'));

	test('Stream row: left archives, right puts it in Now; Undo puts it back', async ({ page }) => {
		await seed(page, [note('a')]);
		await swipe(page, 'a', -170);
		await expect(row(page, 'a')).toHaveCount(0);
		await expect(toast(page)).toContainText('Archived');
		await undo(page);
		await expect(row(page, 'a')).toBeVisible();
		await expect(row(page, 'a')).not.toHaveAttribute('data-now');

		await swipe(page, 'a', 170);
		await expect(row(page, 'a')).toHaveAttribute('data-now', '');
		await expect(toast(page)).toContainText('In Now');
		await undo(page);
		await expect(row(page, 'a')).not.toHaveAttribute('data-now');
		await expect(row(page, 'a')).toBeVisible();
	});

	test('Now row: no buttons; left is Done, right snoozes; Undo puts it back', async ({ page }) => {
		await seed(page, [note('a', { triage: 'now' })]);
		await expect(row(page, 'a')).toHaveAttribute('data-now', '');
		await expect(row(page, 'a').getByRole('button')).toHaveCount(0);

		await swipe(page, 'a', -170);
		await expect(row(page, 'a')).toHaveCount(0);
		await expect(toast(page)).toContainText('Done');
		await undo(page);
		await expect(row(page, 'a')).toHaveAttribute('data-now', '');

		await swipe(page, 'a', 170);
		await expect(toast(page)).toContainText('Snoozed');
		await expect(row(page, 'a')).toBeVisible();
		await expect(row(page, 'a')).not.toHaveAttribute('data-now');
		await undo(page);
		await expect(row(page, 'a')).toHaveAttribute('data-now', '');
	});

	test('Archive row: left trashes, right brings it back live and due now; Undo puts it back', async ({ page }) => {
		await page.clock.install();
		await seed(page, [note('a', { archived: true })]);
		await toArchive(page);
		await swipe(page, 'a', -170);
		await expect(row(page, 'a')).toHaveCount(0);
		await expect(toast(page)).toContainText('Trashed');
		await undo(page);
		await expect(row(page, 'a')).toBeVisible();

		await swipe(page, 'a', 170);
		await expect(row(page, 'a')).toHaveCount(0);
		await expect(toast(page)).toContainText('Restored');
		await undo(page);
		await expect(row(page, 'a')).toBeVisible();

		await swipe(page, 'a', 170);
		await expect(row(page, 'a')).toHaveCount(0);
		await tabs(page).getByRole('button', { name: 'Notes', exact: true }).click();
		await expect(row(page, 'a')).toBeVisible();
		await expect(row(page, 'a')).not.toHaveAttribute('data-now');
		await page.clock.fastForward(60_000); // the list rechecks what's due once a minute
		await expect(banner(page)).toBeVisible();
	});

	test('Trash row: left deletes for good, right puts it back in the Archive; Undo puts it back', async ({ page }) => {
		await seed(page, [note('a', { archived: true, trashedAt: T - DAY })]);
		await toTrash(page);
		await swipe(page, 'a', -170);
		await expect(row(page, 'a')).toHaveCount(0);
		await expect(toast(page)).toContainText('Deleted');
		await undo(page);
		await expect(row(page, 'a')).toBeVisible();

		await swipe(page, 'a', 170);
		await expect(row(page, 'a')).toHaveCount(0);
		await expect(toast(page)).toContainText('Back in Archive');
		await undo(page);
		await expect(row(page, 'a')).toBeVisible();
	});

	test('a short swipe snaps back with no change', async ({ page }) => {
		await seed(page, [note('a')]);
		await swipe(page, 'a', -60);
		await swipe(page, 'a', 60);
		await page.waitForTimeout(400);
		await expect(row(page, 'a')).toBeVisible();
		await expect(row(page, 'a')).not.toHaveAttribute('data-now');
		await expect(row(page, 'a')).not.toHaveClass(/swiping/);
		await expect(toast(page)).toHaveCount(0);
		await expect(page.locator('[data-main]')).toBeHidden();
	});

	test('the row shows the action as it slides, in full color past the threshold', async ({ page }) => {
		await seed(page, [note('a')]);
		const b = (await row(page, 'a').boundingBox())!;
		const cdp = await page.context().newCDPSession(page);
		const at = (x: number) => [{ x: Math.round(x), y: Math.round(b.y + b.height / 2) }];
		const x0 = b.x + b.width / 2;
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(x0) });
		for (let i = 1; i <= 6; i++) {
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(x0 - i * 10) });
			await page.waitForTimeout(16);
		}
		await expect(row(page, 'a')).toHaveClass(/swiping/);
		await expect(row(page, 'a')).not.toHaveClass(/\bgo\b/);
		await expect(row(page, 'a').locator('.sw-lbl')).toHaveText('Archive');
		for (let i = 7; i <= 16; i++) {
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(x0 - i * 10) });
			await page.waitForTimeout(16);
		}
		await expect(row(page, 'a')).toHaveClass(/\bgo\b/);
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await expect(row(page, 'a')).toHaveCount(0);
	});
});
