// The MCP tools Claude sees: the notes marked For Claude, and the actions it can queue on them.
// Reached only with an OAuth access token (index.ts); stateless, one McpServer per request.
import { McpServer } from '@modelcontextprotocol/server';
import { createMcpHandler } from 'agents/mcp/server';
import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { MAX_TEXT, enqueue, enqueueIfWaiting, listWaiting, queuedReplies, readCopy, type InboxItem } from './claude';

/** What the note's text calls a stored picture: `1.jpg` is `image 1`, a board's `board.png` its picture. */
const pictureLabel = (name: string): string => {
  const stem = name.replace(/\.[^.]*$/, '');
  return /^\d+$/.test(stem) ? `image ${stem}` : stem === 'board' ? 'board picture' : stem;
};

const MAX_TITLE = 500;
const bindings = () => env as unknown as { DB: D1Database; IMAGES: R2Bucket };

/** A real calendar date, YYYY-MM-DD. */
const isDate = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};
const id = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/).describe('The note id, from list_waiting');
const text = z.string().min(1).max(MAX_TEXT);
const reply = text.optional().describe('Optional reply added to the note first');
const until = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isDate, 'not a real date')
  .describe('The day it comes back, YYYY-MM-DD');

const done = (msg: string) => ({ content: [{ type: 'text' as const, text: msg }] });
const notWaiting = () => ({ content: [{ type: 'text' as const, text: 'not waiting' }], isError: true });

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function queue(item: Omit<InboxItem, 'id' | 'createdAt'> & { noteId: string }, msg: string) {
  return (await enqueueIfWaiting(bindings().DB, item)) ? done(msg) : notWaiting();
}

function server(): McpServer {
  const s = new McpServer({ name: 'notes', version: '1.0.0' });

  s.registerTool(
    'list_waiting',
    {
      description: 'List the notes the user has handed to Claude that are still waiting for it.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true }
    },
    async () => {
      const notes = await listWaiting(bindings().DB);
      return done(
        JSON.stringify(notes.map((n) => ({ id: n.noteId, title: n.title, kind: n.kind, tags: n.tags, updatedAt: n.updatedAt })))
      );
    }
  );

  s.registerTool(
    'read_note',
    {
      description:
        "Read a waiting note: its title, kind, tags and text (with Claude's replies not yet synced at the end), then its images, each after its label (image N, as the text names it); a board comes as a picture plus its text.",
      inputSchema: z.object({ id }),
      annotations: { readOnlyHint: true }
    },
    async ({ id }) => {
      const { DB, IMAGES } = bindings();
      const note = await readCopy(DB, IMAGES, id);
      if (!note) return notWaiting();
      const replies = (await queuedReplies(DB, id)).map((t) => `\n\nClaude: ${t}`).join('');
      const head = `${note.title}\nKind: ${note.kind}\nTags: ${note.tags.join(', ')}\n\n`;
      // each picture labelled as the text names it ([image N]), so none is taken for another
      const pictures = note.pictures.map((p) => ({ ...p, label: pictureLabel(p.name) }));
      const labels = new Set(pictures.map((p) => p.label));
      const named = [...note.body.matchAll(/\[image (\d+)\]/g)].map((m) => `image ${m[1]}`);
      const unsent = [...new Set(named)].filter((l) => !labels.has(l));
      return {
        content: [
          { type: 'text' as const, text: head + note.body + replies },
          ...pictures.flatMap((p) =>
            p.bytes
              ? [
                  { type: 'text' as const, text: p.label },
                  { type: 'image' as const, data: base64(p.bytes), mimeType: p.type }
                ]
              : [{ type: 'text' as const, text: `${p.label}: not available` }]
          ),
          ...unsent.map((l) => ({ type: 'text' as const, text: `${l}: not available` }))
        ]
      };
    }
  );

  s.registerTool(
    'reply',
    {
      description: 'Add a reply to a waiting note. Say briefly what you did or found.',
      inputSchema: z.object({ id, text })
    },
    ({ id, text }) => queue({ kind: 'reply', noteId: id, payload: { text } }, 'Reply added.')
  );

  s.registerTool(
    'finish',
    {
      description:
        'Mark a waiting note done and archive it, with an optional brief reply saying what you did. Only when the task is really done.',
      inputSchema: z.object({ id, reply })
    },
    ({ id, reply }) => queue({ kind: 'finish', noteId: id, payload: reply === undefined ? {} : { text: reply } }, 'Finished.')
  );

  s.registerTool(
    'snooze',
    {
      description:
        'Hand a note back to the user until a date, when it is waiting on someone or something, with an optional brief reply saying what you did.',
      inputSchema: z.object({ id, until, reply })
    },
    ({ id, until, reply }) =>
      queue({ kind: 'snooze', noteId: id, payload: reply === undefined ? { until } : { until, text: reply } }, `Snoozed until ${until}.`)
  );

  s.registerTool(
    'save_note',
    {
      description: "Save a new note in the user's notes, when asked to.",
      inputSchema: z.object({ title: z.string().max(MAX_TITLE), body: z.string().max(MAX_TEXT) })
    },
    async ({ title, body }) => {
      await enqueue(bindings().DB, { kind: 'create', noteId: null, payload: { title, body } });
      return done('Saved.');
    }
  );

  return s;
}

const handler = createMcpHandler(server);
export const mcpHandler = { fetch: (req: Request, env: unknown, ctx: ExecutionContext) => handler(req, env, ctx) };
