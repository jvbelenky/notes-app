import { expect, test, type Page } from '@playwright/test';

type Bridge = { __calls: string[]; __autostart: boolean };

async function fakeTauri(page: Page) {
	await page.addInitScript(() => {
		const w = window as unknown as Bridge & Record<string, unknown>;
		w.__calls = [];
		w.__autostart = false;
		w.__TAURI_INTERNALS__ = {
			transformCallback: () => 0,
			unregisterCallback: () => {},
			invoke: async (cmd: string) => {
				w.__calls.push(cmd);
				if (cmd === 'plugin:autostart|is_enabled') return w.__autostart;
				if (cmd === 'plugin:autostart|enable') w.__autostart = true;
				if (cmd === 'plugin:autostart|disable') w.__autostart = false;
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

test('browser: no Start at login row', async ({ page }) => {
	await page.goto('/');
	const pop = await settings(page);
	await expect(pop.getByLabel('Note-type icon')).toBeVisible();
	await expect(pop.getByText('Start at login')).toHaveCount(0);
});
