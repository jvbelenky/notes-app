// The notes picked in the list, to act on together. Only notes: the tag canvas keeps its own
// box-select of tags.

export class Selection {
	ids = $state.raw(new Set<string>());
	/** Where a Shift-click range starts: the row toggled last. */
	anchor = $state<string | null>(null);
	/** The phone's select mode, where a tap picks a row instead of opening it. */
	mode = $state(false);

	toggle(id: string): void {
		const next = new Set(this.ids);
		if (!next.delete(id)) next.add(id);
		this.ids = next;
		this.anchor = id;
	}

	/** Adds every row from the anchor to `id` in `order`, both ends included. */
	range(order: string[], id: string): void {
		const a = this.anchor === null ? -1 : order.indexOf(this.anchor);
		const b = order.indexOf(id);
		if (a < 0 || b < 0) {
			if (!this.has(id)) this.toggle(id);
			else this.anchor = id;
			return;
		}
		const next = new Set(this.ids);
		for (const x of order.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(x);
		this.ids = next;
	}

	clear(): void {
		if (this.ids.size > 0) this.ids = new Set();
		this.anchor = null;
	}

	/** Keeps only the ids in `listed`: a note that left the list is no longer selected. */
	keep(listed: Set<string>): void {
		if ([...this.ids].some((id) => !listed.has(id)))
			this.ids = new Set([...this.ids].filter((id) => listed.has(id)));
		if (this.anchor !== null && !listed.has(this.anchor)) this.anchor = null;
	}

	has(id: string): boolean {
		return this.ids.has(id);
	}
}

export const noteSelection = new Selection();
