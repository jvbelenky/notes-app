// Claude's sign-in page: one field for the pairing code the app shows, one button.
// A correct code completes the OAuth grant; Disconnect (from the app) revokes every grant.
import { AuthorizationError, CimdFetchError, type OAuthHelpers } from '@cloudflare/workers-oauth-provider';
import { takePairCode } from './claude';

export const OWNER = 'owner';

const escape = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (handle: string) => `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Notes</title>
<form method="post">
<input type="hidden" name="handle" value="${escape(handle)}">
<input name="code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" required autofocus>
<button>Connect</button>
</form>`;

function html(handle: string, status: number, headers = new Headers()): Response {
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('Content-Security-Policy', "frame-ancestors 'none'");
  headers.set('X-Frame-Options', 'DENY');
  return new Response(page(handle), { status, headers });
}

// Only Claude may sign in: claude.ai / claude.com, or Claude Code on this computer (loopback, any port).
// Anything else is refused locally, never redirected, so a stray client can't collect a grant.
const CLAUDE_ORIGINS = new Set(['https://claude.ai', 'https://claude.com']);
const LOOPBACK = new Set(['localhost', '127.0.0.1']);
export function claudeRedirect(uri: string): boolean {
  try {
    const u = new URL(uri);
    return CLAUDE_ORIGINS.has(u.origin) || (u.protocol === 'http:' && LOOPBACK.has(u.hostname));
  } catch {
    return false;
  }
}
const refused = () => new Response(null, { status: 400 });

export async function authorize(req: Request, oauth: OAuthHelpers, db: D1Database): Promise<Response> {
  try {
    if (req.method !== 'GET' && req.method !== 'POST') return new Response(null, { status: 405 });
    // The form posts back to the same URL, so POST is checked the same way before the code is spent.
    const request = await oauth.parseAuthRequest(req);
    if (!claudeRedirect(request.redirectUri)) return refused();
    if (req.method === 'GET') {
      const consent = await oauth.beginConsent(request);
      return html(consent.handle, 200, consent.headers);
    }
    const form = await req.formData();
    const handle = String(form.get('handle') ?? '');
    const code = String(form.get('code') ?? '').trim().toUpperCase();
    if (!handle || !(await takePairCode(db, code))) return html(handle, 401);
    const approved = await oauth.approveConsent(req, handle);
    if (!claudeRedirect(approved.request.redirectUri)) return refused(); // the stored request is the one that counts
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: OWNER,
      metadata: {},
      scope: approved.request.scope,
      props: { userId: OWNER }
    });
    approved.headers.set('Location', redirectTo);
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (e) {
    if (e instanceof AuthorizationError && e.redirectTo && claudeRedirect(e.redirectTo)) return Response.redirect(e.redirectTo, 302);
    if (e instanceof AuthorizationError || e instanceof CimdFetchError) return refused();
    throw e;
  }
}

/** Revoke every grant Claude holds: its access and refresh tokens stop working. */
export async function disconnect(oauth: OAuthHelpers): Promise<Response> {
  const ids: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await oauth.listUserGrants(OWNER, { cursor });
    ids.push(...page.items.map((g) => g.id));
    cursor = page.cursor;
  } while (cursor);
  for (const id of ids) await oauth.revokeGrant(id, OWNER);
  return new Response(null, { status: 204 });
}
