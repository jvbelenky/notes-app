import { expect, test, type Page } from '@playwright/test';

const MIN = 60_000;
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
	conflict: null,
	fieldTimes: {},
	...over
});

const version = (id: string, noteId: string, over: Seed = {}): Seed => ({
	id,
	noteId,
	createdAt: T - 10 * MIN,
	kind: 'auto',
	type: 'plain',
	title: '',
	content: id,
	dismissed: false,
	...over
});

const editor = (page: Page) => page.getByRole('textbox', { name: 'Note', exact: true });
const panel = (page: Page) => page.getByRole('complementary', { name: 'History' });
const row = (page: Page, id: string) => page.locator(`[data-rail] [data-id="${id}"]`);

async function seed(page: Page, notes: Seed[], versions: Seed[]) {
	await page.goto('/');
	await page.locator('[data-rail]').waitFor();
	await page.waitForFunction(() => '__seedVersions' in window);
	await page.evaluate(
		async ([n, v]) => {
			const w = window as any;
			await w.__seedVersions(v);
			w.__seed(n, []);
		},
		[notes, versions]
	);
}

/** Opens the note from the list, unless it is already open (as the phone reopens it). */
async function openNote(page: Page, id: string, text: string) {
	await expect(editor(page).or(row(page, id)).filter({ visible: true }).first()).toBeVisible();
	if (await row(page, id).isVisible()) await row(page, id).click();
	await expect(editor(page)).toHaveValue(text);
}

test('History lists versions and Restore brings one back', async ({ page }) => {
	await seed(
		page,
		[note('n', { content: 'what it says now' })],
		[
			version('older', 'n', { content: 'an older text\nsecond line' }),
			version('oldest', 'n', { content: 'the oldest text', createdAt: T - DAY })
		]
	);
	await openNote(page, 'n', 'what it says now');
	await page.getByRole('button', { name: 'Note menu' }).click();
	await page.getByRole('menuitem', { name: 'History' }).click();

	const items = panel(page).locator('[data-version]');
	await expect(items).toHaveCount(2);
	await expect(items.first()).toContainText('an older text');
	await expect(items.first()).not.toContainText('second line');
	await expect(items.last()).toContainText('the oldest text');
	await expect(panel(page).getByRole('button', { name: 'Restore' })).toHaveCount(0);

	await items.first().click();
	await expect(panel(page).locator('[data-preview]')).toHaveText(/an older text\s+second line/);
	await panel(page).getByRole('button', { name: 'Restore' }).click();
	await expect(editor(page)).toHaveValue('an older text\nsecond line');
	await expect(page.getByRole('status')).toContainText('Restored');
	// what was there is in History now
	await expect(items).toHaveCount(3);
	await expect(items.first()).toContainText('what it says now');

	await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
	await expect(editor(page)).toHaveValue('what it says now');
	await panel(page).getByRole('button', { name: 'Close' }).click();
	await expect(panel(page)).toHaveCount(0);
	await expect(editor(page)).toBeVisible();
});

test('History is empty for a note with none', async ({ page }) => {
	await seed(page, [note('n', { content: 'fresh' })], []);
	await openNote(page, 'n', 'fresh');
	await page.getByRole('button', { name: 'Note menu' }).click();
	await page.getByRole('menuitem', { name: 'History' }).click();
	await expect(panel(page).getByText('No history')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(panel(page)).toHaveCount(0);
});

test('conflict banner: Compare opens the version, Dismiss hides the banner', async ({ page }) => {
	await seed(
		page,
		[note('n', { content: 'my side', conflict: 'c1' })],
		[
			version('a1', 'n', { content: 'before both' }),
			version('c1', 'n', { kind: 'conflict', content: 'their side', createdAt: T - 2000 })
		]
	);
	await openNote(page, 'n', 'my side');
	const banner = page.locator('[data-conflict]');
	await expect(banner).toContainText('Edited on two devices');

	await banner.getByRole('button', { name: 'Compare' }).click();
	await expect(panel(page).locator('[data-preview]')).toHaveText('their side');
	await expect(panel(page).getByRole('button', { name: 'Restore' })).toBeVisible();
	await panel(page).getByRole('button', { name: 'Close' }).click();

	await banner.getByRole('button', { name: 'Dismiss' }).click();
	await expect(banner).toHaveCount(0);
	await expect(editor(page)).toHaveValue('my side');
	await page.reload();
	await openNote(page, 'n', 'my side');
	await expect(page.locator('[data-conflict]')).toHaveCount(0);
	// still in History
	await page.getByRole('button', { name: 'Note menu' }).click();
	await page.getByRole('menuitem', { name: 'History' }).click();
	await expect(panel(page).locator('[data-version]')).toHaveCount(2);
});
