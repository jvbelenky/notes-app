import { SELF, env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import worker from '../src/index';

const A = 'aa'.repeat(32);
const B = 'bb'.repeat(32);
const DAY = 86_400_000;

function call(method: string, path: string, token: string | null, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return SELF.fetch(`https://x.test${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}
const claim = (t: string) => call('POST', '/v1/claim', null, { token: t });
const push = async (items: unknown[], t = A) =>
  (await (await call('POST', '/v1/push', t, { items })).json()) as { results: any[] };
const pull = async (q = 'since=0', t = A) =>
  (await (await call('GET', `/v1/pull?${q}`, t)).json()) as { items: any[]; cursor: number; more: boolean };
const note = (id: string, baseRev: number, extra: object = {}) => ({
  kind: 'note', id, baseRev, stamp: 1, deleted: false, blob: 'x', ...extra
});
const version = (id: string, createdAt: number, kind = 'auto') => ({
  id, noteId: 'n1', createdAt, kind, blob: 'v'
});
const listVersions = async () =>
  ((await (await call('GET', '/v1/versions?note=n1', A)).json()) as { versions: any[] }).versions;

/** Calls the worker with a DB that counts queries as D1 does: a statement run alone is one, a batch is one. */
async function counted(path: string, body: unknown) {
  let queries = 0;
  const wrap = (s: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(s, {
      get(t, k) {
        const v = Reflect.get(t, k);
        if (k === 'bind') return (...a: unknown[]) => wrap(v.apply(t, a));
        if (['first', 'run', 'all', 'raw'].includes(k as string)) {
          return (...a: unknown[]) => (queries++, v.apply(t, a));
        }
        return typeof v === 'function' ? v.bind(t) : v;
      }
    });
  const db = new Proxy(env.DB, {
    get(t, k) {
      if (k === 'prepare') return (q: string) => wrap(t.prepare(q));
      if (k === 'batch') return (b: D1PreparedStatement[]) => (queries++, t.batch(b));
      const v = Reflect.get(t, k);
      return typeof v === 'function' ? v.bind(t) : v;
    }
  });
  const res = await worker.fetch(
    new Request(`https://x.test${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${A}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }),
    { DB: db, IMAGES: env.IMAGES }
  );
  return { res, queries };
}

describe('api', () => {
  it('claim is first-come', async () => {
    expect((await claim(A)).status).toBe(204);
    expect((await claim(A)).status).toBe(204);
    expect((await claim(B)).status).toBe(401);
    expect((await call('GET', '/v1/pull?since=0', B)).status).toBe(401);
    expect((await call('GET', '/v1/pull?since=0', null)).status).toBe(401);
  });

  it('answers CORS preflight and adds CORS headers', async () => {
    const pre = await call('OPTIONS', '/v1/push', null);
    expect(pre.status).toBe(204);
    expect(pre.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(pre.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
    const res = await call('GET', '/v1/pull?since=0', null);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it('rejects bad input with 400', async () => {
    await claim(A);
    expect((await call('POST', '/v1/push', A, { items: [{ kind: 'bogus', id: 'x' }] })).status).toBe(400);
    expect((await call('POST', '/v1/push', A, {})).status).toBe(400);
  });

  it('push new then pull', async () => {
    await claim(A);
    const { results } = await push([note('n1', 0)]);
    expect(results[0]).toMatchObject({ ok: true, rev: 1 });
    const p = await pull();
    expect(p.items).toHaveLength(1);
    expect(p.items[0]).toMatchObject({ kind: 'note', id: 'n1', rev: 1, deleted: false, blob: 'x', stamp: 1 });
    expect(p.cursor).toBe(p.items[0].seq);
    expect(p.more).toBe(false);
  });

  it('stale base rev is refused with the current row', async () => {
    await claim(A);
    await push([note('n1', 0)]);
    const stale = (await push([note('n1', 0)])).results[0];
    expect(stale.ok).toBe(false);
    expect(stale.row.rev).toBe(1);
    expect((await push([note('n1', 1)])).results[0]).toMatchObject({ ok: true, rev: 2 });
  });

  it('missing row accepts any baseRev', async () => {
    await claim(A);
    expect((await push([note('n1', 7)])).results[0]).toMatchObject({ ok: true, rev: 1 });
  });

  it('negative or fractional baseRev is 400', async () => {
    await claim(A);
    for (const baseRev of [-1, 1.5]) {
      expect((await call('POST', '/v1/push', A, { items: [note('n1', baseRev)] })).status).toBe(400);
    }
  });

  it('a re-push moves the item to a higher seq', async () => {
    await claim(A);
    await push([note('n1', 0)]);
    const cursor = (await pull()).cursor;
    await push([note('n1', 1)]);
    const p = await pull(`since=${cursor}`);
    expect(p.items).toHaveLength(1);
    expect(p.items[0]).toMatchObject({ id: 'n1', rev: 2 });
  });

  it('pull pages by cursor', async () => {
    await claim(A);
    await push([note('a', 0), note('b', 0), note('c', 0)]);
    const p1 = await pull('since=0&limit=2');
    expect(p1.items).toHaveLength(2);
    expect(p1.more).toBe(true);
    const p2 = await pull(`since=${p1.cursor}&limit=2`);
    expect(p2.items).toHaveLength(1);
    expect(p2.more).toBe(false);
  });

  it('tombstone keeps its sealed blob, and deletes are final', async () => {
    await claim(A);
    await push([note('n1', 0)]);
    const del = (await push([note('n1', 1, { deleted: true, blob: 'sealed-delete' })])).results[0];
    expect(del).toMatchObject({ ok: true, rev: 2 });
    const row = (await pull()).items[0];
    expect(row).toMatchObject({ deleted: true, blob: 'sealed-delete' });
    const back = (await push([note('n1', row.rev)])).results[0];
    expect(back.ok).toBe(false);
    expect(back.row.deleted).toBe(true);
  });

  it('a 60-item push is answered whole, within the Free plan\'s 50 queries', async () => {
    await claim(A);
    const items = Array.from({ length: 60 }, (_, i) => note(`n${i}`, 0));
    const { res, queries } = await counted('/v1/push', { items });
    expect(res.status).toBe(200);
    expect(queries).toBeLessThanOrEqual(50);
    const { results } = (await res.json()) as { results: any[] };
    expect(results).toHaveLength(60);
    expect(results.every((r) => r.ok && r.rev === 1)).toBe(true);
    expect(new Set(results.map((r) => r.seq)).size).toBe(60);
    // again, all refused with their rows
    const again = (await push(items)).results;
    expect(again.every((r) => !r.ok && r.row.rev === 1)).toBe(true);
    expect((await pull('since=0&limit=500')).items).toHaveLength(60);
  });

  it('an item too large for a row is answered too-large; the rest go in', async () => {
    await claim(A);
    const big = note('big', 0, { blob: 'x'.repeat(2_000_001) });
    const { results } = await push([note('a', 0), big, note('b', 0)]);
    expect(results[0]).toMatchObject({ ok: true, rev: 1 });
    expect(results[1]).toEqual({ ok: false, error: 'too-large' });
    expect(results[2]).toMatchObject({ ok: true, rev: 1 });
    expect((await pull()).items.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('versions prune', async () => {
    await claim(A);
    const old = Date.now() - 60 * DAY;
    const versions = Array.from({ length: 60 }, (_, i) => version(`a${i}`, old + i));
    versions.push(version('c1', old - 1000, 'conflict'));
    expect((await call('POST', '/v1/versions', A, { versions })).status).toBe(204);
    let list = await listVersions();
    expect(list).toHaveLength(51);
    expect(list.filter((v) => v.kind === 'auto')).toHaveLength(50);
    expect(list.find((v) => v.id === 'c1')).toMatchObject({ dismissed: false, noteId: 'n1' });
    expect(list[0].createdAt).toBeGreaterThanOrEqual(list[1].createdAt);

    expect((await call('POST', '/v1/versions/dismiss', A, { id: 'c1' })).status).toBe(204);
    await call('POST', '/v1/versions', A, { versions: [version('a60', old + 100)] });
    list = await listVersions();
    expect(list).toHaveLength(50);
    expect(list.find((v) => v.id === 'c1')).toBeUndefined();
  });

  it('versions within 30 days are all kept', async () => {
    await claim(A);
    const recent = Date.now() - DAY;
    const versions = Array.from({ length: 60 }, (_, i) => version(`r${i}`, recent + i));
    await call('POST', '/v1/versions', A, { versions });
    expect(await listVersions()).toHaveLength(60);
  });

  it('versions of 60 notes go in within the Free plan\'s 50 queries, each note pruned', async () => {
    await claim(A);
    const old = Date.now() - 60 * DAY;
    const versions = Array.from({ length: 60 }, (_, n) =>
      Array.from({ length: 52 }, (_, i) => ({ ...version(`n${n}v${i}`, old + i), noteId: `n${n}` }))
    ).flat();
    // stored first, so the request under test carries one new version per note
    for (let i = 0; i < versions.length; i += 500)
      await call('POST', '/v1/versions', A, { versions: versions.slice(i, i + 500) });
    const fresh = Array.from({ length: 60 }, (_, n) => ({ ...version(`n${n}new`, old + 100), noteId: `n${n}` }));
    const { res, queries } = await counted('/v1/versions', { versions: fresh });
    expect(res.status).toBe(204);
    expect(queries).toBeLessThanOrEqual(50);
    const of = async (n: string) =>
      ((await (await call('GET', `/v1/versions?note=${n}`, A)).json()) as { versions: any[] }).versions;
    for (const n of ['n0', 'n59']) {
      const list = await of(n);
      expect(list).toHaveLength(50);
      expect(list[0].id).toBe(`${n}new`);
    }
  });

  it('a version too large for a row is left out; the rest go in', async () => {
    await claim(A);
    const big = { ...version('big', Date.now()), blob: 'v'.repeat(2_000_001) };
    const res = await call('POST', '/v1/versions', A, {
      versions: [version('a', Date.now()), big, version('b', Date.now())]
    });
    expect(res.status).toBe(204);
    expect((await listVersions()).map((v) => v.id).sort()).toEqual(['a', 'b']);
  });

  describe('images', () => {
    const ID = '0b6f5c1e-3c1a-4c55-9d2e-8f4a1b2c3d4e';
    const put = (id: string, body: BodyInit, t: string | null = A) =>
      SELF.fetch(`https://x.test/v1/images/${id}`, {
        method: 'PUT',
        headers: t ? { Authorization: `Bearer ${t}` } : {},
        body
      });

    it('image round trip', async () => {
      await claim(A);
      const bytes = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);
      expect((await put(ID, bytes)).status).toBe(204);
      expect((await put(ID, bytes)).status).toBe(204);
      const res = await call('GET', `/v1/images/${ID}`, A);
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    });

    it('image needs auth', async () => {
      await claim(A);
      expect((await put(ID, new Uint8Array(4), null)).status).toBe(401);
      expect((await put(ID, new Uint8Array(4), B)).status).toBe(401);
      expect((await call('GET', `/v1/images/${ID}`, null)).status).toBe(401);
    });

    it('bad id', async () => {
      await claim(A);
      for (const id of ['x', 'img:' + ID, ID + '0', '..%2F' + ID, '%E0%A4%A'])
        expect((await put(id, new Uint8Array(4))).status).toBe(400);
      expect((await call('GET', '/v1/images/x', A)).status).toBe(400);
    });

    it('too large', async () => {
      await claim(A);
      expect((await put(ID, new Uint8Array(12 * 1024 * 1024 + 1))).status).toBe(413);
      // no Content-Length: the stream itself is capped
      const chunk = new Uint8Array(1024 * 1024);
      let sent = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(c) {
          if (sent++ < 13) c.enqueue(chunk);
          else c.close();
        }
      });
      const req = new Request(`https://x.test/v1/images/${ID}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${A}` },
        body: stream
      });
      expect(req.headers.get('Content-Length')).toBe(null);
      expect((await worker.fetch(req, env)).status).toBe(413);
      expect(sent).toBeLessThan(14);
      const missing = await call('GET', `/v1/images/${ID}`, A);
      expect(missing.status).toBe(404);
    });

    it('missing', async () => {
      await claim(A);
      expect((await call('GET', `/v1/images/${ID}`, A)).status).toBe(404);
    });

    it('preflight allows a PUT', async () => {
      const pre = await call('OPTIONS', `/v1/images/${ID}`, null);
      expect(pre.headers.get('Access-Control-Allow-Methods')).toContain('PUT');
    });
  });
});
