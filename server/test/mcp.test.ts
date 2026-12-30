import { SELF, env } from 'cloudflare:test';
import { afterEach, describe, expect, it } from 'vitest';
import { enqueue, setNow, takePairCode } from '../src/claude';
import { authQuery, exchange, mintToken, openSignIn, register, submitCode } from './oauth';

const A = 'aa'.repeat(32);
const BASE = 'https://x.test';
const fetch = (url: string, init?: RequestInit) => SELF.fetch(url, init);

function call(method: string, path: string, token: string | null, body?: unknown, headers: Record<string, string> = {}) {
  const h: Record<string, string> = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (body !== undefined && !(body instanceof Uint8Array)) h['Content-Type'] = 'application/json';
  return SELF.fetch(`${BASE}${path}`, {
    method,
    headers: h,
    body: body === undefined ? undefined : body instanceof Uint8Array ? (body as BodyInit) : JSON.stringify(body)
  });
}
const setup = () => call('POST', '/v1/claim', null, { token: A });
const putCopy = (id: string, extra: object = {}) =>
  call('PUT', `/v1/claude/notes/${id}`, A, { kind: 'plain', title: `title ${id}`, body: 'hello', tags: ['home/garden'], images: [], ...extra });

let rpcId = 0;
/** One JSON-RPC request to /mcp; the raw response. */
function rpc(token: string | null, method: string, params: unknown = {}) {
  const h: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'MCP-Protocol-Version': '2025-06-18'
  };
  if (token) h.Authorization = `Bearer ${token}`;
  return SELF.fetch(`${BASE}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
}
async function message(res: Response): Promise<any> {
  const text = await res.text();
  if (!(res.headers.get('Content-Type') ?? '').includes('text/event-stream')) return JSON.parse(text);
  const data = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim());
  return JSON.parse(data[data.length - 1]);
}
/** A tools/call; the tool's result (content, isError). */
async function tool(token: string, name: string, args: object = {}): Promise<{ content: any[]; isError?: boolean }> {
  const res = await rpc(token, 'tools/call', { name, arguments: args });
  expect(res.status).toBe(200);
  const m = await message(res);
  if (m.error) return { content: [{ type: 'text', text: m.error.message }], isError: true };
  return m.result;
}
const signIn = async () => (await mintToken(fetch, BASE, A)).accessToken;
const waitingIds = async (token: string) =>
  (JSON.parse((await tool(token, 'list_waiting')).content[0].text) as { id: string }[]).map((n) => n.id);

const pairCode = async () => ((await (await call('POST', '/v1/claude/pair', A)).json()) as { code: string }).code;

afterEach(() => setNow(() => Date.now()));

describe('mcp', () => {
  it('tokens stay in their lane', async () => {
    await setup();
    const access = await signIn();
    expect((await call('GET', '/v1/pull?since=0', access)).status).toBe(401);
    expect((await call('POST', '/v1/claude/pair', access)).status).toBe(401);
    expect((await rpc(A, 'tools/list')).status).toBe(401);
    expect((await rpc(null, 'tools/list')).status).toBe(401);
    const list = await message(await rpc(access, 'tools/list'));
    expect(list.result.tools.map((t: any) => t.name).sort()).toEqual(
      ['finish', 'list_waiting', 'read_note', 'reply', 'save_note', 'snooze']
    );
  });

  it('sign-in needs a fresh code', async () => {
    await setup();
    const p = await openSignIn(fetch, BASE, await register(fetch, BASE));
    const wrong = await submitCode(fetch, BASE, p, 'WRONGCODE');
    expect(wrong.status).toBe(401);
    const page = await wrong.text();
    expect(page).toContain('name="code"');
    expect(page).toContain(`value="${p.handle}"`);

    const { code } = (await (await call('POST', '/v1/claude/pair', A)).json()) as { code: string };
    const ok = await submitCode(fetch, BASE, p, code);
    expect(ok.status).toBe(302);
    const loc = new URL(ok.headers.get('Location')!);
    expect(`${loc.origin}${loc.pathname}`).toBe('https://claude.ai/api/mcp/auth_callback');
    expect(loc.searchParams.get('code')).toBeTruthy();
    expect(loc.searchParams.get('state')).toBe('st');

    const again = await openSignIn(fetch, BASE, p.clientId);
    expect((await submitCode(fetch, BASE, again, code)).status).toBe(401);
  });

  it('only claude may sign in', async () => {
    await setup();
    const evil = await register(fetch, BASE, 'https://evil.example/cb');
    const { query } = await authQuery(BASE, evil, 'https://evil.example/cb');
    const get = await SELF.fetch(`${BASE}/authorize?${query}`, { redirect: 'manual' });
    expect(get.status).toBe(400);
    expect(get.headers.get('Location')).toBeNull();
    expect(get.headers.get('Set-Cookie')).toBeNull();
    const code = await pairCode();
    const post = await SELF.fetch(`${BASE}/authorize?${query}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ handle: 'x', code })
    });
    expect(post.status).toBe(400);
    expect(post.headers.get('Location')).toBeNull();
    expect(await takePairCode(env.DB, code)).toBe(true); // refused before the code was spent

    for (const redirect of ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback', 'http://localhost:33418/callback', 'http://127.0.0.1:5555/cb']) {
      const p = await openSignIn(fetch, BASE, await register(fetch, BASE, redirect), redirect);
      const ok = await submitCode(fetch, BASE, p, await pairCode());
      expect(ok.status, redirect).toBe(302);
      const loc = new URL(ok.headers.get('Location')!);
      expect(`${loc.origin}${loc.pathname}`).toBe(redirect);
      const tokens = await exchange(fetch, BASE, p, loc.searchParams.get('code')!);
      expect((await rpc(tokens.accessToken, 'tools/list')).status).toBe(200);
    }
  });

  it('an expired pairing code is refused', async () => {
    await setup();
    let t = 7_000_000;
    setNow(() => t);
    const p = await openSignIn(fetch, BASE, await register(fetch, BASE));
    const code = await pairCode();
    t += 10 * 60_000 + 1;
    const res = await submitCode(fetch, BASE, p, code);
    expect(res.status).toBe(401);
    expect(res.headers.get('Location')).toBeNull();
  });

  it('list_waiting hides queued finishes', async () => {
    await setup();
    await putCopy('n1');
    await putCopy('n2');
    const access = await signIn();
    expect((await waitingIds(access)).sort()).toEqual(['n1', 'n2']);
    const listed = JSON.parse((await tool(access, 'list_waiting')).content[0].text);
    expect(listed.find((n: any) => n.id === 'n2')).toMatchObject({ title: 'title n2', kind: 'plain', tags: ['home/garden'] });
    expect(typeof listed[0].updatedAt).toBe('number');

    const done = await tool(access, 'finish', { id: 'n1' });
    expect(done.isError).toBeFalsy();
    expect(await waitingIds(access)).toEqual(['n2']);
    expect((await tool(access, 'reply', { id: 'n1', text: 'late' })).isError).toBe(true);
    await enqueue(env.DB, { kind: 'snooze', noteId: 'n2', payload: { until: '2027-01-05' } });
    expect(await waitingIds(access)).toEqual([]);
  });

  it('read_note shows queued replies and images', async () => {
    await setup();
    const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    await putCopy('n1', { kind: 'rich', body: 'Look at ![](0.png)', images: ['0.png'] });
    await call('PUT', '/v1/claude/images/n1/0.png', A, bytes, { 'Content-Type': 'image/png' });
    const access = await signIn();
    expect((await tool(access, 'reply', { id: 'n1', text: 'hi' })).isError).toBeFalsy();
    const read = await tool(access, 'read_note', { id: 'n1' });
    expect(read.isError).toBeFalsy();
    const [text, ...images] = read.content;
    expect(text.type).toBe('text');
    expect(text.text).toContain('title n1');
    expect(text.text).toContain('rich');
    expect(text.text).toContain('home/garden');
    expect(text.text).toContain('Look at ![](0.png)');
    expect(text.text.trimEnd().endsWith('Claude: hi')).toBe(true);
    expect(images).toHaveLength(2);
    expect(images[0]).toEqual({ type: 'text', text: 'image 0' });
    expect(images[1]).toMatchObject({ type: 'image', mimeType: 'image/png' });
    expect(Uint8Array.from(atob(images[1].data), (c) => c.charCodeAt(0))).toEqual(bytes);

    const unknown = await tool(access, 'read_note', { id: 'nope' });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0].text).toContain('not waiting');
  });

  it('read_note labels each picture and says which are not available', async () => {
    await setup();
    const bytes = new Uint8Array([255, 216, 255, 1]);
    // image 2 never reached the server (not on the sending device); image 3 is gone from storage
    await putCopy('n1', { kind: 'rich', body: '[image 1] [image 2] [image 3] [image 4]', images: ['1.jpg', '3.jpg', '4.jpg'] });
    await call('PUT', '/v1/claude/images/n1/1.jpg', A, bytes, { 'Content-Type': 'image/jpeg' });
    await call('PUT', '/v1/claude/images/n1/4.jpg', A, bytes, { 'Content-Type': 'image/jpeg' });
    const access = await signIn();
    const [, ...rest] = (await tool(access, 'read_note', { id: 'n1' })).content;
    expect(rest.map((c: any) => (c.type === 'text' ? c.text : c.type))).toEqual([
      'image 1',
      'image',
      'image 3: not available',
      'image 4',
      'image',
      'image 2: not available'
    ]);
  });

  it('each tool enqueues one item', async () => {
    await setup();
    await putCopy('n1');
    await putCopy('n2');
    const access = await signIn();
    for (const [name, args] of [
      ['reply', { id: 'n1', text: 'r' }],
      ['snooze', { id: 'n1', until: '2027-02-28', reply: 'later' }],
      ['finish', { id: 'n2', reply: 'done' }],
      ['save_note', { title: 'T', body: 'B' }]
    ] as const) {
      const r = await tool(access, name, args);
      expect(r.isError, name).toBeFalsy();
      expect(r.content[0].text.length).toBeGreaterThan(0);
    }
    const { items } = (await (await call('POST', '/v1/claude/inbox/claim', A, { device: 'd' })).json()) as { items: any[] };
    expect(items.map((i) => [i.kind, i.noteId, i.payload])).toEqual([
      ['reply', 'n1', { text: 'r' }],
      ['snooze', 'n1', { until: '2027-02-28', text: 'later' }],
      ['finish', 'n2', { text: 'done' }],
      ['create', null, { title: 'T', body: 'B' }]
    ]);
  });

  it('validates tool inputs', async () => {
    await setup();
    await putCopy('n1');
    const access = await signIn();
    for (const until of ['2027-02-30', '2027-2-3', 'tomorrow', '2027-13-01']) {
      expect((await tool(access, 'snooze', { id: 'n1', until })).isError, until).toBe(true);
    }
    expect((await tool(access, 'save_note', { title: 'x'.repeat(501), body: '' })).isError).toBe(true);
    expect((await tool(access, 'save_note', { title: 'x'.repeat(500), body: 'y'.repeat(100_000) })).isError).toBeFalsy();
    expect((await tool(access, 'save_note', { title: 't', body: 'y'.repeat(100_001) })).isError).toBe(true);
    expect((await tool(access, 'reply', { id: 'n1', text: 'y'.repeat(100_001) })).isError).toBe(true);
    expect((await tool(access, 'reply', { id: 'n1', text: '' })).isError).toBe(true);
    const { items } = (await (await call('POST', '/v1/claude/inbox/claim', A, { device: 'd' })).json()) as { items: any[] };
    expect(items).toHaveLength(1);
  });

  it('disconnect revokes', async () => {
    await setup();
    const tokens = await mintToken(fetch, BASE, A);
    expect((await rpc(tokens.accessToken, 'tools/list')).status).toBe(200);
    expect((await call('POST', '/v1/claude/disconnect', tokens.accessToken)).status).toBe(401);
    expect((await call('POST', '/v1/claude/disconnect', A)).status).toBe(204);
    expect((await rpc(tokens.accessToken, 'tools/list')).status).toBe(401);
    const refresh = await SELF.fetch(`${BASE}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken, client_id: tokens.clientId })
    });
    expect(refresh.status).toBe(400);
  });

  it('a code issued before Disconnect is refused afterwards', async () => {
    await setup();
    const p = await openSignIn(fetch, BASE, await register(fetch, BASE));
    const { code } = (await (await call('POST', '/v1/claude/pair', A)).json()) as { code: string };
    expect((await call('POST', '/v1/claude/disconnect', A)).status).toBe(204);
    expect((await submitCode(fetch, BASE, p, code)).status).toBe(401);
  });

  it('tokens: access one hour, refresh without expiry', async () => {
    await setup();
    const res = await SELF.fetch(`${BASE}/.well-known/oauth-authorization-server`);
    expect(res.status).toBe(200);
    const tokens = await mintToken(fetch, BASE, A);
    const grants = await env.OAUTH_KV.list({ prefix: 'grant:owner:' });
    expect(grants.keys).toHaveLength(1);
    expect(grants.keys[0].expiration).toBeUndefined();
    const refresh = await SELF.fetch(`${BASE}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken, client_id: tokens.clientId })
    });
    expect(refresh.status).toBe(200);
    expect(((await refresh.json()) as { expires_in: number }).expires_in).toBe(3600);
  });
});
