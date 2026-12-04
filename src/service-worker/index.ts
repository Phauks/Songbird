/**
 * Songbird's service worker, used only on pages that came through the Songbird relay, where guest,
 * host and Soundstage pages are one installed app (src/lib/core/joining/install.ts). The room server
 * refuses this file anywhere else, and `src/lib/client/install.svelte.ts` registers it only there.
 *
 * Songbird on a phone is a remote for a room on the host's computer, so there is nothing to do
 * offline (our own analysis). This worker only keeps the page's own files, so the icon opens fast
 * and can say "Songbird isn't on right now" while the room is closed:
 * - pages: the network first, so an app update reaches phones as before; the saved page when the
 *   network fails or the answer is not OK, such as an error page from Cloudflare while the
 *   laptop is off. The relay's own room-code page is shown as it is and never saved
 *   (`pageAnswer` in src/lib/core/joining/install.ts), so after the night's room closes the icon
 *   still reaches the box for tonight's code;
 * - built files, whose names change with every build: from the cache first;
 * - nothing under /api (songs, searches, stems, photos) is ever stored.
 * Service worker behaviour: https://svelte.dev/docs/kit/service-workers and
 * https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers
 */
import { assets, immutable } from '$app/manifest';
import { version } from '$app/env';
import { pageAnswer } from '#lib/core/joining/install.ts';
import { RELAY_PAGE_HEADER } from '#lib/core/joining/relay.ts';

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE = `songbird-${version}`;
const SHELL = '/';
const absolute = (path: string) => (path.startsWith('/') ? path : `/${path}`);
/** Scripts, styles, the page and the small static files. Fonts are kept the first time they are used. */
const PRECACHE = [
	SHELL,
	...immutable.map((file) => absolute(file.path)).filter((path) => /\.(js|css)$/.test(path)),
	...assets.map((file) => absolute(file.path)).filter((path) => !path.endsWith('.webmanifest'))
];

sw.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(CACHE);
			// One by one, so a missing file does not stop the rest.
			await Promise.all(PRECACHE.map((path) => cache.add(path).catch(() => undefined)));
			await sw.skipWaiting();
		})()
	);
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
			await sw.clients.claim();
		})()
	);
});

sw.addEventListener('fetch', (event) => {
	const request = event.request;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);
	if (url.origin !== sw.location.origin || url.pathname.startsWith('/api/') || url.pathname === '/service-worker.js') return;
	if (request.mode === 'navigate') return event.respondWith(page(request));
	if (url.pathname.startsWith('/_app/immutable/')) return event.respondWith(cacheFirst(request));
	event.respondWith(networkFirst(request));
});

/** Every page path gets the same single-page app, so the latest good one is kept as the shell. */
async function page(request: Request): Promise<Response> {
	const cache = await caches.open(CACHE);
	try {
		const response = await fetch(request);
		const answer = pageAnswer({ status: response.status, relayPage: response.headers.has(RELAY_PAGE_HEADER), redirect: response.type === 'opaqueredirect' });
		if (answer === 'pass') return response;
		if (answer === 'keep') {
			await cache.put(SHELL, response.clone());
			return response;
		}
		return (await cache.match(SHELL)) ?? response;
	} catch (error) {
		const saved = await cache.match(SHELL);
		if (saved) return saved;
		throw error;
	}
}

async function cacheFirst(request: Request): Promise<Response> {
	const cache = await caches.open(CACHE);
	const saved = await cache.match(request);
	if (saved) return saved;
	const response = await fetch(request);
	if (response.ok) await cache.put(request, response.clone());
	return response;
}

async function networkFirst(request: Request): Promise<Response> {
	const cache = await caches.open(CACHE);
	try {
		const response = await fetch(request);
		if (response.ok) await cache.put(request, response.clone());
		return response;
	} catch (error) {
		const saved = await cache.match(request);
		if (saved) return saved;
		throw error;
	}
}
