import { expect, test, type Locator, type Page } from '@playwright/test';

const DAY = 86_400_000;
const T = Date.now();

type Seed = Record<string, unknown>;
type Node = { type: string; attrs?: Record<string, unknown>; content?: Node[] };

const doc = (...content: unknown[]) => JSON.stringify({ type: 'doc', content });
const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

const note = (id: string, over: Seed = {}): Seed => ({
	id,
	type: 'rich',
	content: doc(para('start')),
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

const row = (page: Page, id: string) => page.locator(`[data-rail] [data-id="${id}"]`);
const plain = (page: Page) => page.locator('textarea[data-editor]');
const rich = (page: Page) => page.locator('[data-editor][contenteditable="true"]');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** The stored doc of note `id`, top-level node types. */
const storedTypes = (page: Page, id: string) =>
	page.evaluate(
		(id) =>
			new Promise<string[]>((resolve) => {
				const open = indexedDB.open('notes');
				open.onsuccess = () => {
					const get = open.result.transaction('notes').objectStore('notes').get(id);
					get.onsuccess = () => {
						const n = get.result as { type: string; content: string } | undefined;
						if (n?.type !== 'rich') return resolve([]);
						const d = JSON.parse(n.content) as Node;
						resolve((d.content ?? []).map((c) => c.type));
					};
				};
			}),
		id
	);

/** Pastes a small PNG into `el`, as the clipboard would. */
const pastePng = (el: Locator) =>
	el.evaluate(async (target) => {
		const c = document.createElement('canvas');
		c.width = 4;
		c.height = 3;
		c.getContext('2d')!.fillRect(0, 0, 4, 3);
		const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));
		const dt = new DataTransfer();
		dt.items.add(new File([blob], 'a.png', { type: 'image/png' }));
		target.dispatchEvent(
			new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
		);
	});

// a 1×1 PNG
const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
	'base64'
);

/** An image that has loaded. */
const shown = (img: Locator) => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth);

test.describe('images', () => {
	test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop'));

	test('paste image into rich note', async ({ page }) => {
		await seed(page, [note('r')]);
		await row(page, 'r').click();
		await rich(page).click();
		await pastePng(rich(page));
		const img = rich(page).locator('img');
		await expect(img).toHaveCount(1);
		await expect.poll(() => storedTypes(page, 'r')).toContain('image');
		await page.reload();
		await row(page, 'r').click();
		await expect(img).toHaveCount(1);
		await expect.poll(() => shown(img)).toBe(4);
	});

	test('paste image into plain note promotes', async ({ page }) => {
		await seed(page, [note('p', { type: 'plain', content: 'a\nb' })]);
		await row(page, 'p').click();
		await plain(page).click();
		await plain(page).evaluate((t: HTMLTextAreaElement) => t.setSelectionRange(1, 1));
		await pastePng(plain(page));
		await expect(rich(page).locator('img')).toHaveCount(1);
		await expect(button(page, 'Rich text')).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(() => storedTypes(page, 'p')).toEqual(['paragraph', 'image', 'paragraph']);
		await expect(rich(page).locator('p')).toHaveText(['a', 'b']);
		// one conversion: one Undo puts the plain note back
		await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
		await expect(plain(page)).toHaveValue('a\nb');
	});

	test('toolbar image button inserts', async ({ page }) => {
		await seed(page, [note('r')]);
		await row(page, 'r').click();
		await rich(page).click();
		await expect(button(page, 'Image')).toBeVisible();
		await page
			.locator('input[type="file"]')
			.setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG });
		const img = rich(page).locator('img');
		await expect(img).toHaveCount(1);
		await expect.poll(() => shown(img)).toBe(1);
		await expect.poll(() => storedTypes(page, 'r')).toContain('image');
	});

	test('missing image shows a placeholder', async ({ page }) => {
		const image = { type: 'image', attrs: { src: 'img:00000000-0000-4000-8000-000000000000' } };
		await seed(page, [note('r', { content: doc(para('x'), image, para('y')) })]);
		await row(page, 'r').click();
		const missing = rich(page).locator('[data-image-missing]');
		await expect(missing).toHaveCount(1);
		await expect(missing).toHaveText('');
		await expect(missing).toBeVisible();
		await expect(rich(page).locator('img')).toHaveCount(0);
	});
});
