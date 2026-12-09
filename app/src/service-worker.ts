/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true" />
/// <reference lib="esnext" />
/// <reference lib="webworker" />
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import { cacheName, isAppRequest, precacheList, staleCaches } from './lib/pwa/cache';

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE = cacheName(version);

sw.addEventListener('install', (event) => {
	event.waitUntil(
		caches.open(CACHE).then((c) =>
			c.addAll(
				precacheList(
					immutable.map((e) => e.path),
					assets.map((e) => e.path)
				)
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
