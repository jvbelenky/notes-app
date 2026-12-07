# Notes

A local-first notes app: a SvelteKit SPA that keeps everything in IndexedDB.

- `npm run dev` — dev server (run `npx playwright install chromium` once on a fresh checkout)
- `npm test` — unit tests, then e2e (desktop and phone) against the dev server
- `npm run test:prod` — builds and smoke-tests the production build
- `npm run build` — static build in `build/`
