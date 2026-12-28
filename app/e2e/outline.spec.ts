import { expect, test, type Page } from '@playwright/test';

const DAY = 86_400_000;
const T = Date.now();

type Seed = Record<string, unknown>;
type PMNode = Record<string, unknown>;

const text = (t: string, marks?: PMNode[]): PMNode => ({ type: 'text', text: t, marks });
const para = (...content: PMNode[]): PMNode => ({ type: 'paragraph', content });
const heading = (level: number, t: string): PMNode => ({
	type: 'heading',
	attrs: { level },
	content: [text(t)]
});
const doc = (...content: PMNode[]) => JSON.stringify({ type: 'doc', content });
const filler = (n: number) => Array.from({ length: n }, (_, i) => para(text(`line ${i}`)));

const note = (id: string, over: Seed = {}): Seed => ({
	id,
	type: 'rich',
	content: doc(para(text('start'))),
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

/** Records window.open's calls in `window.__opened`. */
async function stubOpen(page: Page) {
	await page.evaluate(() => {
		const w = window as any;
		w.__opened = [];
		w.open = (...args: unknown[]) => {
			w.__opened.push(args[0]);
			return null;
		};
	});
}
const opened = (page: Page) => page.evaluate(() => (window as any).__opened as string[]);

/** Where the middle of `url` sits in the plain editor, measured on a copy of its text. */
const urlPoint = (page: Page, url: string) =>
	page.locator('textarea[data-editor]').evaluate((el: HTMLTextAreaElement, url) => {
		const cs = getComputedStyle(el);
		const m = document.createElement('div');
		for (const k of ['font', 'padding', 'border', 'letterSpacing', 'lineHeight', 'boxSizing'])
			(m.style as any)[k] = (cs as any)[k];
		Object.assign(m.style, {
			position: 'absolute',
			visibility: 'hidden',
			whiteSpace: 'pre-wrap',
			overflowWrap: cs.overflowWrap,
			width: el.clientWidth + 'px',
			top: '0',
			left: '0'
		});
		const i = el.value.indexOf(url);
		const span = document.createElement('span');
		span.textContent = url;
		m.append(el.value.slice(0, i), span, el.value.slice(i + url.length));
		document.body.append(m);
		const a = m.getBoundingClientRect();
		const r = span.getClientRects()[0];
		m.remove();
		return { x: r.left - a.left + Math.min(r.width / 2, 40), y: r.top - a.top + r.height / 2 };
	}, url);

const row = (page: Page, id: string) => page.locator(`[data-rail] [data-id="${id}"]`);
const rich = (page: Page) => page.locator('[data-editor][contenteditable="true"]');
const plain = (page: Page) => page.locator('textarea[data-editor]');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

const headed = () =>
	note('h', {
		content: doc(
			heading(1, 'First'),
			...filler(60),
			heading(2, 'Second'),
			...filler(60),
			heading(3, 'Third'),
			...filler(60)
		)
	});

async function outlineFromMenu(page: Page) {
	await button(page, 'Note menu').click();
	await page.getByRole('menuitem', { name: 'Outline' }).click();
}

test.describe('outline', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('outline greyed without headings', async ({ page }) => {
		await seed(page, [note('p', { type: 'plain', content: '# not a heading here' })]);
		await row(page, 'p').click();
		await button(page, 'Note menu').click();
		await expect(page.getByRole('menuitem', { name: 'Outline' })).toBeDisabled();
	});

	test('outline lists and scrolls', async ({ page }) => {
		await seed(page, [headed()]);
		await row(page, 'h').click();
		await expect(rich(page)).toBeVisible();
		await outlineFromMenu(page);
		const outline = page.locator('[data-outline]');
		await expect(outline.locator('[data-heading]')).toHaveText(['First', 'Second', 'Third']);
		await expect(row(page, 'h')).toBeHidden();

		await outline.getByRole('button', { name: 'Third' }).click();
		const third = rich(page).locator('h3');
		await expect
			.poll(async () => {
				const h = await third.boundingBox();
				const box = await page.locator('.rich').boundingBox();
				return !!h && !!box && h.y >= box.y && h.y < box.y + box.height;
			})
			.toBe(true);

		await button(page, 'Close outline').click();
		await expect(outline).toHaveCount(0);
		await expect(row(page, 'h')).toBeVisible();
	});

	test('outline opens a hidden list', async ({ page }) => {
		await seed(page, [headed()]);
		await row(page, 'h').click();
		await button(page, 'Hide list').click();
		await expect(page.locator('[data-rail]')).toBeHidden();
		await outlineFromMenu(page);
		await expect(page.locator('[data-rail]')).toBeVisible();
		await expect(
			page.locator('[data-outline]').getByRole('button', { name: 'Second' })
		).toBeVisible();
	});

	test('code note is monospace', async ({ page }) => {
		await seed(page, [
			note('c', { type: 'plain', content: 'ssh host' }),
			note('t', { type: 'plain', content: 'Buy milk', order: 2, editedAt: T - 2000 })
		]);
		await row(page, 'c').click();
		await expect(plain(page)).toHaveValue('ssh host');
		expect(await plain(page).evaluate((el) => getComputedStyle(el).fontFamily)).toContain('mono');
		await row(page, 't').click();
		await expect(plain(page)).toHaveValue('Buy milk');
		expect(await plain(page).evaluate((el) => getComputedStyle(el).fontFamily)).not.toContain(
			'mono'
		);
	});

	test('code block copy', async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await seed(page, [
			note('k', {
				content: doc(para(text('above')), {
					type: 'codeBlock',
					content: [text('npm run build\nnpm run deploy')]
				})
			})
		]);
		await row(page, 'k').click();
		await expect(rich(page).locator('pre')).toHaveText('npm run build\nnpm run deploy');
		await rich(page).locator('pre').hover();
		await button(page, 'Copy').click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toBe('npm run build\nnpm run deploy');
	});

	test('ctrl+click opens link', async ({ page, context }) => {
		const url = 'https://example.com/plain';
		await seed(page, [
			note('p', { type: 'plain', content: `see ${url} now` }),
			note('r', {
				order: 2,
				editedAt: T - 2000,
				content: doc(
					para(
						text('go '),
						text('there', [{ type: 'link', attrs: { href: 'https://example.com/rich' } }])
					)
				)
			})
		]);
		await stubOpen(page);
		let popups = 0;
		context.on('page', () => popups++);
		await row(page, 'p').click();
		const at = await urlPoint(page, url);
		await plain(page).click({ position: at });
		expect(await opened(page)).toEqual([]);
		await plain(page).click({ position: at, modifiers: ['Control'] });
		expect(await opened(page)).toEqual([url]);

		await row(page, 'r').click();
		const link = rich(page).locator('a');
		await link.click();
		expect(await opened(page)).toEqual([url]);
		await link.click({ modifiers: ['Control'] });
		await expect.poll(() => opened(page)).toEqual([url, 'https://example.com/rich']);
		await page.waitForTimeout(300);
		expect(await opened(page)).toEqual([url, 'https://example.com/rich']);
		expect(popups).toBe(0);
	});
});

test.describe('phone links', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone'));

	test('phone link chip', async ({ page }) => {
		await seed(page, [
			note('r', {
				content: doc(
					para(
						text('go '),
						text('there', [{ type: 'link', attrs: { href: 'https://example.com/rich' } }])
					)
				)
			})
		]);
		await stubOpen(page);
		await row(page, 'r').tap();
		const link = rich(page).locator('a');
		await link.tap();
		expect(await opened(page)).toEqual([]);
		await button(page, 'Open').tap();
		await expect.poll(() => opened(page)).toEqual(['https://example.com/rich']);
		await expect(button(page, 'Open')).toHaveCount(0);
	});
});
