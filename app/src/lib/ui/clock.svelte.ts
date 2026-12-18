/**
 * One minute-ticking clock for the app, so snoozes un-fade, Later regroups and the triage dot
 * shows without a reload; it also catches up the moment the app comes back into view.
 */
export const clock = $state({ now: Date.now() });

if (typeof window !== 'undefined') {
	setInterval(() => (clock.now = Date.now()), 60_000);
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') clock.now = Date.now();
	});
}
