import { defineConfig, devices } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Two devices against a real local worker: `npm run test:sync`.
 * The worker keeps its D1 in a fresh directory per run (workers re-load this file, so the
 * directory is made once and handed down through the environment).
 */
const state = (process.env.SYNC_E2E_STATE ??= mkdtempSync(join(tmpdir(), 'notes-sync-')));
const WORKER = 8788;
const APP = 4175;

export default defineConfig({
	webServer: [
		{
			command:
				`npx wrangler d1 migrations apply notes --local --persist-to ${state} && ` +
				`npx wrangler dev --port ${WORKER} --ip 127.0.0.1 --persist-to ${state} ` +
				// Claude's tokens are bound to the worker's own /mcp
				`--var MCP_RESOURCE:http://127.0.0.1:${WORKER}/mcp`,
			cwd: '../server',
			url: `http://127.0.0.1:${WORKER}/v1/pull`,
			env: { WRANGLER_SEND_METRICS: 'false', CI: '1' },
			timeout: 120_000
		},
		{
			command: `npx vite dev --port ${APP} --strictPort`,
			port: APP,
			env: { PUBLIC_SYNC_URL: `http://127.0.0.1:${WORKER}` }
		}
	],
	testDir: 'e2e',
	testMatch: ['sync.spec.ts', 'claude-sync.spec.ts'],
	workers: 1,
	fullyParallel: false,
	use: { baseURL: `http://localhost:${APP}` },
	projects: [
		{
			name: 'desktop',
			use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } }
		}
	]
});
