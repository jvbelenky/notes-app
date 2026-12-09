import { self as sw } from '$app/service-worker';
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import { cacheName, isAppRequest, precacheList, staleCaches } from '../lib/pwa/cache';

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
	if (!isAppRequest(new URL(request.url), sw.location.origin, request.method)) return;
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
