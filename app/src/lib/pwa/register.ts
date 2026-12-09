export function registerWorker(): void {
	if (import.meta.env.DEV) return;
	if (!('serviceWorker' in navigator)) return;
	if ('__TAURI_INTERNALS__' in window) return;
	navigator.serviceWorker
		.register('/service-worker.js')
		.catch((e) => console.warn('service worker registration failed', e));
}
