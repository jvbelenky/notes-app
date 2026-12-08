import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
	webServer: { command: 'npm run dev -- --port 4173', port: 4173 },
	testDir: 'e2e',
	// needs the worker: npm run test:sync
	testIgnore: 'sync.spec.ts',
	projects: [
		{
			name: 'desktop',
			use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } }
		},
		{
			name: 'phone',
			use: {
				browserName: 'chromium',
				viewport: { width: 390, height: 844 },
				hasTouch: true,
				isMobile: true
			}
		}
	]
});
