import { expect, test, type Page } from '@playwright/test';

const DAY = 24 * 3_600_000;
const T = Date.now();

type N = Record<string, unknown>;
const t = (text: string): N => ({ type: 'text', text });
const p = (...content: N[]): N =>
	content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
const ref = (id: string): N => ({ type: 'footnoteRef', attrs: { id } });
const notes = (...fs: [string, string][]): N => ({
	type: 'footnotes',
	content: fs.map(([id, text]) => ({ type: 'footnote', attrs: { id }, content: [p(t(text))] }))
});
const doc = (...content: N[]) => JSON.stringify({ type: 'doc', content });

const note = (id: string, content: string): N => ({
	id,
	type: 'rich',
	content,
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
	fieldTimes: {}
});

async function open(page: Page, content: string) {
	await page.goto('/');
	await page.locator('[data-rail]').waitFor();
	await page.waitForFunction(() => '__seed' in window);
	await page.evaluate((n) => (window as any).__seed(n, []), [note('r', content)]);
	await page.locator('[data-rail] [data-id="r"]').click();
	await editor(page).waitFor();
}

const editor = (page: Page) => page.locator('[data-editor][contenteditable="true"]');
const markers = (page: Page) => editor(page).locator('sup[data-fn]');
const items = (page: Page) => editor(page).locator('ol[data-footnotes] > li');
const start = (page: Page) =>
	editor(page)
		.locator('> p')
		.first()
		.click({ position: { x: 1, y: 4 } });
const insert = (page: Page) => page.getByRole('button', { name: 'Footnote', exact: true }).click();

const stored = (page: Page) =>
	page.evaluate(
		() =>
			new Promise<string>((resolve) => {
				const req = indexedDB.open('notes');
				req.onsuccess = () => {
					const get = req.result.transaction('notes').objectStore('notes').get('r');
					get.onsuccess = () => resolve(get.result.content);
				};
			})
	);

test.describe('footnotes', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('insert numbers in order', async ({ page }) => {
		await open(page, doc(p(t('x'))));
		await editor(page).click();
		await page.keyboard.press('Control+a');
		await page.keyboard.type('a');
		await insert(page);
		await page.keyboard.type('note A');
		await editor(page).locator('> p').first().click();
		await page.keyboard.type(' b');
		await insert(page);
		await page.keyboard.type('note B');
		await expect(markers(page)).toHaveText(['1', '2']);
		await expect(items(page)).toHaveText(['note A', 'note B']);
		await expect
			.poll(async () => {
				const d = JSON.parse(await stored(page));
				const ids = d.content[0].content.filter((n: N) => n.type === 'footnoteRef');
				const box = d.content[d.content.length - 1];
				return [ids.length, box.type, box.content.length, JSON.stringify(box)];
			})
			.toEqual([2, 'footnotes', 2, expect.stringContaining('note B')]);
	});

	test('insert before renumbers', async ({ page }) => {
		await open(
			page,
			doc(p(t('a'), ref('f1'), t(' b'), ref('f2')), notes(['f1', 'note A'], ['f2', 'note B']))
		);
		await start(page);
		await insert(page);
		await page.keyboard.type('note Z');
		await expect(markers(page)).toHaveText(['1', '2', '3']);
		await expect(items(page)).toHaveText(['note Z', 'note A', 'note B']);
	});

	test('a footnote goes after the selection, which stays', async ({ page }) => {
		await open(page, doc(p(t('keep this'))));
		await editor(page).click();
		await page.keyboard.press('End');
		await page.keyboard.press('Shift+Home');
		await insert(page);
		await page.keyboard.type('note A');
		await expect(editor(page).locator('> p').first()).toHaveText('keep this1');
		await expect(items(page)).toHaveText(['note A']);
	});

	test('deleting a marker removes its entry', async ({ page }) => {
		await open(
			page,
			doc(p(t('a'), ref('f1'), t(' b'), ref('f2')), notes(['f1', 'note A'], ['f2', 'note B']))
		);
		await start(page);
		await page.keyboard.press('ArrowRight');
		// onto the marker: selects it
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press('Backspace');
		await expect(editor(page).locator('> p').first()).toHaveText('a b1');
		await expect(markers(page)).toHaveText(['1']);
		await expect(items(page)).toHaveText(['note B']);
		await expect.poll(() => stored(page)).not.toContain('note A');
	});

	test('clicking a marker jumps', async ({ page }) => {
		const filler = Array.from({ length: 80 }, (_, i) => p(t(`line ${i}`)));
		await open(
			page,
			doc(
				p(t('a'), ref('f1'), t(' b'), ref('f2')),
				...filler,
				notes(['f1', 'note A'], ['f2', 'note B'])
			)
		);
		await expect(items(page).nth(1)).not.toBeInViewport();
		await markers(page).nth(1).click();
		await expect(items(page).nth(1)).toBeInViewport();
		await expect(editor(page)).toBeFocused();
		const inside = await page.evaluate(() => {
			const li = document.querySelectorAll('[data-editor] ol[data-footnotes] > li')[1];
			const s = getSelection();
			return !!s?.anchorNode && li.contains(s.anchorNode);
		});
		expect(inside).toBe(true);
		await page.keyboard.type('!');
		await expect(items(page)).toHaveText(['note A', 'note B!']);
	});

	test('undo', async ({ page }) => {
		await open(page, doc(p(t('start'))));
		await editor(page).click();
		await editor(page).locator('> p').first().click();
		await insert(page);
		await expect(markers(page)).toHaveCount(1);
		await expect(items(page)).toHaveCount(1);
		await page.keyboard.press('Control+z');
		await expect(markers(page)).toHaveCount(0);
		await expect(editor(page).locator('ol[data-footnotes]')).toHaveCount(0);
		await expect(editor(page)).toHaveText('start');
		await page.keyboard.press('Control+Shift+z');
		await expect(markers(page)).toHaveText(['1']);
		await expect(items(page)).toHaveCount(1);
	});
});
