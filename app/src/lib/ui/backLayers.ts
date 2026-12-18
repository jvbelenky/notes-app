type Close = () => void;

const layers: Close[] = [];

/** While open, an inner layer (an editor, a sheet) is closed by Android back before its screen. */
export function pushBackLayer(close: Close): () => void {
	layers.push(close);
	return () => {
		const i = layers.lastIndexOf(close);
		if (i >= 0) layers.splice(i, 1);
	};
}

/** Closes the newest open layer; false when none is open. */
export function closeBackLayer(): boolean {
	const close = layers.at(-1);
	if (!close) return false;
	close();
	return true;
}
