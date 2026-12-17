import { expect, test, type Locator, type Page } from '@playwright/test';

const DAY = 86_400_000;
const T = Date.now();

type Seed = Record<string, unknown>;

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

const rich = (page: Page) => page.locator('[data-editor][contenteditable="true"]');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const status = (page: Page) => page.getByRole('status');
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

/** Opens note `id`: its row on desktop, its row then the note screen on the phone. */
async function open(page: Page, id: string) {
	await page.locator(`[data-id="${id}"]`).first().click();
	await expect(rich(page)).toBeVisible();
}

/** Pastes a PNG `w` wide at the note's end, as the clipboard would, and waits for it to show. */
async function pastePng(page: Page, w: number) {
	const before = await rich(page).locator('img').count();
	await page.keyboard.press('Control+End');
	await rich(page).evaluate(async (target, w) => {
		const c = document.createElement('canvas');
		c.width = w;
		c.height = 80;
		c.getContext('2d')!.fillRect(0, 0, w, 80);
		const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));
		const dt = new DataTransfer();
		dt.items.add(new File([blob], 'a.png', { type: 'image/png' }));
		target.dispatchEvent(
			new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
		);
	}, w);
	await expect(rich(page).locator('img')).toHaveCount(before + 1);
}

/** Every OCR answers with the next of `texts`; a null answer is a failure. */
const stubOcr = (page: Page, texts: (string | null)[]) =>
	page.evaluate((texts) => {
		let i = 0;
		(window as any).__ocrStub = async () => {
			const t = texts[i++ % texts.length];
			if (t === null) throw new Error('no');
			return t;
		};
	}, texts);

/** The Text action of image `img`: hovered on desktop, tapped on the phone. */
async function textAction(page: Page, img: Locator, phone: boolean) {
	if (phone) await img.tap();
	else await img.hover();
	await img.locator('xpath=..').getByRole('button', { name: 'Text from image' }).click();
}

test.describe('ocr', () => {
	test.beforeEach(async ({ context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	});

	test('Text action copies the text and inserts it below', async ({ page }, info) => {
		const phone = info.project.name === 'phone';
		await seed(page, [note('r')]);
		await open(page, 'r');
		await rich(page).click();
		await pastePng(page, 200);
		await stubOcr(page, ['  line one\nline two  ']);
		const img = rich(page).locator('img');

		await textAction(page, img, phone);
		await button(page, 'Copy text').click();
		await expect(status(page)).toHaveText('Copied');
		expect(await clipboard(page)).toBe('line one\nline two');
		// the image is still there: the tap did nothing else
		await expect(img).toHaveCount(1);

		await textAction(page, img, phone);
		await button(page, 'Insert below').click();
		const after = rich(page).locator('[data-image] ~ p');
		await expect(after.nth(0)).toHaveText('line one');
		await expect(after.nth(1)).toHaveText('line two');
		await expect(img).toHaveCount(1);
	});

	test('Insert below after leaving the note copies the text instead', async ({ page }, info) => {
		test.skip(info.project.name !== 'desktop');
		await seed(page, [note('r'), note('o', { order: 2, content: doc(para('other')) })]);
		await open(page, 'r');
		await rich(page).click();
		await pastePng(page, 200);
		await page.evaluate(() => {
			(window as any).__ocrStub = () =>
				new Promise<string>((r) => ((window as any).__ocrDone = () => r('late text')));
		});
		await textAction(page, rich(page).locator('img'), false);
		await button(page, 'Insert below').click();
		await expect(status(page)).toHaveText('Reading…');
		await page.waitForFunction(() => '__ocrDone' in window);
		await page.locator('[data-rail] [data-id="o"]').click();
		await expect(rich(page)).toContainText('other');
		await page.evaluate(() => (window as any).__ocrDone());
		await expect(status(page)).toHaveText('Copied');
		expect(await clipboard(page)).toBe('late text');
	});

	test('⋯ copies the text of every image', async ({ page }, info) => {
		test.skip(info.project.name !== 'desktop');
		await seed(page, [note('r')]);
		await open(page, 'r');
		await rich(page).click();
		await pastePng(page, 200);
		await pastePng(page, 240);
		await stubOcr(page, ['first', 'second']);
		await page.getByRole('button', { name: 'Note menu', exact: true }).click();
		await page.getByRole('menuitem', { name: 'Copy text from images' }).click();
		await expect(status(page)).toHaveText('Copied');
		expect(await clipboard(page)).toBe('first\n\nsecond');
	});

	test('⋯ offers it only when the note has images', async ({ page }, info) => {
		test.skip(info.project.name !== 'desktop');
		await seed(page, [note('r')]);
		await open(page, 'r');
		await page.getByRole('button', { name: 'Note menu', exact: true }).click();
		await expect(page.getByRole('menuitem', { name: 'Copy all' })).toBeVisible();
		await expect(page.getByRole('menuitem', { name: 'Copy text from images' })).toHaveCount(0);
	});

	test('no text found', async ({ page }, info) => {
		test.skip(info.project.name !== 'desktop');
		await seed(page, [note('r')]);
		await open(page, 'r');
		await rich(page).click();
		await pastePng(page, 200);
		await stubOcr(page, ['  \n ']);
		await textAction(page, rich(page).locator('img'), false);
		await button(page, 'Copy text').click();
		await expect(status(page)).toHaveText('No text found');
	});

	test('could not read', async ({ page }, info) => {
		test.skip(info.project.name !== 'desktop');
		await seed(page, [note('r')]);
		await open(page, 'r');
		await rich(page).click();
		await pastePng(page, 200);
		await stubOcr(page, [null]);
		const paragraphs = await rich(page).locator('p').allTextContents();
		await textAction(page, rich(page).locator('img'), false);
		await button(page, 'Insert below').click();
		await expect(status(page)).toHaveText('Could not read');
		expect(await rich(page).locator('p').allTextContents()).toEqual(paragraphs);
	});
});
