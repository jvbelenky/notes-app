/** One minute-ticking clock for the list, so snoozes un-fade and Later regroups without a reload. */
export const clock = $state({ now: Date.now() });

if (typeof window !== 'undefined') setInterval(() => (clock.now = Date.now()), 60_000);
