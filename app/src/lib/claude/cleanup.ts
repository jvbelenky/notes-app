// What turning sync off could not take down from a server, kept until it can be.
import type { ClaudeLeft } from '../model/types';
import { Rejected, type Transport } from '../sync/client';

/** SHA-256 (hex) of a sync token: tells which server a record is for without keeping the token. */
export async function hashToken(token: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** `list` with `rec` added: one record per server, its copies and sign-out joined. */
export function addLeft(list: ClaudeLeft[], rec: ClaudeLeft): ClaudeLeft[] {
	const old = list.find((l) => l.tokenHash === rec.tokenHash);
	const others = list.filter((l) => l !== old);
	if (!old) return [...others, rec];
	return [
		...others,
		{
			tokenHash: rec.tokenHash,
			ids: [...new Set([...old.ids, ...rec.ids])],
			signOut: old.signOut || rec.signOut
		}
	];
}

/**
 * Sends `token`'s record from `list`, if any, merged with `extra`: copies taken down, Claude
 * signed out. Returns the list with what is still to do. Never throws.
 */
export async function sendLeft(
	list: ClaudeLeft[],
	token: string,
	t: Transport,
	extra?: Omit<ClaudeLeft, 'tokenHash'>
): Promise<ClaudeLeft[]> {
	const tokenHash = await hashToken(token);
	const merged = addLeft(list, { tokenHash, ids: [], signOut: false, ...extra });
	const mine = merged.find((l) => l.tokenHash === tokenHash)!;
	const others = merged.filter((l) => l !== mine);
	if (mine.ids.length === 0 && !mine.signOut) return others;
	const ids: string[] = [];
	for (const id of mine.ids) {
		try {
			await t.deleteClaudeNote(id);
		} catch (e) {
			if (!(e instanceof Rejected)) ids.push(id);
		}
	}
	let signOut = false;
	if (mine.signOut) {
		try {
			await t.disconnectClaude();
		} catch (e) {
			signOut = !(e instanceof Rejected);
		}
	}
	return ids.length || signOut ? [...others, { tokenHash, ids, signOut }] : others;
}
