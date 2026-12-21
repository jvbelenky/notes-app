// How far up from the bottom of an open board tldraw's own bottom-right chrome reaches
// (its toolbar and watermark). The floating buttons rise above it. 0 when no board is open.
// `top` is the same line as a viewport y (null when there is no board), for buttons whose
// own container doesn't end where the board does.
export const boardChrome = $state<{ bottom: number; top: number | null }>({
	bottom: 0,
	top: null
});
