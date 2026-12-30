import { SELF, env } from 'cloudflare:test';
import { afterEach, describe, expect, it } from 'vitest';
import { enqueue, listWaiting, setNow, takePairCode } from '../src/claude';
import { mintToken } from './oauth';

const A = 'aa'.repeat(32);
const MIN = 60_000;

function call(method: string, path: string, token: string | null, body?: unknown, headers: Record<string, string> = {}) {
  const h: Record<string, string> = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (body !== undefined && !(body instanceof Uint8Array)) h['Content-Type'] = 'application/json';
  return SELF.fetch(`https://x.test${path}`, {
    method,
    headers: h,
    body: body === undefined ? undefined : body instanceof Uint8Array ? (body as BodyInit) : JSON.stringify(body)
  });
}
const setup = () => call('POST', '/v1/claim', null, { token: A });
const copy = (extra: object = {}) => ({ kind: 'plain', title: 't', body: 'hello', tags: ['a'], images: [], ...extra });
const claimItems = async (device: string) =>
  ((await (await call('POST', '/v1/claude/inbox/claim', A, { device })).json()) as { items: any[] }).items;

afterEach(() => setNow(() => Date.now()));

describe('claude', () => {
  it('copies need the sync token', async () => {
    await setup();
    const routes: [string, string, unknown?][] = [
      ['PUT', '/v1/claude/notes/n1', copy()],
      ['DELETE', '/v1/claude/notes/n1'],
      ['PUT', '/v1/claude/images/n1/a.png', new Uint8Array([1])],
      ['POST', '/v1/claude/inbox/claim', { device: 'a' }],
      ['POST', '/v1/claude/inbox/ack', { ids: [] }],
      ['POST', '/v1/claude/pair'],
      ['POST', '/v1/claude/wipe']
    ];
    for (const [m, p, b] of routes) {
      expect((await call(m, p, null, b)).status, `${m} ${p}`).toBe(401);
      expect((await call(m, p, 'bb'.repeat(32), b)).status, `${m} ${p}`).toBe(401);
    }
  });

  it('put, list and delete a copy', async () => {
    await setup();
    expect((await call('PUT', '/v1/claude/notes/n1', A, copy({ images: ['a.png'] }))).status).toBe(204);
    expect(
      (await call('PUT', '/v1/claude/images/n1/a.png', A, new Uint8Array([1, 2, 3]), { 'Content-Type': 'image/png' })).status
    ).toBe(204);
    await env.IMAGES.put('claude/n2/keep.png', new Uint8Array([9]));
    const waiting = await listWaiting(env.DB);
    expect(waiting.map((n) => n.noteId)).toEqual(['n1']);
    expect(waiting[0]).toMatchObject({ kind: 'plain', title: 't', tags: ['a'], images: ['a.png'] });
    expect(await env.IMAGES.head('claude/n1/a.png')).not.toBeNull();

    await enqueue(env.DB, { kind: 'reply', noteId: 'n1', payload: { text: 'hi' } });
    expect((await call('DELETE', '/v1/claude/notes/n1', A)).status).toBe(204);
    expect(await listWaiting(env.DB)).toEqual([]);
    expect(await env.IMAGES.head('claude/n1/a.png')).toBeNull();
    expect(await env.IMAGES.head('claude/n2/keep.png')).not.toBeNull();
    expect(await claimItems('a')).toHaveLength(1); // the inbox survives
  });

  it('claim also names the notes with a copy up', async () => {
    await setup();
    const copies = async () =>
      ((await (await call('POST', '/v1/claude/inbox/claim', A, { device: 'a' })).json()) as { copies: string[] }).copies;
    expect(await copies()).toEqual([]);
    await call('PUT', '/v1/claude/notes/n2', A, copy());
    await call('PUT', '/v1/claude/notes/n1', A, copy());
    expect(await copies()).toEqual(['n1', 'n2']);
    await call('DELETE', '/v1/claude/notes/n2', A);
    expect(await copies()).toEqual(['n1']);
    await call('POST', '/v1/claude/wipe', A);
    expect(await copies()).toEqual([]);
  });

  it('caps bodies at 100 kB', async () => {
    await setup();
    const big = 'x'.repeat(100_001);
    expect((await call('PUT', '/v1/claude/notes/n1', A, copy({ body: 'x'.repeat(100_000) }))).status).toBe(204);
    expect((await call('PUT', '/v1/claude/notes/n1', A, copy({ body: big }))).status).toBe(413);
    await expect(enqueue(env.DB, { kind: 'reply', noteId: 'n1', payload: { text: big } })).rejects.toMatchObject({
      status: 413
    });
    const img = new Uint8Array(5 * 1024 * 1024 + 1);
    const res = await call('PUT', '/v1/claude/images/n1/a.jpg', A, img, { 'Content-Type': 'image/jpeg' });
    expect(res.status).toBe(413);
    const bad = await call('PUT', '/v1/claude/images/n1/a.gif', A, new Uint8Array([1]), { 'Content-Type': 'image/gif' });
    expect(bad.status).toBe(400);
  });

  it('claim leases items to one device', async () => {
    await setup();
    let t = 1_000_000;
    setNow(() => t);
    await enqueue(env.DB, { kind: 'reply', noteId: 'n1', payload: { text: 'one' } });
    t += 1;
    await enqueue(env.DB, { kind: 'finish', noteId: 'n1', payload: {} });
    const a = await claimItems('a');
    expect(a.map((i) => i.kind)).toEqual(['reply', 'finish']);
    expect(a[0]).toMatchObject({ noteId: 'n1', payload: { text: 'one' } });
    expect(await claimItems('b')).toEqual([]);
    expect((await claimItems('a')).length).toBe(2); // the owner may re-claim
    t += 5 * MIN + 10;
    expect((await claimItems('b')).length).toBe(2);
  });

  it('own leases do not crowd out newer items', async () => {
    await setup();
    let t = 2_000_000;
    setNow(() => t);
    for (let i = 0; i < 101; i++) {
      await enqueue(env.DB, { kind: 'reply', noteId: 'n1', payload: { text: String(i) } });
      t += 1;
    }
    expect(await claimItems('a')).toHaveLength(100);
    const again = await claimItems('a');
    expect(again).toHaveLength(101);
    expect(again[100].payload.text).toBe('100');
  });

  it('ack deletes', async () => {
    await setup();
    await enqueue(env.DB, { kind: 'create', noteId: null, payload: { title: 'x', body: 'y' } });
    const [item] = await claimItems('a');
    expect((await call('POST', '/v1/claude/inbox/ack', A, { ids: [item.id] })).status).toBe(204);
    setNow(() => Date.now() + 10 * MIN);
    expect(await claimItems('a')).toEqual([]);
    expect(await claimItems('b')).toEqual([]);
  });

  it('pair codes are single use and expire', async () => {
    await setup();
    let t = 5_000_000;
    setNow(() => t);
    const { code } = (await (await call('POST', '/v1/claude/pair', A)).json()) as { code: string };
    expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
    expect(await takePairCode(env.DB, 'WRONGCODE')).toBe(false);
    expect(await takePairCode(env.DB, code)).toBe(true);
    expect(await takePairCode(env.DB, code)).toBe(false);

    const second = (await (await call('POST', '/v1/claude/pair', A)).json()) as { code: string };
    const third = (await (await call('POST', '/v1/claude/pair', A)).json()) as { code: string };
    expect(await takePairCode(env.DB, second.code)).toBe(false); // replaced
    t += 10 * MIN + 1;
    expect(await takePairCode(env.DB, third.code)).toBe(false); // expired
  });

  it('wipe deletes copies, images, inbox and grants', async () => {
    await setup();
    const tokens = await mintToken((u, i) => SELF.fetch(u, i), 'https://x.test', A);
    await call('PUT', '/v1/claude/notes/n1', A, copy({ images: ['a.png'] }));
    await call('PUT', '/v1/claude/images/n1/a.png', A, new Uint8Array([1]), { 'Content-Type': 'image/png' });
    await env.IMAGES.put('claude/n2/b.png', new Uint8Array([2]));
    await env.IMAGES.put('not-claude', new Uint8Array([3]));
    await enqueue(env.DB, { kind: 'create', noteId: null, payload: { title: 't', body: 'b' } });
    await call('POST', '/v1/claude/pair', A);
    expect((await call('POST', '/v1/claude/wipe', tokens.accessToken)).status).toBe(401);
    expect((await call('POST', '/v1/claude/wipe', A)).status).toBe(204);
    expect(await listWaiting(env.DB)).toEqual([]);
    expect((await env.IMAGES.list({ prefix: 'claude/' })).objects).toEqual([]);
    expect(await env.IMAGES.head('not-claude')).not.toBeNull();
    expect(await claimItems('a')).toEqual([]);
    const mcp = await SELF.fetch('https://x.test/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokens.accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream'
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    });
    expect(mcp.status).toBe(401);
    // again: nothing left, still fine
    expect((await call('POST', '/v1/claude/wipe', A)).status).toBe(204);
  });
});
