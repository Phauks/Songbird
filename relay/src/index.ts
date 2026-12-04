/**
 * The Songbird relay Worker on songbird.trevorgoldsmith.dev (design:
 * https://claude.ai/artifact/WARtJTdQzQMcV5ySUoZqKz).
 *
 *   POST /_relay/rooms      a laptop asks for tonight's code; gets {code, secret}
 *   GET  /_relay/host       the laptop's one WebSocket to its room (secret as a Bearer token)
 *   GET  /join/<CODE>       a phone joins: sets the room cookie and goes to /
 *   GET  /?join=<code>      the same, typed on the room-code page (src/page.ts)
 *   GET  /manifest.webmanifest, /icons/*.png
 *                           the home screen files, for every phone (src/home-screen.ts)
 *   anything else           a phone in a room (by cookie): passed to that room's Durable Object
 *
 * The Worker keeps nothing; each room is a Durable Object (src/room.ts) named by its code.
 * Built files with a content hash in their name are kept in Cloudflare's edge cache, so most
 * page loads never reach the laptop.
 */
import {
	isRelayCode,
	newRelayCode,
	readRelayCode,
	RELAY_CREATE_PATH,
	RELAY_HOST_PATH,
	relayCodeFromCookie,
	relayCookie
} from '../../src/lib/core/joining/relay.ts';
import { fontResponse } from './fonts.ts';
import { homeScreenResponse } from './home-screen.ts';
import { codePage } from './page.ts';
import type { Room } from './room.ts';

export { Room } from './room.ts';

export interface Env {
	ROOMS: DurableObjectNamespace<Room>;
	CREATE_LIMIT: RateLimit;
	CODE_LIMIT: RateLimit;
}

const IMMUTABLE = '/_app/immutable/';
const YEAR = 60 * 60 * 24 * 365;

export default {
	async fetch(request, env, ctx): Promise<Response> {
		const url = new URL(request.url);
		const visitor = request.headers.get('cf-connecting-ip') ?? 'unknown';

		if (url.pathname === RELAY_CREATE_PATH) {
			if (request.method !== 'POST') return text('Method not allowed', 405);
			if (!(await env.CREATE_LIMIT.limit({ key: visitor })).success) return text('Too many new rooms, try again in a minute', 429);
			return createRoom(env);
		}

		const font = request.method === 'GET' ? fontResponse(url.pathname) : null;
		if (font) return font;
		const homeScreen = request.method === 'GET' || request.method === 'HEAD' ? homeScreenResponse(url.pathname) : null;
		if (homeScreen) return homeScreen;

		if (url.pathname === RELAY_HOST_PATH) {
			const code = url.searchParams.get('code') ?? '';
			if (!isRelayCode(code)) return text('No such room', 404);
			return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
		}

		const typed = /^\/join\/([A-Za-z]{6})\/?$/.exec(url.pathname)?.[1]?.toUpperCase();
		if (typed && isRelayCode(typed)) return join(typed, visitor, env);
		if (url.pathname === '/' && url.searchParams.has('join')) {
			const code = readRelayCode(url.searchParams.get('join') ?? '');
			return code ? join(code, visitor, env) : codePage('wrong', 400);
		}

		const code = relayCodeFromCookie(request.headers.get('cookie'));
		const page = request.method === 'GET' && url.pathname === '/';
		if (page && url.searchParams.get('code') === 'wrong') return codePage('wrong', 404);
		if (!code) return page ? codePage(null, 200) : text('Open the address shown on the TV, or scan its QR code, to join a Songbird room.', 404);

		const cacheable = request.method === 'GET' && url.pathname.startsWith(IMMUTABLE);
		const cacheKey = new Request(`${url.origin}${url.pathname}`);
		if (cacheable) {
			const hit = await caches.default.match(cacheKey);
			if (hit) return hit;
		}

		const response = await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
		if (response.status === 404 && response.headers.get('x-relay') === 'gone') {
			// The room's night is over: forget it on this phone.
			const forget = { 'set-cookie': relayCookie(null) };
			return page ? codePage('closed', 404, forget) : new Response('This room has closed.', { status: 404, headers: { ...forget, 'content-type': 'text/plain; charset=utf-8' } });
		}
		if (page && response.status === 503) return codePage('not-on', 503, { 'retry-after': '5' });
		if (cacheable && response.status === 200) {
			const kept = new Response(response.body, response);
			kept.headers.set('cache-control', `public, max-age=${YEAR}, immutable`);
			ctx.waitUntil(caches.default.put(cacheKey, kept.clone()));
			return kept;
		}
		return response;
	}
} satisfies ExportedHandler<Env>;

/** Makes tonight's code: tries a few in case one is taken, and hands back the host secret once. */
async function createRoom(env: Env): Promise<Response> {
	const secret = randomSecret();
	for (let attempt = 0; attempt < 5; attempt++) {
		const code = newRelayCode(randomBelow);
		const claimed = await env.ROOMS.get(env.ROOMS.idFromName(code)).claim(secret);
		if (claimed) return Response.json({ code, secret }, { headers: { 'cache-control': 'no-store' } });
	}
	return text('No free code, try again', 503);
}

/** A phone opened /join/<CODE>: into the room if it is on, else back to the code page with a note. */
async function join(code: string, visitor: string, env: Env): Promise<Response> {
	const open = await env.ROOMS.get(env.ROOMS.idFromName(code)).isOpen();
	if (!open) {
		// Counted only for codes that miss, so guessing is slow and a busy party is not.
		if (!(await env.CODE_LIMIT.limit({ key: visitor })).success) return codePage('busy', 429);
		return new Response(null, { status: 302, headers: { location: '/?code=wrong', 'cache-control': 'no-store' } });
	}
	return new Response(null, { status: 302, headers: { location: '/', 'set-cookie': relayCookie(code), 'cache-control': 'no-store' } });
}

function text(body: string, status: number): Response {
	return new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

function randomBelow(below: number): number {
	// Rejection sampling keeps every letter equally likely.
	const limit = Math.floor(256 / below) * below;
	const byte = new Uint8Array(1);
	do crypto.getRandomValues(byte);
	while (byte[0] >= limit);
	return byte[0] % below;
}

function randomSecret(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
