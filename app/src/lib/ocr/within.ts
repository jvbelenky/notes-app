/** `p`, or a rejection once `ms` have passed without it settling. */
export function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error(what)), ms);
	});
	return Promise.race([p, late]).finally(() => clearTimeout(timer));
}
