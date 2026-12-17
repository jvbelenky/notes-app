import { self as sw } from '$app/service-worker';
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import {
	OCR_CACHE,
	cacheName,
	isAppRequest,
	isOcrFile,
	precacheList,
	staleCaches
} from '../lib/pwa/cache';

const CACHE = cacheName(version);

sw.addEventListener('install', (event) => {
	event.waitUntil(
		caches.open(CACHE).then((c) =>
			c.addAll(
				precacheList(
					immutable.map((e) => e.path),
					assets.map((e) => e.path)
				).map((path) => new Request(path, { cache: 'reload' }))
			)
		)
	);
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			for (const name of staleCaches(await caches.keys(), CACHE)) await caches.delete(name);
			await sw.clients.claim();
		})()
	);
});

sw.addEventListener('fetch', (event) => {
	const { request } = event;
	const url = new URL(request.url);
	if (!isAppRequest(url, sw.location.origin, request.method)) return;
	if (isOcrFile(url)) {
		event.respondWith(
			(async () => {
				const cache = await caches.open(OCR_CACHE);
				const hit = await cache.match(request);
				if (hit) return hit;
				const res = await fetch(request);
				if (res.ok) await cache.put(request, res.clone());
				return res;
			})()
		);
		return;
	}
	event.respondWith(
		(async () => {
			const cache = await caches.open(CACHE);
			if (request.mode === 'navigate') {
				return (await cache.match('/')) ?? fetch(request);
			}
			return (await cache.match(request, { ignoreVary: true })) ?? fetch(request);
		})()
	);
});

// The page asks for this once it's safe to switch (hidden, or just started): see pwa/register.ts.
sw.addEventListener('message', (event) => {
	if ((event.data as { type?: string } | null)?.type === 'skip-waiting') void sw.skipWaiting();
});
