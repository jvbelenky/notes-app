// Servers whose Claude side was not wiped when sync was turned off: wiped at the next Connect.
import type { ClaudeWipe } from '../model/types';

/** SHA-256 (hex) of a sync token: tells which server a record is for without keeping the token. */
export async function hashToken(token: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** `list` with a pending wipe for `tokenHash`: one per server. */
export const addWipe = (list: ClaudeWipe[], tokenHash: string): ClaudeWipe[] =>
	list.some((w) => w.tokenHash === tokenHash) ? list : [...list, { tokenHash }];
