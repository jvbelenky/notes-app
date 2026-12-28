import type { CDPSession, Page } from '@playwright/test';

type Point = { x: number; y: number };

const sessions = new WeakMap<Page, CDPSession>();

async function cdp(page: Page): Promise<CDPSession> {
	let s = sessions.get(page);
	if (!s) {
		s = await page.context().newCDPSession(page);
		sessions.set(page, s);
	}
	return s;
}

async function touch(page: Page, type: 'touchStart' | 'touchMove' | 'touchEnd', p?: Point) {
	const s = await cdp(page);
	await s.send('Input.dispatchTouchEvent', {
		type,
		touchPoints: p ? [{ x: Math.round(p.x), y: Math.round(p.y) }] : []
	});
}

async function centerOf(page: Page, sel: string): Promise<Point> {
	const b = await page.locator(sel).first().boundingBox();
	if (!b) throw new Error('not visible: ' + sel);
	return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

async function moveTo(page: Page, from: Point, to: Point, steps: number) {
	for (let i = 1; i <= steps; i++) {
		await touch(page, 'touchMove', {
			x: from.x + ((to.x - from.x) * i) / steps,
			y: from.y + ((to.y - from.y) * i) / steps
		});
		await page.waitForTimeout(16);
	}
}

/** A finger swipe sideways across the element's middle. */
export async function touchSwipe(page: Page, sel: string, dx: number): Promise<void> {
	const from = await centerOf(page, sel);
	await touch(page, 'touchStart', from);
	await moveTo(page, from, { x: from.x + dx, y: from.y }, 10);
	await touch(page, 'touchEnd');
}

/** Presses on the element's middle for `ms`, then lifts the finger without moving. */
export async function longPress(page: Page, sel: string, ms: number): Promise<void> {
	const at = await centerOf(page, sel);
	await touch(page, 'touchStart', at);
	await page.waitForTimeout(ms);
	await touch(page, 'touchEnd');
}

/**
 * Long-presses `from` (a selector or point) for `wait` ms (0: moves at once), then carries
 * the finger through each of `to` in turn (`steps` moves per leg) and lifts it. `hold`
 * waits at the end of a leg.
 */
export async function touchDrag(
	page: Page,
	from: string | Point,
	to: (string | Point | { hold: number })[],
	steps = 10,
	wait = 520
): Promise<void> {
	let at = typeof from === 'string' ? await centerOf(page, from) : from;
	await touch(page, 'touchStart', at);
	if (wait) await page.waitForTimeout(wait);
	for (const leg of to) {
		if (typeof leg !== 'string' && 'hold' in leg) {
			await page.waitForTimeout(leg.hold);
			continue;
		}
		const next = typeof leg === 'string' ? await centerOf(page, leg) : leg;
		await moveTo(page, at, next, steps);
		at = next;
	}
	await touch(page, 'touchEnd');
}

/** A finger held down at a point, to be moved and lifted by hand. */
export async function fingerDown(page: Page, at: Point): Promise<void> {
	await touch(page, 'touchStart', at);
}
/** Moves a held finger from one point to another in `steps` moves. */
export async function fingerMove(page: Page, from: Point, to: Point, steps = 10): Promise<void> {
	await moveTo(page, from, to, steps);
}
export async function fingerUp(page: Page): Promise<void> {
	await touch(page, 'touchEnd');
}
