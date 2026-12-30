import { expect, test, type Browser, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { exchange, openSignIn, register, submitCode } from '../../server/test/oauth';

// Runs only under `npm run test:sync`: a real local worker, Claude played over HTTP.

const APP = process.env.SYNC_E2E_APP ?? 'http://localhost:4175';
const WORKER = process.env.SYNC_E2E_WORKER ?? 'http://127.0.0.1:8788';
const PASS = 'correct horse battery staple';

const rows = (page: Page) => page.locator('[data-rail] [data-id]');
const editor = (page: Page) => page.getByRole('textbox', { name: 'Note', exact: true });
const rich = (page: Page) => page.locator('[data-editor][contenteditable="true"]');
const canvas = (page: Page) => page.locator('[data-board] .tl-container');
const uid = () => Math.random().toString(36).slice(2, 8);
const syncNow = (page: Page) => page.evaluate(() => (window as any).__syncNow());

async function device(browser: Browser) {
	const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
	const page = await context.newPage();
	await page.goto(APP);
	await page.locator('[data-main]').waitFor({ state: 'attached' });
	await page.waitForFunction(() => '__syncNow' in window);
	return { context, page };
}

async function settings(page: Page) {
	const pop = page.getByRole('dialog', { name: 'Settings' });
	if (!(await pop.isVisible())) await page.locator('[data-settings-btn]:visible').click();
	return pop;
}

async function connect(page: Page) {
	const pop = await settings(page);
	await pop.getByLabel('Passphrase').fill(PASS);
	await pop.getByRole('button', { name: 'Connect' }).click();
	await expect(page.getByRole('img', { name: 'In sync', exact: true })).toBeVisible();
	await page.keyboard.press('Escape');
}

/** Claude's sign-in, over HTTP, with the pairing code Settings → Claude → Connect shows. */
async function claudeToken(page: Page): Promise<string> {
	const pop = await settings(page);
	const claude = pop.getByRole('group', { name: 'Claude' });
	await claude.getByRole('button', { name: 'Connect', exact: true }).click();
	const code = (await claude.locator('[data-claude-code]').textContent())!.trim();
	await page.keyboard.press('Escape');
	const p = await openSignIn(fetch, WORKER, await register(fetch, WORKER));
	const res = await submitCode(fetch, WORKER, p, code);
	const authCode = new URL(res.headers.get('Location') ?? '', WORKER).searchParams.get('code');
	expect(res.status).toBe(302);
	return (await exchange(fetch, WORKER, p, authCode!)).accessToken;
}

let rpcId = 0;
/** One MCP tools/call; the tool's result. */
async function tool(token: string, name: string, args: object = {}) {
	const res = await fetch(`${WORKER}/mcp`, {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${token}`,
			'Content-Type': 'application/json',
			Accept: 'application/json, text/event-stream',
			'MCP-Protocol-Version': '2025-06-18'
		},
		body: JSON.stringify({
			jsonrpc: '2.0',
			id: ++rpcId,
			method: 'tools/call',
			params: { name, arguments: args }
		})
	});
	expect(res.status).toBe(200);
	const text = await res.text();
	const data = (res.headers.get('Content-Type') ?? '').includes('text/event-stream')
		? text
				.split('\n')
				.filter((l) => l.startsWith('data:'))
				.map((l) => l.slice(5).trim())
				.pop()!
		: text;
	const m = JSON.parse(data);
	expect(m.error).toBeUndefined();
	return m.result as { content: { type: string; text?: string }[]; isError?: boolean };
}

const waitingIds = async (token: string) =>
	(JSON.parse((await tool(token, 'list_waiting')).content[0].text!) as { id: string }[]).map(
		(n) => n.id
	);

/** What the local worker keeps, read straight from its store (wrangler runs only from server/). */
const wrangler = (...args: string[]) =>
	execFileSync(
		'npx',
		['wrangler', ...args, '--local', '--persist-to', process.env.SYNC_E2E_STATE!],
		{
			cwd: '../server',
			env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' },
			stdio: ['ignore', 'pipe', 'pipe']
		}
	);
/** The rows of Claude's copy of note `id`: none once it is gone. */
const copyRows = (id: string) => {
	const out = wrangler(
		'd1',
		'execute',
		'notes',
		'--json',
		'--command',
		`SELECT images FROM claude_notes WHERE note_id = '${id}'`
	).toString();
	return (JSON.parse(out) as { results: { images: string }[] }[])[0].results;
};
const imageExists = (key: string) => {
	try {
		wrangler('r2', 'object', 'get', `notes-images/${key}`, '--pipe');
		return true;
	} catch {
		return false;
	}
};

/** The stored note with `text` in its content. */
const stored = (page: Page, text: string) =>
	page.evaluate(
		(text) =>
			new Promise<any>((resolve) => {
				const open = indexedDB.open('notes');
				open.onsuccess = () => {
					const all = open.result.transaction('notes').objectStore('notes').getAll();
					all.onsuccess = () =>
						resolve((all.result as { content: string }[]).find((n) => n.content.includes(text)));
				};
			}),
		text
	);

async function markForClaude(page: Page) {
	await page.getByRole('button', { name: 'Note menu' }).click();
	await page.getByRole('menuitem', { name: 'For Claude' }).click();
}

test('mark, Claude replies, the note shows it', async ({ browser }) => {
	const { context, page } = await device(browser);
	await connect(page);
	const text = `cround ${uid()}`;
	await page.keyboard.press('Control+n');
	await editor(page).fill(text);
	// a pasted image makes it a rich note
	await page.locator('textarea[data-editor]').evaluate(async (target) => {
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
	await expect.poll(async () => (await stored(page, text))?.content ?? '').toContain('"image"');
	await markForClaude(page);
	await expect(
		rows(page).filter({ hasText: text }).getByRole('img', { name: 'For Claude' })
	).toBeVisible();
	const id = (await stored(page, text)).id as string;
	expect((await stored(page, text)).type).toBe('rich');

	const token = await claudeToken(page);
	await syncNow(page);
	await expect.poll(() => waitingIds(token), { timeout: 15_000 }).toContain(id);
	const read = await tool(token, 'read_note', { id });
	expect(read.content[0].text).toContain(text);
	expect(read.content.filter((c) => c.type === 'image')).toHaveLength(1);
	const names = JSON.parse(copyRows(id)[0].images) as string[];
	expect(names).toHaveLength(1);
	const image = `claude/${id}/${names[0]}`;
	expect(imageExists(image)).toBe(true);

	const done = await tool(token, 'finish', { id, reply: 'all done' });
	expect(done.isError).toBeFalsy();
	expect(await waitingIds(token)).not.toContain(id);

	await expect
		.poll(
			async () => {
				await syncNow(page);
				const n = await stored(page, text);
				return {
					archived: n.archived,
					forClaude: !!n.forClaude,
					reply: n.content.includes('Claude: all done')
				};
			},
			{ timeout: 20_000 }
		)
		.toEqual({ archived: true, forClaude: false, reply: true });

	// the note, in the Archive, shows the reply and no mark
	await expect(rows(page).filter({ hasText: text })).toHaveCount(0);
	await page.locator('[data-tabbar]').getByRole('button', { name: 'Archive' }).click();
	const row = rows(page).filter({ hasText: text });
	await expect(row).toHaveCount(1);
	await expect(row.getByRole('img', { name: 'For Claude' })).toHaveCount(0);
	await row.click();
	await expect(rich(page)).toContainText('Claude: all done');

	// the server forgets its copy and the image
	await expect
		.poll(
			async () => {
				await syncNow(page);
				return copyRows(id).length;
			},
			{ timeout: 30_000 }
		)
		.toBe(0);
	expect(imageExists(image)).toBe(false);
	await context.close();
});

test('a board reply opens as a sticky note', async ({ browser }) => {
	const { context, page } = await device(browser);
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => {
		if (m.type() === 'error') errors.push(m.text());
	});
	await connect(page);
	const text = `cboard ${uid()}`;
	await page.keyboard.press('Control+n');
	await editor(page).fill(text);
	await page.getByRole('button', { name: 'Board', exact: true }).click();
	await expect(canvas(page)).toBeVisible({ timeout: 15_000 });
	await page.evaluate(() =>
		(window as any).__board.createShape({ type: 'geo', x: 0, y: 300, props: { geo: 'rectangle' } })
	);
	await expect.poll(async () => (await stored(page, text))?.content ?? '').toContain('"geo"');
	await markForClaude(page);
	const id = (await stored(page, text)).id as string;

	const token = await claudeToken(page);
	await syncNow(page);
	await expect.poll(() => waitingIds(token), { timeout: 15_000 }).toContain(id);
	const said = await tool(token, 'reply', { id, text: 'on the board' });
	expect(said.isError).toBeFalsy();
	await expect
		.poll(
			async () => {
				await syncNow(page);
				return (await stored(page, text)).content as string;
			},
			{ timeout: 20_000 }
		)
		.toContain('Claude: on the board');

	// opened afresh in the real editor
	await page.reload();
	await page.waitForFunction(() => '__syncNow' in window);
	await rows(page).filter({ hasText: text }).click();
	await expect(canvas(page)).toBeVisible({ timeout: 15_000 });
	await expect
		.poll(() =>
			page.evaluate(() =>
				((window as any).__board?.getCurrentPageShapes() ?? []).map((s: { type: string }) => s.type)
			)
		)
		.toEqual(expect.arrayContaining(['text', 'geo', 'note']));
	const sticky = canvas(page).locator('.tl-shape[data-shape-type="note"]');
	await expect(sticky).toBeVisible();
	await expect(sticky).toContainText('Claude: on the board');
	await expect(page.locator('.tl-error-boundary')).toHaveCount(0);
	// a reply leaves the note marked
	await expect(
		rows(page).filter({ hasText: text }).getByRole('img', { name: 'For Claude' })
	).toBeVisible();
	expect(errors.filter((e) => !/favicon|ERR_INTERNET_DISCONNECTED/.test(e))).toEqual([]);
	await context.close();
});
