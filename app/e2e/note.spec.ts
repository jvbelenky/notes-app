import { expect, test, type Page } from '@playwright/test';

const editor = (page: Page) => page.getByRole('textbox', { name: 'Note', exact: true });
const titleField = (page: Page) => page.getByRole('textbox', { name: 'Title' });
const rows = (page: Page) => page.locator('[data-rail] [data-id]');

async function addNote(page: Page, text: string, title = '') {
	await page.keyboard.press('Control+n');
	await editor(page).fill(text);
	if (title) await titleField(page).fill(title);
}

test.describe('note title', () => {
	test('is a large bold borderless first line of the page, not in the bar', async ({ page }) => {
		await page.goto('/');
		await page.getByRole('button', { name: 'New note' }).click();
		await editor(page).fill('body text');
		const title = page.locator('[data-main] .pane').locator('[data-title]');
		await expect(title).toHaveCount(1);
		await expect(title).toHaveAttribute('placeholder', 'Untitled');
		await expect(title).toHaveCSS('border-top-width', '0px');
		await expect(title).toHaveCSS('font-weight', '700');
		const size = await title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
		expect(size).toBeGreaterThanOrEqual(28);
		const t = (await title.boundingBox())!;
		const b = (await editor(page).boundingBox())!;
		expect(t.y).toBeLessThan(b.y);
	});

	test('meta line sits under the title and above the body', async ({ page }) => {
		await page.goto('/');
		await page.getByRole('button', { name: 'New note' }).click();
		await editor(page).fill('body text');
		const pane = page.locator('[data-main] .pane');
		const line = pane.locator('[data-meta-line]');
		await expect(line).toHaveCount(1);
		await expect(line.locator('[data-meta]')).toHaveText(
			/^[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M$/
		);
		await expect(line).toContainText('Stream');
		const t = (await titleField(page).boundingBox())!;
		const m = (await line.boundingBox())!;
		const b = (await editor(page).boundingBox())!;
		expect(m.y).toBeGreaterThanOrEqual(t.y + t.height - 1);
		expect(m.y).toBeLessThan(b.y);
	});

	for (const kind of ['plain', 'rich'] as const) {
		test(`the title scrolls away with a long ${kind} note`, async ({ page }) => {
			await page.goto('/');
			await page.getByRole('button', { name: 'New note' }).click();
			await editor(page).fill(Array.from({ length: 120 }, (_, i) => `line ${i}`).join('\n'));
			if (kind === 'rich') await page.getByRole('button', { name: 'Rich text' }).click();
			const pane = page.locator('[data-main] .pane');
			const title = titleField(page);
			await expect(title).toBeInViewport();
			const box = (await pane.boundingBox())!;
			await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
			await page.mouse.wheel(0, 1500);
			await expect(title).not.toBeInViewport();
			await page.mouse.wheel(0, -5000);
			await expect(title).toBeInViewport();
		});
	}

	test('typing at the end of a long plain note keeps the caret in view', async ({ page }, info) => {
		await page.goto('/');
		await page.getByRole('button', { name: 'New note' }).click();
		await editor(page).fill(Array.from({ length: 120 }, (_, i) => `line ${i}`).join('\n'));
		await page.keyboard.press('Control+End');
		await page.keyboard.type('\nlast');
		const page_ = page.locator('[data-main] .plain');
		if (info.project.name !== 'phone') {
			await expect
				.poll(() => page_.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
				.toBeLessThan(80);
		} else {
			// the text ends above the round Done, not under it
			const lastLine = await editor(page).evaluate(
				(el) => el.getBoundingClientRect().bottom - parseFloat(getComputedStyle(el).paddingBottom)
			);
			const done = (await page.getByRole('button', { name: 'Done' }).boundingBox())!;
			expect(lastLine).toBeLessThan(done.y);
		}
		expect(await page_.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	});

	test('typing in the middle of a long plain note does not move the view', async ({ page }) => {
		await page.goto('/');
		await page.getByRole('button', { name: 'New note' }).click();
		await editor(page).fill(Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n'));
		const scroller = page.locator('[data-main] .plain');
		await scroller.evaluate((el) => (el.scrollTop = 2000));
		const before = await scroller.evaluate((el) => el.scrollTop);
		expect(before).toBeGreaterThan(1000);
		// click into the text, in the middle of what is shown
		const box = (await scroller.boundingBox())!;
		await page.mouse.click(box.x + 60, box.y + box.height / 2);
		await page.keyboard.type('abc');
		await expect(editor(page)).toHaveValue(/abc/);
		const after = await scroller.evaluate((el) => el.scrollTop);
		expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
		// the caret's line is still on screen
		const caret = await editor(page).evaluate((el: HTMLTextAreaElement) => {
			const line = el.value.slice(0, el.selectionStart).split('\n').length - 1;
			const lh = parseFloat(getComputedStyle(el).lineHeight);
			return el.getBoundingClientRect().top + 16 + line * lh;
		});
		expect(caret).toBeGreaterThan(box.y);
		expect(caret).toBeLessThan(box.y + box.height);
	});

	test('Enter goes to the body; renaming from the list shows in the title', async ({
		page
	}, info) => {
		await page.goto('/');
		await page.getByRole('button', { name: 'New note' }).click();
		await editor(page).fill('body text');
		await titleField(page).fill('Groceries');
		await titleField(page).press('Enter');
		await expect(editor(page)).toBeFocused();
		test.skip(info.project.name !== 'desktop', 'renaming in the rail is a desktop gesture');
		await rows(page).first().dblclick();
		const input = page.locator('[data-rail]').getByRole('textbox', { name: 'Note title' });
		await input.fill('Pantry');
		await input.press('Enter');
		await expect(titleField(page)).toHaveValue('Pantry');
	});
});

test.describe('desktop note pane', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('typing updates the list row and the title renames it in semibold', async ({ page }) => {
		await page.goto('/');
		await addNote(page, 'buy oat milk');
		await expect(rows(page)).toHaveCount(1);
		await expect(rows(page).first()).toContainText('buy oat milk');
		await titleField(page).fill('Groceries');
		const title = rows(page).first().locator('.t');
		await expect(title).toHaveText('Groceries');
		await expect(title).toHaveCSS('font-weight', '600');
	});

	test('meta shows the edit date, and the snooze note', async ({ page }) => {
		await page.goto('/');
		await addNote(page, 'remember this');
		const meta = page.locator('[data-meta]');
		await expect(meta).toHaveText(/^[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M$/);
		await page.getByRole('button', { name: 'Note menu' }).click();
		await page.getByRole('menuitem', { name: 'Snooze until…' }).click();
		await expect(page.getByRole('menuitem', { name: /This weekend/ })).toBeVisible();
		await page.getByRole('menuitem', { name: /Next week/ }).click();
		await expect(meta).toContainText('· back ');
	});

	test('meta shows "· back tomorrow" for a snoozed note, nothing extra for a kept one', async ({
		page
	}) => {
		await page.goto('/');
		await expect(editor(page)).toBeVisible();
		await page.evaluate(
			() =>
				new Promise<void>((resolve, reject) => {
					const open = indexedDB.open('notes');
					open.onerror = () => reject(open.error);
					open.onsuccess = () => {
						const db = open.result;
						const tx = db.transaction('notes', 'readwrite');
						tx.objectStore('notes').put({
							id: 'seed-now',
							type: 'plain',
							content: 'urgent thing',
							title: '',
							createdAt: Date.now(),
							editedAt: Date.now() + 5000,
							tags: [],
							order: 1,
							archived: false,
							trashedAt: null,
							triage: 'on',
							triageDue: Date.now() + 26 * 3_600_000,
							snoozeStep: 0,
							deleted: false,
							fieldTimes: {}
						});
						tx.oncomplete = () => resolve();
					};
				})
		);
		await page.reload();
		await expect(page.locator('[data-meta]')).toContainText('· back tomorrow');
	});

	test('tag menu: Stream first, tags tint the row, new tags take the next color', async ({
		page
	}) => {
		await page.goto('/');
		await addNote(page, 'a tagged note');
		await page.getByRole('button', { name: 'Note tags' }).click();
		const menu = page.getByRole('menu', { name: 'Tags' });
		await expect(menu.getByRole('menuitemradio').first()).toHaveText(/Stream/);
		await menu.getByRole('textbox', { name: 'New tag' }).fill('Plans');
		await page.keyboard.press('Enter');
		await menu.getByRole('textbox', { name: 'New tag' }).fill('Chores');
		await page.keyboard.press('Enter');
		const colorOf = async (name: string) =>
			menu.getByRole('menuitemcheckbox', { name }).locator('.tag').getAttribute('style');
		expect(await colorOf('Plans')).toContain('--t-blue');
		expect(await colorOf('Chores')).toContain('--t-purple');
		await expect(menu.getByRole('menuitemcheckbox', { name: 'Plans' })).toHaveAttribute(
			'aria-checked',
			'true'
		);
		await expect(rows(page).first()).toHaveAttribute('style', /--t-blue/);
		await menu.getByRole('menuitemcheckbox', { name: 'Plans' }).click();
		await expect(rows(page).first()).not.toHaveAttribute('style', /--t-blue/);
		const items = menu.getByRole('menuitem');
		await expect(items.last()).toHaveText(/Move to Archive/);
		await items.last().click();
		await expect(page.getByRole('menu')).toHaveCount(0);
		await expect(rows(page)).toHaveCount(0);
	});

	test('tag menu offers Restore from Archive for an archived note', async ({ page }) => {
		await page.goto('/');
		await addNote(page, 'old reference');
		await page.keyboard.press('Control+e');
		await page.locator('[data-tabbar]').getByRole('button', { name: 'Archive' }).click();
		await rows(page).first().click();
		await page.getByRole('button', { name: 'Note tags' }).click();
		await expect(page.getByRole('menuitem').last()).toHaveText(/Restore from Archive/);
	});

	test('note menu: actions, count line, copy, and no Share without navigator.share', async ({
		page,
		context
	}) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await page.addInitScript(() => {
			Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
		});
		await page.goto('/');
		await addNote(page, 'hello brave new world');
		await page.getByRole('button', { name: 'Note menu' }).click();
		const menu = page.getByRole('menu', { name: 'Note' });
		await expect(menu.getByRole('menuitem', { name: 'Snooze until…' })).toBeVisible();
		await expect(menu.getByRole('menuitem', { name: 'Copy all' })).toBeVisible();
		await expect(menu.getByRole('menuitem', { name: 'Move to Archive' })).toBeVisible();
		await expect(menu.getByRole('menuitem', { name: 'Share' })).toHaveCount(0);
		await expect(menu).toContainText('4 words · 21 characters');
		await menu.getByRole('menuitem', { name: 'Copy all' }).click();
		await expect(page.getByRole('status')).toHaveText(/Copied/);
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('hello brave new world');
	});

	test('note menu has Share when navigator.share exists', async ({ page }) => {
		await page.addInitScript(() => {
			Object.defineProperty(navigator, 'share', {
				value: (d: unknown) => ((window as unknown as { shared: unknown }).shared = d),
				configurable: true
			});
		});
		await page.goto('/');
		await addNote(page, 'share me', 'Greeting');
		await page.getByRole('button', { name: 'Note menu' }).click();
		await page.getByRole('menuitem', { name: 'Share' }).click();
		expect(
			await page.evaluate(() => (window as unknown as { shared: { text: string } }).shared.text)
		).toBe('share me');
	});

	test('Move to Trash from an archived note', async ({ page }) => {
		await page.goto('/');
		await addNote(page, 'to bin');
		await page.getByRole('button', { name: 'Note menu' }).click();
		await page.getByRole('menuitem', { name: 'Move to Archive' }).click();
		await page.locator('[data-tabbar]').getByRole('button', { name: 'Archive' }).click();
		await rows(page).first().click();
		await page.getByRole('button', { name: 'Note menu' }).click();
		await page.getByRole('menuitem', { name: 'Move to Trash' }).click();
		await expect(page.getByRole('status')).toHaveText(/Trashed/);
	});

	test('a blank new note is not listed, and Ctrl+N reuses it', async ({ page }) => {
		await page.goto('/');
		await addNote(page, 'first');
		await addNote(page, 'second');
		await expect(rows(page)).toHaveCount(2);
		await page.keyboard.press('Control+n');
		await expect(editor(page)).toHaveValue('');
		await expect(rows(page)).toHaveCount(2);
		await page.keyboard.press('Control+n');
		await expect(editor(page)).toHaveValue('');
		await rows(page).first().click();
		await expect(editor(page)).not.toHaveValue('');
		await expect(rows(page)).toHaveCount(2);
		await page.keyboard.press('Control+n');
		await editor(page).fill('third');
		await expect(rows(page)).toHaveCount(3);
	});

	test('Ctrl+N while the tag editor is open closes it and focuses a new note', async ({ page }) => {
		await page.goto('/');
		await page.locator('[data-tabbar]').getByRole('button', { name: 'Tags' }).click();
		await expect(page.getByRole('button', { name: 'Back to notes' })).toBeVisible();
		await page.keyboard.press('Control+n');
		await expect(page.getByRole('button', { name: 'Back to notes' })).toHaveCount(0);
		await expect(editor(page)).toBeFocused();
	});

	test('Ctrl+E archives, Ctrl+Z (outside text) undoes, F2 renames the open note in the list', async ({
		page
	}) => {
		await page.goto('/');
		await addNote(page, 'keyboard note');
		await page.keyboard.press('Control+e');
		await expect(rows(page)).toHaveCount(0);
		await page.locator('body').click({ position: { x: 700, y: 500 } });
		await page.keyboard.press('Control+z');
		await expect(rows(page)).toHaveCount(1);
		await rows(page).first().click();
		await page.keyboard.press('F2');
		await expect(
			page.locator('[data-rail]').getByRole('textbox', { name: 'Note title' })
		).toBeFocused();
	});

	test('resumes the open note after a reload', async ({ page }) => {
		await page.goto('/');
		await addNote(page, 'one');
		await addNote(page, 'two');
		await rows(page).filter({ hasText: 'one' }).click();
		await expect(editor(page)).toHaveValue('one');
		await page.waitForTimeout(500);
		await page.reload();
		await expect(editor(page)).toHaveValue('one');
	});
});

test.describe('phone note screen', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone'));

	test('list and note are separate screens with a back button', async ({ page }) => {
		await page.goto('/');
		await page.getByRole('button', { name: 'New note' }).tap();
		await editor(page).fill('phone note');
		await expect(page.getByRole('button', { name: 'Back to notes' })).toBeVisible();
		await page.getByRole('button', { name: 'Back to notes' }).tap();
		await expect(rows(page)).toHaveCount(1);
		await expect(editor(page)).toBeHidden();
		await rows(page).first().tap();
		await expect(editor(page)).toHaveValue('phone note');
	});
});
