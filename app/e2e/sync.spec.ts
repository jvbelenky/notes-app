import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

// Runs only under `npm run test:sync`: a real local worker and two browser contexts as devices.

const APP = process.env.SYNC_E2E_APP ?? 'http://localhost:4175';
const PASS = 'correct horse battery staple';
const DESKTOP = { width: 1280, height: 800 };

interface Device {
	context: BrowserContext;
	page: Page;
}

const rows = (page: Page) => page.locator('[data-rail] [data-id]');
const editor = (page: Page) => page.getByRole('textbox', { name: 'Note', exact: true });
const dot = (page: Page, name: string) => page.getByRole('img', { name, exact: true });
const anyDot = (page: Page) => page.locator('[data-sync-dot]');
const uid = () => Math.random().toString(36).slice(2, 8);

async function open(page: Page) {
	await page.goto(APP);
	await page.locator('[data-main]').waitFor({ state: 'attached' });
	await page.waitForFunction(() => '__syncNow' in window);
}

async function device(browser: Browser, viewport = DESKTOP): Promise<Device> {
	const context = await browser.newContext({ viewport });
	// the app captures Date.now when it starts, so the hook goes in before it loads (see ticker)
	await context.addInitScript(() => {
		const real = Date.now.bind(Date);
		Date.now = () => {
			const w = window as unknown as { __now?: number; __skew?: number };
			return w.__now ?? real() + (w.__skew ?? 0);
		};
	});
	const page = await context.newPage();
	await open(page);
	return { context, page };
}

async function settings(page: Page) {
	const pop = page.getByRole('dialog', { name: 'Settings' });
	if (!(await pop.isVisible())) await page.locator('[data-settings-btn]:visible').click();
	return pop;
}

async function connect(page: Page, passphrase = PASS) {
	const pop = await settings(page);
	await pop.getByLabel('Passphrase').fill(passphrase);
	await pop.getByRole('button', { name: 'Connect' }).click();
	return pop;
}

/** Saves pending typing and runs sync now, as focus would. */
const syncNow = (page: Page) => page.evaluate(() => (window as any).__syncNow());

/**
 * Newer stamps win a merge, but the host clock can step back (WSL2 does, by about a second),
 * which flips who wins. A test that depends on the order of edits on two devices sets the
 * clock itself (devices from `device()` can): each call moves both pages to a later time.
 * Never on a page showing a board: the frozen clock stalls tldraw's frame throttle (use `skewer`).
 */
function ticker(...pages: Page[]) {
	let t = Date.now();
	return async () => {
		t += 10_000;
		await Promise.all(pages.map((p) => p.evaluate((now) => ((window as any).__now = now), t)));
	};
}

/**
 * Like `ticker`, but the clock keeps running: each call moves both pages 10 s on. A board needs
 * that: tldraw's frame throttle reads Date.now, and a frozen clock stops it telling the app of edits.
 */
function skewer(...pages: Page[]) {
	let skew = 0;
	return async () => {
		skew += 10_000;
		await Promise.all(pages.map((p) => p.evaluate((s) => ((window as any).__skew = s), skew)));
	};
}

async function write(page: Page, text: string) {
	await page.keyboard.press('Control+n');
	await editor(page).fill(text);
}

test('connect, type, appears on the other device', async ({ browser }) => {
	const a = await device(browser);
	await expect(anyDot(a.page)).toHaveCount(0);
	const pop = await connect(a.page);
	await expect(
		pop.getByRole('group', { name: 'Sync' }).getByRole('button', { name: 'Disconnect' })
	).toBeVisible();
	await expect(dot(a.page, 'In sync')).toBeVisible();
	await a.page.keyboard.press('Escape');
	const text = `typed on A ${uid()}`;
	await write(a.page, text);
	await syncNow(a.page);

	const b = await device(browser);
	await connect(b.page);
	await expect(rows(b.page).filter({ hasText: text })).toHaveCount(1);
	await expect(dot(b.page, 'In sync')).toBeVisible();
	await a.context.close();
	await b.context.close();
});

test('two devices offline then online', async ({ browser }) => {
	const a = await device(browser);
	const b = await device(browser);
	await connect(a.page);
	await connect(b.page);
	await expect(dot(a.page, 'In sync')).toBeVisible();
	await expect(dot(b.page, 'In sync')).toBeVisible();
	for (const p of [a.page, b.page]) await p.keyboard.press('Escape');

	const base = `shared ${uid()}`;
	await write(a.page, base);
	await syncNow(a.page);
	await syncNow(b.page);
	const onB = rows(b.page).filter({ hasText: base });
	await expect(onB).toHaveCount(1);
	await onB.click();
	await expect(editor(b.page)).toHaveValue(base);

	await a.context.setOffline(true);
	await b.context.setOffline(true);
	await editor(a.page).fill(`${base} edited on A`);
	const tag = `away${uid()}`;
	await b.page.getByRole('button', { name: 'Note tags' }).click();
	await b.page
		.getByRole('menu', { name: 'Tags' })
		.getByRole('textbox', { name: 'New tag' })
		.fill(tag);
	await b.page.keyboard.press('Enter');
	await b.page.keyboard.press('Escape');
	await syncNow(a.page);
	await syncNow(b.page);
	await expect(dot(a.page, 'Offline')).toBeVisible();
	await expect(dot(b.page, 'Offline')).toBeVisible();

	await a.context.setOffline(false);
	await b.context.setOffline(false);
	await syncNow(a.page);
	await syncNow(b.page);
	await syncNow(a.page);

	for (const p of [a.page, b.page]) {
		await expect(dot(p, 'In sync')).toBeVisible();
		const row = rows(p).filter({ hasText: `${base} edited on A` });
		await expect(row).toHaveCount(1);
		await row.click();
		await expect(editor(p)).toHaveValue(`${base} edited on A`);
		await p.getByRole('button', { name: 'Note tags' }).click();
		await expect(
			p.getByRole('menu', { name: 'Tags' }).getByRole('menuitemcheckbox', { name: tag })
		).toHaveAttribute('aria-checked', 'true');
		await p.keyboard.press('Escape');
		await expect(p.getByText('Edited on two devices')).toHaveCount(0);
	}
	await a.context.close();
	await b.context.close();
});

test('a pin made on one device shows on the other, and an unpin comes back', async ({
	browser
}) => {
	const a = await device(browser);
	const b = await device(browser);
	await connect(a.page);
	await connect(b.page);
	await expect(dot(a.page, 'In sync')).toBeVisible();
	await expect(dot(b.page, 'In sync')).toBeVisible();
	for (const p of [a.page, b.page]) await p.keyboard.press('Escape');

	const older = `older ${uid()}`;
	const newer = `newer ${uid()}`;
	await write(a.page, older);
	await a.page.waitForTimeout(20);
	await write(a.page, newer);
	await rows(a.page).filter({ hasText: older }).click();
	await a.page
		.locator('[data-main] .bar')
		.getByRole('button', { name: 'Pin', exact: true })
		.click();
	await syncNow(a.page);
	await syncNow(b.page);
	const mine = (p: Page) => rows(p).filter({ hasText: /\b(older|newer) [a-z0-9]+/ });
	await expect(mine(b.page).first()).toContainText(older);
	await expect(rows(b.page).filter({ hasText: older })).toHaveClass(/pinned/);

	await rows(b.page).filter({ hasText: older }).click();
	await b.page
		.locator('[data-main] .bar')
		.getByRole('button', { name: 'Unpin', exact: true })
		.click();
	await syncNow(b.page);
	await syncNow(a.page);
	await expect(rows(a.page).filter({ hasText: older })).not.toHaveClass(/pinned/);
	await expect(mine(a.page).first()).toContainText(newer);
	await a.context.close();
	await b.context.close();
});

test('wrong passphrase', async ({ browser }) => {
	const a = await device(browser);
	await connect(a.page);
	await expect(dot(a.page, 'In sync')).toBeVisible();

	const b = await device(browser);
	const mine = `mine ${uid()}`;
	await write(b.page, mine);
	const pop = await connect(b.page, 'not the passphrase');
	await expect(pop.getByText('Wrong passphrase')).toBeVisible();
	await expect(pop.getByLabel('Passphrase')).toBeVisible();
	await expect(
		pop.getByRole('group', { name: 'Sync' }).getByRole('button', { name: 'Disconnect' })
	).toHaveCount(0);
	await expect(pop.getByRole('group', { name: 'Claude' })).toHaveCount(0);
	await expect(dot(b.page, 'Wrong passphrase')).toBeVisible();
	await expect(rows(b.page).filter({ hasText: mine })).toHaveCount(1);
	await b.page.reload();
	await expect(rows(b.page).filter({ hasText: mine })).toHaveCount(1);
	await a.context.close();
	await b.context.close();
});

test('refused while in use: Disconnect is offered', async ({ browser }) => {
	const a = await device(browser);
	await connect(a.page);
	await expect(dot(a.page, 'In sync')).toBeVisible();
	await a.page.keyboard.press('Escape');
	// the server stops taking this passphrase (reset, or claimed again elsewhere)
	await a.page.route('**/v1/**', (r) =>
		r.fulfill({
			status: r.request().method() === 'OPTIONS' ? 204 : 401,
			headers: {
				'Access-Control-Allow-Origin': '*',
				'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
				'Access-Control-Allow-Headers': 'Authorization, Content-Type'
			}
		})
	);
	await syncNow(a.page);
	await expect(dot(a.page, 'Wrong passphrase')).toBeVisible();
	const pop = await settings(a.page);
	await expect(pop.getByText('Wrong passphrase')).toBeVisible();
	await expect(pop.getByLabel('Passphrase')).toBeVisible();
	await pop
		.getByRole('group', { name: 'Sync' })
		.getByRole('button', { name: 'Disconnect' })
		.click();
	await expect(anyDot(a.page)).toHaveCount(0);
	await expect(
		pop.getByRole('group', { name: 'Sync' }).getByRole('button', { name: 'Disconnect' })
	).toHaveCount(0);
	await expect(pop.getByRole('group', { name: 'Claude' })).toHaveCount(0);
	await a.page.reload();
	await expect(anyDot(a.page)).toHaveCount(0);
	await a.context.close();
});

test('dot', async ({ browser }) => {
	const a = await device(browser);
	await expect(anyDot(a.page)).toHaveCount(0);
	await connect(a.page);
	await expect(dot(a.page, 'In sync')).toBeVisible();
	await a.page.keyboard.press('Escape');
	await a.context.setOffline(true);
	await syncNow(a.page);
	await expect(dot(a.page, 'Offline')).toBeVisible();
	await a.context.setOffline(false);
	await syncNow(a.page);
	await expect(dot(a.page, 'In sync')).toBeVisible();
	await a.page.reload();
	await expect(dot(a.page, 'In sync')).toBeVisible();
	await a.context.close();

	// the phone's gear has it too
	const phone = await device(browser, { width: 390, height: 844 });
	await expect(anyDot(phone.page)).toHaveCount(0);
	await connect(phone.page);
	await expect(dot(phone.page, 'In sync')).toBeVisible();
	await phone.context.close();
});

test('connect while the server is unreachable', async ({ browser }) => {
	const a = await device(browser);
	await a.context.setOffline(true);
	const pop = await connect(a.page);
	await expect(pop.getByText('Offline')).toBeVisible();
	await expect(pop.getByLabel('Passphrase')).toBeVisible();
	await expect(anyDot(a.page)).toHaveCount(0);
	await a.context.setOffline(false);
	await a.page.reload();
	await expect(anyDot(a.page)).toHaveCount(0);
	await a.context.close();
});

test('disconnect keeps notes', async ({ browser }) => {
	const a = await device(browser);
	await connect(a.page);
	await expect(dot(a.page, 'In sync')).toBeVisible();
	await a.page.keyboard.press('Escape');
	const kept = `kept ${uid()}`;
	await write(a.page, kept);
	await syncNow(a.page);
	const pop = await settings(a.page);
	await pop
		.getByRole('group', { name: 'Sync' })
		.getByRole('button', { name: 'Disconnect' })
		.click();
	await expect(pop.getByLabel('Passphrase')).toBeVisible();
	await expect(anyDot(a.page)).toHaveCount(0);
	await expect(rows(a.page).filter({ hasText: kept })).toHaveCount(1);
	await a.page.reload();
	await expect(rows(a.page).filter({ hasText: kept })).toHaveCount(1);
	await expect(anyDot(a.page)).toHaveCount(0);
	await expect((await settings(a.page)).getByLabel('Passphrase')).toBeVisible();
	await a.context.close();
});

test('two tabs: one syncs, both show the dot', async ({ browser }) => {
	const context = await browser.newContext({ viewport: DESKTOP });
	const leader = await context.newPage();
	await open(leader);
	const follower = await context.newPage();
	await open(follower);
	// connecting in the tab without the lock starts the one with it
	await connect(follower);
	await expect(dot(follower, 'In sync')).toBeVisible();
	await expect(dot(leader, 'In sync')).toBeVisible();
	await follower.keyboard.press('Escape');
	const text = `from the follower ${uid()}`;
	await write(follower, text);

	const other = await device(browser);
	await connect(other.page);
	await syncNow(follower);
	await syncNow(other.page);
	await expect(rows(other.page).filter({ hasText: text })).toHaveCount(1);

	const pop = await settings(follower);
	await pop
		.getByRole('group', { name: 'Sync' })
		.getByRole('button', { name: 'Disconnect' })
		.click();
	await expect(anyDot(leader)).toHaveCount(0);
	await expect(anyDot(follower)).toHaveCount(0);
	await context.close();
	await other.context.close();
});

test('a tab that holds sync but never answers does not hold it up', async ({ browser }) => {
	const context = await browser.newContext({ viewport: DESKTOP });
	// what a tab Android has put to sleep looks like: it has the lock and runs nothing
	const asleep = await context.newPage();
	await asleep.goto(`${APP}/icon-192.png`);
	await asleep.evaluate(() => {
		void navigator.locks.request('notes-sync', () => new Promise(() => {}));
	});
	const awake = await context.newPage();
	await open(awake);
	await connect(awake);
	await expect(dot(awake, 'In sync')).toBeVisible();
	await awake.keyboard.press('Escape');
	const text = `while the other tab sleeps ${uid()}`;
	await write(awake, text);
	await syncNow(awake);

	const other = await device(browser);
	await connect(other.page);
	await syncNow(other.page);
	await expect(rows(other.page).filter({ hasText: text })).toHaveCount(1);
	await context.close();
	await other.context.close();
});

test('concurrent edits show the banner on both devices', async ({ browser }) => {
	const a = await device(browser);
	const b = await device(browser);
	await connect(a.page);
	await connect(b.page);
	await expect(dot(a.page, 'In sync')).toBeVisible();
	await expect(dot(b.page, 'In sync')).toBeVisible();
	for (const p of [a.page, b.page]) await p.keyboard.press('Escape');

	const tick = ticker(a.page, b.page);
	const base = `both ${uid()}`;
	await tick();
	await write(a.page, base);
	await syncNow(a.page);
	await syncNow(b.page);
	const onB = rows(b.page).filter({ hasText: base });
	await expect(onB).toHaveCount(1);
	await onB.click();
	await expect(editor(b.page)).toHaveValue(base);

	// both edit before either hears of the other; B's is the later one
	await tick();
	await editor(a.page).fill(`${base} from A`);
	await syncNow(a.page);
	await tick();
	await editor(b.page).fill(`${base} from B`);
	await tick();
	await syncNow(b.page);
	await tick();
	await syncNow(a.page);

	for (const p of [a.page, b.page]) {
		await expect(editor(p)).toHaveValue(`${base} from B`);
		const banner = p.locator('[data-conflict]');
		await expect(banner).toContainText('Edited on two devices');
		// A never held the other side: it comes from the server
		await banner.getByRole('button', { name: 'Compare' }).click();
		const panel = p.getByRole('complementary', { name: 'History' });
		await expect(panel.locator('[data-preview]')).toHaveText(`${base} from A`);
		await panel.getByRole('button', { name: 'Close' }).click();
	}

	await tick();
	await a.page.locator('[data-conflict]').getByRole('button', { name: 'Dismiss' }).click();
	await expect(a.page.locator('[data-conflict]')).toHaveCount(0);
	await syncNow(a.page);
	await syncNow(b.page);
	await expect(b.page.locator('[data-conflict]')).toHaveCount(0);
	await a.context.close();
	await b.context.close();
});

// ---- boards ----

const canvas = (page: Page) => page.locator('[data-board] .tl-container');
/** The stored note whose content has `text` and (when given) `marker`; all tests share one server, so notes of other tests are around. */
const storedNote = (page: Page, text: string, marker = '') =>
	page.evaluate(
		([text, marker]) =>
			new Promise<{ id: string; content: string; editedAt: number } | null>((resolve) => {
				const open = indexedDB.open('notes');
				open.onsuccess = () => {
					const all = open.result.transaction('notes').objectStore('notes').getAll();
					all.onsuccess = () =>
						resolve(
							(all.result as { id: string; content: string; editedAt: number }[]).find(
								(n) => n.content.includes(text) && n.content.includes(marker)
							) ?? null
						);
				};
			}),
		[text, marker] as const
	);

/** A text shape on the open board; its text is how the tests recognise the board's content. */
const addText = async (page: Page, text: string, y = 200) => {
	await page.bringToFront();
	return page.evaluate(
		([text, y]) => {
			(window as any).__board.createShape({
				type: 'text',
				x: 0,
				y,
				props: {
					richText: {
						type: 'doc',
						content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
					}
				}
			});
		},
		[text, y] as const
	);
};

const shapeTypes = (page: Page) =>
	page.evaluate(() =>
		((window as any).__board?.getCurrentPageShapes() ?? []).map((s: { type: string }) => s.type)
	);

/** Makes a board on `page`: a new note, switched to Board, with a rectangle. Waits for it to be saved. */
async function makeBoard(page: Page, text: string) {
	// tldraw tells the app of changes on animation frames, which a page behind another doesn't get
	await page.bringToFront();
	await write(page, text);
	await page.getByRole('button', { name: 'Board', exact: true }).click();
	await expect(canvas(page)).toBeVisible({ timeout: 15_000 });
	await expect.poll(() => shapeTypes(page)).toContain('text');
	await page.evaluate(() =>
		(window as any).__board.createShape({ type: 'geo', x: 0, y: 300, props: { geo: 'rectangle' } })
	);
	await expect.poll(() => shapeTypes(page)).toContain('geo');
	await expect
		.poll(async () => (await storedNote(page, text, '"geo"'))?.content ?? '')
		.toContain('"geo"');
}

test('a board reaches the other device', async ({ browser }) => {
	const a = await device(browser);
	const b = await device(browser);
	await connect(a.page);
	await connect(b.page);
	await expect(dot(a.page, 'In sync')).toBeVisible();
	await expect(dot(b.page, 'In sync')).toBeVisible();
	for (const p of [a.page, b.page]) await p.keyboard.press('Escape');

	const text = `board ${uid()}`;
	await makeBoard(a.page, text);
	await syncNow(a.page);
	await syncNow(b.page);
	const onB = rows(b.page).filter({ hasText: text });
	await expect(onB).toHaveCount(1);
	await onB.click();
	await expect(canvas(b.page)).toBeVisible({ timeout: 15_000 });
	await expect.poll(() => shapeTypes(b.page)).toEqual(expect.arrayContaining(['text', 'geo']));
	await expect(canvas(b.page)).toContainText(text);
	await a.context.close();
	await b.context.close();
});

test('concurrent board edits leave a conflict copy', async ({ browser }) => {
	const a = await device(browser);
	const b = await device(browser);
	await connect(a.page);
	await connect(b.page);
	await expect(dot(a.page, 'In sync')).toBeVisible();
	await expect(dot(b.page, 'In sync')).toBeVisible();
	for (const p of [a.page, b.page]) await p.keyboard.press('Escape');

	const tick = skewer(a.page, b.page);
	const base = `bboth ${uid()}`;
	await makeBoard(a.page, base);
	await tick();
	await syncNow(a.page);
	await syncNow(b.page);
	const onB = rows(b.page).filter({ hasText: base });
	await expect(onB).toHaveCount(1);
	await onB.click();
	await expect(canvas(b.page)).toBeVisible({ timeout: 15_000 });
	await expect.poll(() => shapeTypes(b.page)).toContain('geo');

	// both edit before either hears of the other; B's is the later one
	await tick();
	await addText(a.page, 'from A');
	await expect
		.poll(async () => (await storedNote(a.page, base, 'from A'))?.content ?? '')
		.toContain('from A');
	await syncNow(a.page);
	await tick();
	await addText(b.page, 'from B');
	await expect
		.poll(async () => (await storedNote(b.page, base, 'from B'))?.content ?? '')
		.toContain('from B');
	await tick();
	await syncNow(b.page);
	await tick();
	await syncNow(a.page);

	for (const p of [a.page, b.page]) {
		await expect(canvas(p)).toContainText('from B');
		await expect(canvas(p)).not.toContainText('from A');
		const banner = p.locator('[data-conflict]');
		await expect(banner).toContainText('Edited on two devices');
		await banner.getByRole('button', { name: 'Compare' }).click();
		const panel = p.getByRole('complementary', { name: 'History' });
		const preview = panel.locator('[data-preview]');
		await expect(preview.locator('svg')).toBeVisible();
		await expect(preview).toContainText('from A');
		await expect(preview).not.toContainText('from B');
		await panel.getByRole('button', { name: 'Close' }).click();
	}
	await a.context.close();
	await b.context.close();
});

test('an image on a board reaches the other device', async ({ browser }) => {
	const a = await device(browser);
	const b = await device(browser);
	await connect(a.page);
	await connect(b.page);
	await expect(dot(a.page, 'In sync')).toBeVisible();
	await expect(dot(b.page, 'In sync')).toBeVisible();
	for (const p of [a.page, b.page]) await p.keyboard.press('Escape');

	const text = `bimg ${uid()}`;
	await makeBoard(a.page, text);
	await a.page.evaluate(async () => {
		const c = document.createElement('canvas');
		c.width = 8;
		c.height = 6;
		c.getContext('2d')!.fillRect(0, 0, 8, 6);
		const blob = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), 'image/png'));
		await (window as any).__board.putExternalContent({
			type: 'files',
			files: [new File([blob], 'dot.png', { type: 'image/png' })],
			point: { x: 400, y: 0 }
		});
	});
	await expect.poll(() => shapeTypes(a.page)).toContain('image');
	await expect
		.poll(async () => (await storedNote(a.page, text, 'asset:img:'))?.content ?? '')
		.toMatch(/asset:img:[0-9a-f-]{36}/);
	expect((await storedNote(a.page, text, 'asset:img:'))!.content).not.toContain('data:');
	// the upload goes with the sync
	await syncNow(a.page);
	await syncNow(b.page);
	const onB = rows(b.page).filter({ hasText: text });
	await expect(onB).toHaveCount(1);
	await onB.click();
	await expect(canvas(b.page)).toBeVisible({ timeout: 15_000 });
	await expect.poll(() => shapeTypes(b.page)).toContain('image');
	const shown = canvas(b.page).locator('img');
	await expect(shown).toHaveCount(1, { timeout: 15_000 });
	await expect
		.poll(() => shown.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth), {
			timeout: 15_000
		})
		.toBe(8);
	await a.context.close();
	await b.context.close();
});

test('opening a synced board sends nothing back', async ({ browser }) => {
	const a = await device(browser);
	const b = await device(browser);
	await connect(a.page);
	await connect(b.page);
	await expect(dot(a.page, 'In sync')).toBeVisible();
	await expect(dot(b.page, 'In sync')).toBeVisible();
	for (const p of [a.page, b.page]) await p.keyboard.press('Escape');

	const text = `bquiet ${uid()}`;
	await makeBoard(a.page, text);
	await syncNow(a.page);
	await syncNow(b.page);
	const before = await storedNote(b.page, text);
	expect(before).not.toBeNull();

	const sent: string[] = [];
	b.page.on('request', (r) => {
		if (r.method() === 'POST' && /\/v1\/(push|versions)/.test(r.url())) sent.push(r.url());
	});
	await rows(b.page).filter({ hasText: text }).click();
	await expect(canvas(b.page)).toBeVisible({ timeout: 15_000 });
	await expect.poll(() => shapeTypes(b.page)).toContain('geo');
	// past the save wait, then a sync that would send anything dirty
	await b.page.waitForTimeout(1500);
	await syncNow(b.page);
	await b.page.waitForTimeout(500);
	expect(sent).toEqual([]);
	expect((await storedNote(b.page, text))!.editedAt).toBe(before!.editedAt);
	expect((await storedNote(b.page, text))!.content).toBe(before!.content);

	// A, still showing the board, hears nothing new either
	const onA = await storedNote(a.page, text);
	await syncNow(a.page);
	expect((await storedNote(a.page, text))!.editedAt).toBe(onA!.editedAt);
	await a.context.close();
	await b.context.close();
});

test('Settings Connect shows a code', async ({ browser }) => {
	const a = await device(browser);
	const pop = await connect(a.page);
	const claude = pop.getByRole('group', { name: 'Claude' });
	await expect(claude).toBeVisible();
	await claude.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(claude.locator('[data-claude-code]')).toHaveText(/^[A-Za-z0-9-]{4,}$/);
	await expect(claude.locator('[data-claude-url]')).toHaveText(/\/mcp$/);
	await claude.getByRole('button', { name: 'Disconnect' }).click();
	await expect(claude.locator('[data-claude-code]')).toHaveCount(0);
	await a.context.close();
});
