/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
// The installed web app's service worker (P3.5). It keeps one thing: the
// offline notice (/offline) with the stylesheets and art it needs. A page
// load that cannot reach the server shows that notice instead of the
// browser's error. Nothing else is cached or touched: the API, the room and
// voice sockets, and every other request go to the network as they would
// without it, and a page the network answers is never kept (D-3: nothing of a
// room stays on the device).
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import { self as worker } from '$app/service-worker';

const CACHE = `hollerkey-offline-${version}`;
// The site lives at the root (no base path), so a file's path is `/` and its own.
const OFFLINE = '/offline';
const KEPT: string[] = [
	OFFLINE,
	...immutable.map((file) => `/${file.path}`).filter((path) => path.endsWith('.css')),
	...assets
		.map((file) => `/${file.path}`)
		.filter((path) => /\.(svg|png)$/.test(path) && !path.includes('apple-touch'))
];

worker.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(CACHE)
			.then((cache) => cache.addAll(KEPT))
			.then(() => worker.skipWaiting())
	);
});

worker.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))
			)
			.then(() => worker.clients.claim())
	);
});

worker.addEventListener('fetch', (event) => {
	const request = event.request;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);
	if (url.origin !== worker.location.origin) return;
	if (request.mode === 'navigate') {
		event.respondWith(
			fetch(request).catch(async () => (await caches.match(OFFLINE)) ?? Response.error())
		);
		return;
	}
	// What the offline notice itself needs, from the cache only when the network fails.
	if (KEPT.includes(url.pathname)) {
		event.respondWith(
			fetch(request).catch(async () => (await caches.match(url.pathname)) ?? Response.error())
		);
	}
});
