import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

// Runs only under `npm run test:sync`: a real local worker and two browser contexts as devices.

const APP = 'http://localhost:4175';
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
		Date.now = () => (window as unknown as { __now?: number }).__now ?? real();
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
 */
function ticker(...pages: Page[]) {
	let t = Date.now();
	return async () => {
		t += 10_000;
		await Promise.all(pages.map((p) => p.evaluate((now) => ((window as any).__now = now), t)));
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
	await expect(pop.getByRole('button', { name: 'Disconnect' })).toBeVisible();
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
	await expect(pop.getByRole('button', { name: 'Disconnect' })).toHaveCount(0);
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
	await pop.getByRole('button', { name: 'Disconnect' }).click();
	await expect(anyDot(a.page)).toHaveCount(0);
	await expect(pop.getByRole('button', { name: 'Disconnect' })).toHaveCount(0);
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
	await pop.getByRole('button', { name: 'Disconnect' }).click();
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
	await pop.getByRole('button', { name: 'Disconnect' }).click();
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
