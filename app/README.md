# Notes

A local-first notes app: a SvelteKit SPA that keeps everything in IndexedDB.

- `npm run dev` — dev server (run `npx playwright install chromium` once on a fresh checkout)
- `npm test` — unit tests, then e2e (desktop and phone) against the dev server
- `npm run test:prod` — builds and smoke-tests the production build
- `npm run build` — static build in `build/`

## Sync server

1. `cd server`
2. `npx wrangler login`
3. `npx wrangler d1 create notes`, then put the printed id in `wrangler.jsonc`
4. `npm run db:migrate -- --remote`
5. `npm run deploy`
6. Deploy the app to Cloudflare Pages: `cd ../app && npm run deploy` (needs `CLOUDFLARE_API_TOKEN`; it builds with the sync URL from `.env.deploy`)

The app is served at https://swipe-notes.pages.dev. Without `PUBLIC_SYNC_URL` (plain `npm run build`) the app has no sync.
