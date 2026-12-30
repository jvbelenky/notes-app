// Readable copies of notes marked For Claude, and the inbox of what Claude did with them.
// The sync token reaches these routes; the MCP tools (mcp.ts) use the exported helpers.
import { HttpError, bad, body, cappedBody, json, sha256Hex, str } from './http';

export type NoteKind = 'plain' | 'rich' | 'board';
export type InboxKind = 'reply' | 'finish' | 'snooze' | 'create';

export interface InboxItem {
  id: string;
  kind: InboxKind;
  noteId: string | null;
  payload: { text?: string; until?: string; title?: string; body?: string };
  createdAt: number;
}
export interface Copy {
  noteId: string;
  kind: NoteKind;
  title: string;
  body: string;
  tags: string[];
  images: string[];
  updatedAt: number;
}

export const MAX_TEXT = 100_000;
const MAX_CLAUDE_IMAGE = 5 * 1024 * 1024;
const LEASE = 5 * 60_000;
const PAIR_TTL = 10 * 60_000;
const CLAIM_LIMIT = 100;
const PAIR_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const SEGMENT = /^[A-Za-z0-9._-]{1,128}$/;
const NOTE_PATH = /^\/v1\/claude\/notes\/([^/]*)$/;
const IMAGE_PATH = /^\/v1\/claude\/images\/([^/]*)\/([^/]*)$/;

let now = () => Date.now();
/** For tests: replace the clock. */
export const setNow = (f: () => number) => {
  now = f;
};

const segment = (v: string): string => (SEGMENT.test(v) ? v : (() => { throw bad(); })());
const text = (v: unknown): string => {
  if (typeof v !== 'string') throw bad();
  if (v.length > MAX_TEXT) throw new HttpError(413);
  return v;
};
const strings = (v: unknown): string[] =>
  Array.isArray(v) && v.every((s) => typeof s === 'string') ? v : (() => { throw bad(); })();

const toCopy = (r: any): Copy => ({
  noteId: r.note_id,
  kind: r.kind,
  title: r.title,
  body: r.body,
  tags: JSON.parse(r.tags),
  images: JSON.parse(r.images),
  updatedAt: r.updated_at
});

// A copy is waiting unless Claude already queued its finish or snooze.
const WAITING = `NOT EXISTS (SELECT 1 FROM claude_inbox i WHERE i.note_id = claude_notes.note_id AND i.kind IN ('finish', 'snooze'))`;

/** The copies waiting for Claude, newest first. */
export async function listWaiting(db: D1Database): Promise<Copy[]> {
  const { results } = await db.prepare(`SELECT * FROM claude_notes WHERE ${WAITING} ORDER BY updated_at DESC`).all();
  return results.map(toCopy);
}

/** The texts of replies Claude queued for a note and no device has applied yet, oldest first. */
export async function queuedReplies(db: D1Database, id: string): Promise<string[]> {
  const { results } = await db
    .prepare('SELECT payload FROM claude_inbox WHERE note_id = ? ORDER BY created_at, rowid')
    .bind(id)
    .all<{ payload: string }>();
  return results.map((r) => JSON.parse(r.payload).text).filter((t): t is string => typeof t === 'string');
}

/** A waiting copy with its image bytes (null for one missing); null when the note is not waiting. */
export async function readCopy(db: D1Database, images: R2Bucket, id: string) {
  const r = await db.prepare(`SELECT * FROM claude_notes WHERE note_id = ? AND ${WAITING}`).bind(id).first();
  if (!r) return null;
  const copy = toCopy(r);
  const pics = await Promise.all(
    copy.images.map(async (name) => {
      const obj = await images.get(`claude/${id}/${name}`);
      // gone from storage: still listed, so its place in the note is not taken by the next one
      return obj ? { name, bytes: new Uint8Array(await obj.arrayBuffer()), type: obj.httpMetadata?.contentType ?? '' } : { name, bytes: null, type: '' };
    })
  );
  return { ...copy, pictures: pics };
}

export async function enqueue(db: D1Database, item: Omit<InboxItem, 'id' | 'createdAt'>): Promise<string> {
  return (await insertItem(db, item, false))!;
}

/** Enqueue for a note only while it is waiting, in one statement; null when it isn't. */
export function enqueueIfWaiting(db: D1Database, item: Omit<InboxItem, 'id' | 'createdAt'> & { noteId: string }) {
  return insertItem(db, item, true);
}

async function insertItem(db: D1Database, item: Omit<InboxItem, 'id' | 'createdAt'>, ifWaiting: boolean) {
  const p = item.payload;
  if (p.text !== undefined) text(p.text);
  if (p.body !== undefined) text(p.body);
  const id = crypto.randomUUID();
  const guard = ifWaiting ? `WHERE EXISTS (SELECT 1 FROM claude_notes WHERE note_id = ?3 AND ${WAITING})` : '';
  const r = await db
    .prepare(`INSERT INTO claude_inbox (id, kind, note_id, payload, created_at) SELECT ?1, ?2, ?3, ?4, ?5 ${guard}`)
    .bind(id, item.kind, item.noteId, JSON.stringify(p), now())
    .run();
  return r.meta.changes === 1 ? id : null;
}

async function claimInbox(req: Request, db: D1Database): Promise<Response> {
  const device = str((await body(req)).device);
  const t = now();
  // Own live leases are extended and returned, but never count against the limit,
  // so a device holding items it hasn't acked still reaches newer ones.
  const [, , read, notes] = await db.batch([
    db
      .prepare('UPDATE claude_inbox SET lease_until = ?2 WHERE leased_to = ?1 AND lease_until > ?3')
      .bind(device, t + LEASE, t),
    db
      .prepare(
        `UPDATE claude_inbox SET leased_to = ?1, lease_until = ?2 WHERE id IN (
           SELECT id FROM claude_inbox WHERE leased_to IS NULL OR lease_until <= ?3
           ORDER BY created_at, rowid LIMIT ?4)`
      )
      .bind(device, t + LEASE, t, CLAIM_LIMIT),
    db
      .prepare('SELECT * FROM claude_inbox WHERE leased_to = ? AND lease_until > ? ORDER BY created_at, rowid')
      .bind(device, t),
    db.prepare('SELECT note_id FROM claude_notes ORDER BY note_id')
  ]);
  const items: InboxItem[] = read.results.map((r: any) => ({
    id: r.id,
    kind: r.kind,
    noteId: r.note_id,
    payload: JSON.parse(r.payload),
    createdAt: r.created_at
  }));
  // the notes with a copy up: a device that sent one learns when it went (a sync-off wiped it)
  const copies = notes.results.map((r: any) => r.note_id as string);
  return json({ items, copies });
}

async function ack(req: Request, db: D1Database): Promise<Response> {
  const ids = strings((await body(req)).ids);
  if (ids.length) {
    await db.prepare('DELETE FROM claude_inbox WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).run();
  }
  return new Response(null, { status: 204 });
}

async function putCopy(req: Request, id: string, db: D1Database): Promise<Response> {
  const b = await body(req);
  if (!b || typeof b !== 'object') throw bad();
  const kind = (['plain', 'rich', 'board'] as const).includes(b.kind) ? (b.kind as NoteKind) : (() => { throw bad(); })();
  const title = typeof b.title === 'string' ? b.title : (() => { throw bad(); })();
  const content = text(b.body);
  const tags = strings(b.tags);
  const images = strings(b.images).map(segment);
  await db
    .prepare(
      `INSERT INTO claude_notes (note_id, kind, title, body, tags, images, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT (note_id) DO UPDATE SET kind = excluded.kind, title = excluded.title, body = excluded.body,
         tags = excluded.tags, images = excluded.images, updated_at = excluded.updated_at`
    )
    .bind(id, kind, title, content, JSON.stringify(tags), JSON.stringify(images), now())
    .run();
  return new Response(null, { status: 204 });
}

async function deleteCopy(id: string, db: D1Database, images: R2Bucket): Promise<Response> {
  await db.prepare('DELETE FROM claude_notes WHERE note_id = ?').bind(id).run();
  await deletePrefix(images, `claude/${id}/`);
  return new Response(null, { status: 204 });
}

async function putImage(req: Request, noteId: string, name: string, images: R2Bucket): Promise<Response> {
  const type = req.headers.get('Content-Type');
  if (type !== 'image/jpeg' && type !== 'image/png') throw bad();
  const bytes = await cappedBody(req, MAX_CLAUDE_IMAGE);
  await images.put(`claude/${noteId}/${name}`, bytes, { httpMetadata: { contentType: type } });
  return new Response(null, { status: 204 });
}

/** Deletes every R2 object under `prefix`, page by page. */
async function deletePrefix(images: R2Bucket, prefix: string) {
  let cursor: string | undefined;
  do {
    const page = await images.list({ prefix, cursor });
    if (page.objects.length) await images.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

/**
 * Everything Claude could read or had queued: every copy, its images and the inbox. Sync being
 * turned off; the caller drops the pairing code and revokes Claude's grants first. Idempotent.
 */
export async function wipe(db: D1Database, images: R2Bucket): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM claude_notes'),
    db.prepare('DELETE FROM claude_inbox')
  ]);
  await deletePrefix(images, 'claude/');
}

/** Ends pairing: the pending code goes, so no new sign-in can start. */
export async function dropPairCode(db: D1Database): Promise<void> {
  await db.prepare("DELETE FROM meta WHERE key = 'claude_pair'").run();
}

/** A pairing code: stored hashed with its expiry; a new one replaces the old. */
async function pair(db: D1Database): Promise<Response> {
  let code = '';
  while (code.length < 8) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 248 && code.length < 8) code += PAIR_ALPHABET[b % 31]; // 248 = 8 * 31: no modulo bias
    }
  }
  await db
    .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('claude_pair', ?)")
    .bind(`${await sha256Hex(code)}:${now() + PAIR_TTL}`)
    .run();
  return json({ code });
}

/** True once for the live code; the code is gone afterwards, and gone when expired. */
export async function takePairCode(db: D1Database, code: string): Promise<boolean> {
  const row = await db.prepare("SELECT value FROM meta WHERE key = 'claude_pair'").first<{ value: string }>();
  if (!row) return false;
  const [hash, until] = row.value.split(':');
  if (hash !== (await sha256Hex(code)) || Number(until) < now()) return false;
  const r = await db.prepare("DELETE FROM meta WHERE key = 'claude_pair' AND value = ?").bind(row.value).run();
  return r.meta.changes === 1;
}

/** The sync-token routes under /v1/claude; null when the path is not one of them. */
export async function claudeRoute(req: Request, url: URL, db: D1Database, images: R2Bucket): Promise<Response | null> {
  const key = `${req.method} ${url.pathname}`;
  const note = NOTE_PATH.exec(url.pathname);
  if (note) {
    const id = segment(note[1]);
    if (req.method === 'PUT') return putCopy(req, id, db);
    if (req.method === 'DELETE') return deleteCopy(id, db, images);
    return null;
  }
  const img = IMAGE_PATH.exec(url.pathname);
  if (img) return req.method === 'PUT' ? putImage(req, segment(img[1]), segment(img[2]), images) : null;
  switch (key) {
    case 'POST /v1/claude/inbox/claim':
      return claimInbox(req, db);
    case 'POST /v1/claude/inbox/ack':
      return ack(req, db);
    case 'POST /v1/claude/pair':
      return pair(db);
  }
  return null;
}
