import { defineConfig, devices } from '@playwright/test';

/** Exercises the production build: `npm run test:prod`. */
export default defineConfig({
	webServer: {
		command: 'npm run build && npx vite preview --port 4174 --strictPort',
		port: 4174,
		timeout: 120_000
	},
	testDir: 'e2e-prod',
	use: { baseURL: 'http://localhost:4174' },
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
