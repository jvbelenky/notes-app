// Request and response helpers shared by the sync routes, the Claude routes and the MCP tools.

export class HttpError extends Error {
  constructor(public status: number) {
    super(String(status));
  }
}
export const bad = () => new HttpError(400);

export const str = (v: unknown): string => (typeof v === 'string' && v !== '' ? v : (() => { throw bad(); })());

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

export async function body(req: Request): Promise<any> {
  try {
    return await req.json();
  } catch {
    throw bad();
  }
}

export const MAX_IMAGE = 12 * 1024 * 1024;

/** The body, refused with 413 once it is over max, whatever Content-Length claims. */
export async function cappedBody(req: Request, max = MAX_IMAGE): Promise<Uint8Array> {
  if (Number(req.headers.get('Content-Length')) > max) throw new HttpError(413);
  const reader = req.body?.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const r = await reader?.read();
    if (!r || r.done) break;
    size += r.value.byteLength;
    if (size > max) {
      await reader!.cancel();
      throw new HttpError(413);
    }
    parts.push(r.value);
  }
  if (size === 0) throw bad();
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
