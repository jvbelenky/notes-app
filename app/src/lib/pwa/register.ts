type Waiting = { postMessage(m: unknown): void };
type Installing = Waiting & { state: string; onstatechange: ((ev: Event) => unknown) | null };

/** What keepFresh needs from the browser, so tests can stand in for it. */
export type FreshEnv = {
	reg: {
		waiting: Waiting | null;
		installing: Installing | null;
		onupdatefound: ((ev: Event) => unknown) | null;
		update(): Promise<unknown>;
	};
	/** Whether a worker already serves this page: false on the very first install. */
	hasController(): boolean;
	doc: {
		visibilityState: string;
		addEventListener(type: 'visibilitychange', f: () => void): void;
	};
	onControllerChange(f: () => void): void;
	reload(): void;
	/** Saves pending typing; done before switching to the new version. */
	beforeReload(): Promise<void>;
	every(f: () => void): void;
};

/**
 * Moves an installed app onto a newly deployed version without interrupting typing. An installed
 * phone app is mostly resumed, not restarted, so it checks whenever it comes back to the screen
 * and on a timer. A new version found while the app is in use waits until the app is hidden;
 * one already waiting when the app starts is taken at once, before anything is typed.
 */
export function keepFresh(env: FreshEnv): void {
	const { reg, doc } = env;
	const hidden = () => doc.visibilityState === 'hidden';
	const check = () => void reg.update().catch(() => {});
	let switching = false;
	let reloadPending = false;

	const take = async () => {
		const next = reg.waiting;
		if (!next || switching || !env.hasController()) return;
		switching = true;
		try {
			await env.beforeReload();
		} catch {
			// a failed save already shows its toast; the page's state is still in memory
		}
		next.postMessage({ type: 'skip-waiting' });
	};

	// A page opened with no worker gets one at the first install: that's not a version switch.
	let hadController = env.hasController();
	env.onControllerChange(() => {
		if (!hadController) {
			hadController = true;
			return;
		}
		// our own switch, or a hidden page: reload now; a visible page waits until it's hidden
		if (switching || hidden()) env.reload();
		else reloadPending = true;
	});

	reg.onupdatefound = () => {
		const w = reg.installing;
		if (!w) return;
		w.onstatechange = () => {
			if (w.state === 'installed' && hidden()) void take();
		};
	};

	doc.addEventListener('visibilitychange', () => {
		if (hidden()) {
			if (reloadPending) env.reload();
			else void take();
		} else check();
	});

	env.every(check);
	void take();
}

export function registerWorker(beforeReload: () => Promise<void> = async () => {}): void {
	if (import.meta.env.DEV) return;
	if (!('serviceWorker' in navigator)) return;
	if ('__TAURI_INTERNALS__' in window) return;
	const sw = navigator.serviceWorker;
	sw.register('/service-worker.js')
		.then((reg) =>
			keepFresh({
				reg,
				hasController: () => !!sw.controller,
				doc: document,
				onControllerChange: (f) => sw.addEventListener('controllerchange', f),
				reload: () => location.reload(),
				beforeReload,
				every: (f) => setInterval(f, 60 * 60 * 1000)
			})
		)
		.catch((e) => console.warn('service worker registration failed', e));
}
