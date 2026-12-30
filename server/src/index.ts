import { OAuthProvider, type OAuthHelpers } from '@cloudflare/workers-oauth-provider';
import { env as boundEnv } from 'cloudflare:workers';
import { authorize, disconnect } from './authorize';
import { claudeRoute, dropPairCode, wipe } from './claude';
import { HttpError, bad, body, cappedBody, json, sha256Hex, str } from './http';
import { mcpHandler } from './mcp';

// Dumb compare-and-swap store of encrypted blobs. Never merges or decrypts.
// Claude's side: OAuth tokens reach only /mcp; the sync token reaches only /v1/*.

interface Env {
  DB: D1Database;
  IMAGES: R2Bucket;
  OAUTH_PROVIDER?: OAuthHelpers;
}

type Kind = 'note' | 'tag';
type VersionKind = 'auto' | 'conversion' | 'conflict';

interface Row {
  kind: Kind;
  id: string;
  rev: number;
  seq: number;
  stamp: number;
  deleted: boolean;
  blob: string | null;
}
interface Push {
  kind: Kind;
  id: string;
  baseRev: number;
  stamp: number;
  deleted: boolean;
  blob: string;
}
interface VersionIn {
  id: string;
  noteId: string;
  createdAt: number;
  kind: VersionKind;
  blob: string;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type'
};
const DAY = 86_400_000;
const KEEP_NEWEST = 50;
const DEFAULT_LIMIT = 500;

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : (() => { throw bad(); })());
const nonNegInt = (v: unknown): number => {
  const n = num(v);
  if (!Number.isInteger(n) || n < 0) throw bad();
  return n;
};
const oneOf = <T extends string>(v: unknown, set: readonly T[]): T =>
  set.includes(v as T) ? (v as T) : (() => { throw bad(); })();

function parsePush(v: any): Push {
  if (!v || typeof v !== 'object') throw bad();
  // a tombstone carries a sealed blob too, so clients can tell a real delete from a forged one
  const deleted = v.deleted === true;
  const blob = str(v.blob);
  return {
    kind: oneOf(v.kind, ['note', 'tag'] as const),
    id: str(v.id),
    baseRev: nonNegInt(v.baseRev),
    stamp: num(v.stamp),
    deleted,
    blob
  };
}

function parseVersion(v: any): VersionIn {
  if (!v || typeof v !== 'object') throw bad();
  return {
    id: str(v.id),
    noteId: str(v.noteId),
    createdAt: num(v.createdAt),
    kind: oneOf(v.kind, ['auto', 'conversion', 'conflict'] as const),
    blob: str(v.blob)
  };
}

const toRow = (r: any): Row => ({
  kind: r.kind,
  id: r.id,
  rev: r.rev,
  seq: r.seq,
  stamp: r.stamp,
  deleted: r.deleted === 1,
  blob: r.blob
});

async function claim(req: Request, db: D1Database): Promise<Response> {
  const hash = await sha256Hex(str((await body(req)).token));
  await db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('auth', ?)").bind(hash).run();
  const stored = await db.prepare("SELECT value FROM meta WHERE key = 'auth'").first<{ value: string }>();
  return new Response(null, { status: stored?.value === hash ? 204 : 401 });
}

async function authorized(req: Request, db: D1Database): Promise<boolean> {
  const m = /^Bearer (.+)$/.exec(req.headers.get('Authorization') ?? '');
  if (!m) return false;
  const stored = await db.prepare("SELECT value FROM meta WHERE key = 'auth'").first<{ value: string }>();
  return !!stored && stored.value === (await sha256Hex(m[1]));
}

async function pull(url: URL, db: D1Database): Promise<Response> {
  const since = Number(url.searchParams.get('since') ?? 0);
  const asked = Number(url.searchParams.get('limit') ?? DEFAULT_LIMIT);
  if (!Number.isFinite(since) || !Number.isFinite(asked)) throw bad();
  const limit = Math.min(Math.max(Math.floor(asked), 1), DEFAULT_LIMIT);
  const { results } = await db
    .prepare('SELECT * FROM items WHERE seq > ? ORDER BY seq LIMIT ?')
    .bind(since, limit + 1)
    .all();
  const more = results.length > limit;
  const items = results.slice(0, limit).map(toRow);
  return json({ items, cursor: items.length ? items[items.length - 1].seq : since, more });
}

// The swap succeeds only if the row is absent (whatever baseRev: nothing to conflict with), or the row's
// rev equals baseRev and it is not a tombstone (deletes are final). The same
// condition guards the seq bump and the write, so they commit together or not at all.
const COND = `(NOT EXISTS (SELECT 1 FROM items WHERE kind = ?1 AND id = ?2)
  OR EXISTS (SELECT 1 FROM items WHERE kind = ?1 AND id = ?2 AND rev = ?3 AND deleted = 0))`;

/** The statements for one item: bump seq and write, then read back the row as it now is. */
function pushStatements(db: D1Database, p: Push): D1PreparedStatement[] {
  return [
    db
      .prepare(`UPDATE meta SET value = value + 1 WHERE key = 'seq' AND ${COND}`)
      .bind(p.kind, p.id, p.baseRev),
    db
      .prepare(
        `INSERT INTO items (kind, id, rev, seq, stamp, deleted, blob)
         SELECT ?1, ?2, CASE WHEN EXISTS (SELECT 1 FROM items WHERE kind = ?1 AND id = ?2) THEN ?3 + 1 ELSE 1 END, CAST(value AS INTEGER), ?4, ?5, ?6 FROM meta
         WHERE key = 'seq' AND ${COND}
         ON CONFLICT (kind, id) DO UPDATE SET
           rev = excluded.rev, seq = excluded.seq, stamp = excluded.stamp,
           deleted = excluded.deleted, blob = excluded.blob`
      )
      .bind(p.kind, p.id, p.baseRev, p.stamp, p.deleted ? 1 : 0, p.blob),
    db.prepare('SELECT * FROM items WHERE kind = ? AND id = ?').bind(p.kind, p.id)
  ];
}

// D1 rows top out at 2 MB; the rest of a row is small.
const MAX_BLOB = 1_900_000;

// The whole push is one batch: one query against the per-request limit (50 on the Free plan),
// however many items it carries. An item too large for a row is answered on its own.
async function pushItems(req: Request, db: D1Database): Promise<Response> {
  const b = await body(req);
  if (!Array.isArray(b.items)) throw bad();
  const items: Push[] = b.items.map(parsePush);
  const fits = items.filter((p) => p.blob.length <= MAX_BLOB);
  const out = fits.length ? await db.batch(fits.flatMap((p) => pushStatements(db, p))) : [];
  let i = 0;
  const results = items.map((p) => {
    if (p.blob.length > MAX_BLOB) return { ok: false as const, error: 'too-large' as const };
    const [bump, , read] = out.slice(3 * i, 3 * i + 3);
    i++;
    const row = toRow(read.results[0]);
    return bump.meta.changes === 1
      ? { ok: true as const, rev: row.rev, seq: row.seq }
      : { ok: false as const, row };
  });
  return json({ results });
}

// One batch, whatever it carries: the inserts, then one prune for every note they touch.
// A version too large for a row is left out (the device keeps it).
async function putVersions(req: Request, db: D1Database): Promise<Response> {
  const b = await body(req);
  if (!Array.isArray(b.versions)) throw bad();
  const versions: VersionIn[] = b.versions.map(parseVersion).filter((v: VersionIn) => v.blob.length <= MAX_BLOB);
  if (versions.length) {
    const noteIds = JSON.stringify([...new Set(versions.map((v) => v.noteId))]);
    await db.batch([
      ...versions.map((v) =>
        db
          .prepare('INSERT OR IGNORE INTO versions (id, note_id, created_at, kind, dismissed, blob) VALUES (?, ?, ?, ?, 0, ?)')
          .bind(v.id, v.noteId, v.createdAt, v.kind, v.blob)
      ),
      db
        .prepare(
          `DELETE FROM versions WHERE note_id IN (SELECT value FROM json_each(?1))
             AND created_at < ?2
             AND NOT (kind = 'conflict' AND dismissed = 0)
             AND id NOT IN (SELECT o.id FROM versions o WHERE o.note_id = versions.note_id
                            ORDER BY o.created_at DESC LIMIT ?3)`
        )
        .bind(noteIds, Date.now() - 30 * DAY, KEEP_NEWEST)
    ]);
  }
  return new Response(null, { status: 204 });
}

async function listVersions(url: URL, db: D1Database): Promise<Response> {
  const noteId = str(url.searchParams.get('note'));
  const { results } = await db
    .prepare('SELECT * FROM versions WHERE note_id = ? ORDER BY created_at DESC')
    .bind(noteId)
    .all<any>();
  return json({
    versions: results.map((r) => ({
      id: r.id,
      noteId: r.note_id,
      createdAt: r.created_at,
      kind: r.kind,
      blob: r.blob,
      dismissed: r.dismissed === 1
    }))
  });
}

async function dismiss(req: Request, db: D1Database): Promise<Response> {
  const id = str((await body(req)).id);
  await db.prepare('UPDATE versions SET dismissed = 1 WHERE id = ?').bind(id).run();
  return new Response(null, { status: 204 });
}

// Images: sealed bytes, by the id a note refers to them with.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE_PATH = /^\/v1\/images\/([^/]*)$/;

async function image(req: Request, id: string, images: R2Bucket): Promise<Response> {
  if (!UUID.test(id)) throw bad();
  if (req.method === 'PUT') {
    await images.put(id, await cappedBody(req));
    return new Response(null, { status: 204 });
  }
  if (req.method !== 'GET') return new Response(null, { status: 404 });
  const obj = await images.get(id);
  if (!obj) return new Response(null, { status: 404 });
  return new Response(obj.body, { headers: { 'Content-Type': 'application/octet-stream' } });
}

async function route(req: Request, env: Env): Promise<Response> {
  const db = env.DB;
  const url = new URL(req.url);
  const key = `${req.method} ${url.pathname}`;
  if (key === 'POST /v1/claim') return claim(req, db);
  if (!(await authorized(req, db))) return new Response(null, { status: 401 });
  if (key === 'POST /v1/claude/disconnect') {
    await dropPairCode(db);
    return disconnect(env.OAUTH_PROVIDER!);
  }
  if (key === 'POST /v1/claude/wipe') {
    // Claude loses access first, then what it could read goes
    await dropPairCode(db);
    await disconnect(env.OAUTH_PROVIDER!);
    await wipe(db, env.IMAGES);
    return new Response(null, { status: 204 });
  }
  if (url.pathname.startsWith('/v1/claude/')) {
    const res = await claudeRoute(req, url, db, env.IMAGES);
    if (res) return res;
  }
  const img = IMAGE_PATH.exec(url.pathname);
  if (img) return image(req, img[1], env.IMAGES);
  switch (key) {
    case 'GET /v1/pull':
      return pull(url, db);
    case 'POST /v1/push':
      return pushItems(req, db);
    case 'POST /v1/versions':
      return putVersions(req, db);
    case 'GET /v1/versions':
      return listVersions(url, db);
    case 'POST /v1/versions/dismiss':
      return dismiss(req, db);
  }
  return new Response(null, { status: 404 });
}

const syncServer = {
  async fetch(req: Request, env: Env): Promise<Response> {
    let res: Response;
    if (req.method === 'OPTIONS') res = new Response(null, { status: 204 });
    else {
      try {
        res = await route(req, env);
      } catch (e) {
        if (e instanceof HttpError) res = new Response(null, { status: e.status });
        else {
          console.error(e);
          res = new Response(null, { status: 500 });
        }
      }
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
    return out;
  }
};

const HOUR = 3600;

// The sign-in page sits outside the sync API: no CORS, its own error handling.
const defaultHandler = {
  fetch: (req: Request, env: Env) =>
    new URL(req.url).pathname === '/authorize' ? authorize(req, env.OAUTH_PROVIDER!, env.DB) : syncServer.fetch(req, env)
};

const provider = new OAuthProvider({
  apiRoute: '/mcp',
  apiHandler: mcpHandler,
  defaultHandler,
  authorizeEndpoint: '/authorize',
  tokenEndpoint: '/token',
  clientRegistrationEndpoint: '/register',
  clientIdMetadataDocumentEnabled: true, // newer clients name themselves by URL instead of registering
  accessTokenTTL: HOUR,
  refreshTokenTTL: undefined, // until Disconnect revokes it
  resourceMetadata: { resource: (boundEnv as unknown as { MCP_RESOURCE: string }).MCP_RESOURCE }
});

// ctx is optional so tests can call the Worker directly, as before; only /mcp uses it.
export default {
  fetch: (req: Request, env: Env, ctx?: ExecutionContext) => provider.fetch(req, env, ctx as ExecutionContext)
};
