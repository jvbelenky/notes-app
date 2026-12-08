import type { AppState } from '../state/app.svelte';
import { openRepo, type Repo } from './idb';
import { memoryRepo } from './memory';

/**
 * Opens storage and starts the app; if storage fails, runs from memory and says so.
 * Resolves with the repo tabs share, or null when running from memory.
 */
export async function bootApp(
	app: AppState,
	open: () => Promise<Repo> = openRepo,
	now: () => number = Date.now
): Promise<Repo | null> {
	let failed = false;
	let repo: Repo;
	try {
		repo = await open();
		await app.init(repo, now);
		return repo;
	} catch {
		failed = true;
		repo = memoryRepo();
	}
	await app.init(repo, now);
	if (failed) app.toast = { text: 'Not saved' };
	return null;
}
