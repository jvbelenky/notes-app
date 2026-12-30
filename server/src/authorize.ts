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

export async function authorize(req: Request, oauth: OAuthHelpers, db: D1Database): Promise<Response> {
  try {
    if (req.method === 'GET') {
      const consent = await oauth.beginConsent(await oauth.parseAuthRequest(req));
      return html(consent.handle, 200, consent.headers);
    }
    if (req.method !== 'POST') return new Response(null, { status: 405 });
    const form = await req.formData();
    const handle = String(form.get('handle') ?? '');
    const code = String(form.get('code') ?? '').trim().toUpperCase();
    if (!handle || !(await takePairCode(db, code))) return html(handle, 401);
    const approved = await oauth.approveConsent(req, handle);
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
    if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
    if (e instanceof AuthorizationError || e instanceof CimdFetchError) return new Response(null, { status: 400 });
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
