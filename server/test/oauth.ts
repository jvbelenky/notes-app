// The whole OAuth sign-in a Claude client goes through, for tests: register → authorize with a
// pairing code → token with PKCE. Takes any fetch, so an e2e can point it at a running Worker.

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
export const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function pkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}

/** Dynamic client registration of a public client; returns its client_id. */
export async function register(fetch: Fetch, base: string, redirect = REDIRECT): Promise<string> {
  const res = await fetch(`${base}/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'test',
      redirect_uris: [redirect],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none'
    })
  });
  if (res.status !== 201) throw new Error(`register: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { client_id: string }).client_id;
}

export interface Pending {
  clientId: string;
  redirect: string;
  query: string;
  verifier: string;
  handle: string;
  cookie: string;
}

/** The authorize query a client sends, with a fresh PKCE pair. */
export async function authQuery(base: string, clientId: string, redirect = REDIRECT): Promise<{ query: string; verifier: string }> {
  const { verifier, challenge } = await pkce();
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirect,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'st',
    resource: `${base}/mcp`
  });
  return { query: q.toString(), verifier };
}

/** GET /authorize: the sign-in page's handle and the browser cookie it is bound to. */
export async function openSignIn(fetch: Fetch, base: string, clientId: string, redirect = REDIRECT): Promise<Pending> {
  const { query, verifier } = await authQuery(base, clientId, redirect);
  const res = await fetch(`${base}/authorize?${query}`, { redirect: 'manual' });
  const html = await res.text();
  if (res.status !== 200) throw new Error(`authorize: ${res.status} ${html}`);
  const handle = /name="handle" value="([^"]+)"/.exec(html)?.[1];
  const cookie = (res.headers.get('Set-Cookie') ?? '').split(';')[0];
  if (!handle || !cookie) throw new Error('authorize: no handle or cookie');
  return { clientId, redirect, query, verifier, handle, cookie };
}

/** POST /authorize (back to the page's own URL) with a pairing code; the raw response (302 with ?code= on success). */
export function submitCode(fetch: Fetch, base: string, p: Pending, code: string): Promise<Response> {
  return fetch(`${base}/authorize?${p.query}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: p.cookie },
    body: new URLSearchParams({ handle: p.handle, code })
  });
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  clientId: string;
}

/** POST /token: trade the authorization code for tokens. */
export async function exchange(fetch: Fetch, base: string, p: Pending, authCode: string): Promise<Tokens> {
  const res = await fetch(`${base}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: authCode,
      redirect_uri: p.redirect,
      client_id: p.clientId,
      code_verifier: p.verifier,
      resource: `${base}/mcp`
    })
  });
  if (res.status !== 200) throw new Error(`token: ${res.status} ${await res.text()}`);
  const t = (await res.json()) as { access_token: string; refresh_token: string };
  return { accessToken: t.access_token, refreshToken: t.refresh_token, clientId: p.clientId };
}

/** The full sign-in, as Claude does it, with a pairing code fetched with the sync token. */
export async function mintToken(fetch: Fetch, base: string, syncToken: string): Promise<Tokens> {
  const clientId = await register(fetch, base);
  const p = await openSignIn(fetch, base, clientId);
  const pair = await fetch(`${base}/v1/claude/pair`, { method: 'POST', headers: { Authorization: `Bearer ${syncToken}` } });
  if (pair.status !== 200) throw new Error(`pair: ${pair.status}`);
  const { code } = (await pair.json()) as { code: string };
  const res = await submitCode(fetch, base, p, code);
  const authCode = new URL(res.headers.get('Location') ?? '', base).searchParams.get('code');
  if (res.status !== 302 || !authCode) throw new Error(`sign-in: ${res.status}`);
  return exchange(fetch, base, p, authCode);
}
