import { expect, test, type Page } from '@playwright/test';

type Bridge = { __calls: string[]; __autostart: boolean; __update: () => Promise<unknown> };

async function fakeTauri(page: Page) {
	await page.addInitScript(() => {
		const w = window as unknown as Bridge & Record<string, unknown>;
		w.__calls = [];
		w.__autostart = false;
		w.__update = async () => false;
		w.__TAURI_INTERNALS__ = {
			transformCallback: () => 0,
			unregisterCallback: () => {},
			invoke: async (cmd: string) => {
				w.__calls.push(cmd);
				if (cmd === 'plugin:autostart|is_enabled') return w.__autostart;
				if (cmd === 'plugin:autostart|enable') w.__autostart = true;
				if (cmd === 'plugin:autostart|disable') w.__autostart = false;
				if (cmd === 'plugin:app|version') return '0.1.1';
				if (cmd === 'update_now') return w.__update();
			}
		};
	});
}

async function settings(page: Page) {
	const pop = page.getByRole('dialog', { name: 'Settings' });
	if (!(await pop.isVisible())) await page.locator('[data-settings-btn]:visible').click();
	return pop;
}

test('desktop: Start at login reads and sets autostart', async ({ page }) => {
	await fakeTauri(page);
	await page.goto('/');
	let pop = await settings(page);
	const box = pop.getByLabel('Start at login');
	await expect(box).not.toBeChecked();
	await box.click();
	await expect(box).toBeChecked();
	expect(await page.evaluate(() => (window as unknown as Bridge).__calls)).toContain(
		'plugin:autostart|enable'
	);
	await page.keyboard.press('Escape');
	await expect(pop).toBeHidden();
	pop = await settings(page);
	await expect(pop.getByLabel('Start at login')).toBeChecked();
});

test('desktop: Update says up to date when there is nothing new', async ({ page }) => {
	await fakeTauri(page);
	await page.goto('/');
	const pop = await settings(page);
	await expect(pop.getByText('Version 0.1.1')).toBeVisible();
	await pop.getByRole('button', { name: 'Update' }).click();
	await expect(pop.getByRole('button', { name: 'Up to date' })).toBeVisible();
	expect(await page.evaluate(() => (window as unknown as Bridge).__calls)).toContain('update_now');
	await expect(pop.getByRole('button', { name: 'Update' })).toBeVisible({ timeout: 6000 });
});

test('desktop: Update shows progress, then failure', async ({ page }) => {
	await fakeTauri(page);
	await page.goto('/');
	// the rejection exists up front: __fail may run before update_now is ever invoked
	await page.evaluate(() => {
		const w = window as unknown as Bridge & { __fail: () => void };
		let fail!: (e: unknown) => void;
		const p = new Promise((_, reject) => (fail = reject));
		p.catch(() => {});
		w.__fail = () => fail('offline');
		w.__update = () => p;
	});
	const pop = await settings(page);
	await pop.getByRole('button', { name: 'Update' }).click();
	const busy = pop.getByRole('button', { name: 'Updating…' });
	await expect(busy).toBeDisabled();
	await page.evaluate(() => (window as unknown as { __fail: () => void }).__fail());
	await expect(pop.getByRole('button', { name: 'Could not update' })).toBeVisible();
});

test('browser: no Start at login row', async ({ page }) => {
	await page.goto('/');
	const pop = await settings(page);
	await expect(pop.getByLabel('Note-type icon')).toBeVisible();
	await expect(pop.getByText('Start at login')).toHaveCount(0);
	await expect(pop.getByRole('button', { name: 'Update' })).toHaveCount(0);
});
