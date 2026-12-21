import { expect, test, type Page } from '@playwright/test';

const DAY = 86_400_000;
const T = Date.now();

type Seed = Record<string, unknown>;

const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const doc = (...content: unknown[]) => JSON.stringify({ type: 'doc', content });

const note = (id: string, over: Seed = {}): Seed => ({
	id,
	type: 'rich',
	content: doc(para('short')),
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

/** Opens a rich note `short`, image, `end` with a real (stored) image. */
async function open(page: Page) {
	await page.goto('/');
	await page.locator('[data-rail]').waitFor();
	await page.waitForFunction(() => '__seed' in window);
	const id = await page.evaluate(async () => {
		const c = document.createElement('canvas');
		c.width = 240;
		c.height = 160;
		c.getContext('2d')!.fillRect(0, 0, 240, 160);
		const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));
		const store = await import(/* @vite-ignore */ '/src/lib/images/store.ts');
		return (await store.storeImages([blob])).ids[0];
	});
	const content = doc(para('short'), { type: 'image', attrs: { src: `img:${id}` } }, para('end'));
	await page.evaluate((n) => (window as any).__seed(n, []), [note('n', { content })]);
	await page.locator('[data-rail] [data-id="n"]').click();
	await expect(rich(page).locator('img')).toHaveCount(1);
	await expect
		.poll(() =>
			rich(page)
				.locator('img')
				.evaluate((i: any) => i.complete && i.naturalWidth)
		)
		.toBeGreaterThan(0);
	return id;
}

const rich = (page: Page) => page.locator('[data-editor][contenteditable="true"]');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const toast = (page: Page) => page.getByRole('status');

/** Mouse-drags the image to (x, y). */
async function dragImage(page: Page, x: number, y: number) {
	const box = (await rich(page).locator('img').boundingBox())!;
	// the Text button sits in a corner: grab the image off to the side of it
	const gx = box.x + box.width * 0.25;
	const gy = box.y + box.height * 0.6;
	await page.mouse.move(gx, gy);
	await page.mouse.down();
	await page.mouse.move(gx + 10, gy - 10, { steps: 4 });
	await page.mouse.move(x, y, { steps: 10 });
	await page.mouse.up();
}

/** The right edge of `short`'s last character and its vertical middle. */
const shortEnd = (page: Page) =>
	rich(page)
		.locator('p', { hasText: 'short' })
		.evaluate((p) => {
			const r = document.createRange();
			r.selectNodeContents(p);
			const b = r.getBoundingClientRect();
			return { right: b.right, y: b.top + b.height / 2 };
		});

test.describe('promote to a board', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('dragging an image beside a paragraph makes a board', async ({ page }) => {
		await open(page);
		const at = await shortEnd(page);
		await dragImage(page, at.right + 200, at.y);
		await expect(button(page, 'Board')).toHaveAttribute('aria-pressed', 'true');
		await expect(toast(page)).toContainText('Converted');
		await expect(page.locator('[data-board] .tl-container')).toBeVisible({ timeout: 15_000 });
		await expect
			.poll(() =>
				page.evaluate(() => {
					const s = (window as any).__board?.getCurrentPageShapes() ?? [];
					const text = s
						.filter((x: any) => x.type === 'text')
						.map((x: any) => JSON.stringify(x.props.richText))
						.join();
					return [
						text.includes('short'),
						text.includes('end'),
						s.filter((x: any) => x.type === 'image').length
					];
				})
			)
			.toEqual([true, true, 1]);
	});

	test('dragging an image between paragraphs only moves it', async ({ page }) => {
		await open(page);
		const end = await rich(page).locator('p', { hasText: 'end' }).boundingBox();
		await dragImage(page, end!.x + 20, end!.y + end!.height - 2);
		await expect(rich(page).locator('p').first()).toHaveText('short');
		await expect(button(page, 'Rich text')).toHaveAttribute('aria-pressed', 'true');
		await expect(toast(page)).toHaveCount(0);
		const kinds = await rich(page).evaluate((el) =>
			[...el.children].map((c) => (c.hasAttribute('data-image') ? 'I' : 'P')).join('')
		);
		expect(kinds).toMatch(/^PPI/);
	});

	test('ctrl+z brings the rich note back', async ({ page }) => {
		await open(page);
		const at = await shortEnd(page);
		await dragImage(page, at.right + 200, at.y);
		await expect(page.locator('[data-board] .tl-container')).toBeVisible({ timeout: 15_000 });
		await expect
			.poll(() => page.evaluate(() => (window as any).__board?.getCurrentPageShapes().length))
			.toBe(2);
		await page.keyboard.press('Control+z');
		await expect(rich(page).locator('p')).toHaveText(['short', 'end']);
		await expect(button(page, 'Rich text')).toHaveAttribute('aria-pressed', 'true');
		const kinds = await rich(page).evaluate((el) =>
			[...el.children].map((c) => (c.hasAttribute('data-image') ? 'I' : 'P')).join('')
		);
		expect(kinds).toMatch(/^PIP/);
	});
});
