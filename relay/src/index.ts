/**
 * The Songbird relay Worker on songbird.trevorgoldsmith.dev. Each night's room runs here, in a
 * Durable Object named by its code (src/room.ts), and every screen is a web page this Worker
 * serves (Trevor, 2026-12-04: "Yes, browser only"; plan
 * https://claude.ai/artifact/2ERg9XPKdT5xdcpAhNU27r).
 *
 *   GET  /host              the code page, whether or not this browser is in a room
 *   POST /host              starts a night: a new code, the room cookie, then the host page with
 *                           its key in the address (`/admin#key=…`), which only that browser keeps
 *   GET  /join/<CODE>       a phone joins: sets the room cookie and goes to /
 *   GET  /?join=<code>      the same, typed on the room-code page (src/page.ts)
 *   /signin, /signout, /api/account[/…]
 *                           sign in with an email, and the signed-in account (src/sign-in.ts)
 *   GET  /show              a screen waits here with a code to show the Soundstage (src/screen.ts)
 *   GET  /api/screen        what that screen shows now: its code, or its room and key
 *   GET  /api/version       which kind of Songbird this is
 *   GET  /api/search        song search (Deezer, then MusicBrainz, then the sample list), or the
 *                           song for a pasted YouTube link (src/youtube-link.ts)
 *   GET  /api/preview       a redirect to a song's 30-second preview (src/previews.ts)
 *   GET  /api/art           a redirect to a saved song's album cover, or its address (src/previews.ts)
 *   GET  /api/song-info     a song's album and first release year, for queue rows (src/song-info.ts)
 *   GET  /api/browse[/…]    artists and albums for a search, and artist, album and song pages (src/browse.ts)
 *   /_relay/machine/<CODE>  a rented GPU machine's socket to its room (its token is checked there)
 *   /api/*                  the room's own requests and its socket, passed to the room by cookie
 *   GET  /manifest.webmanifest, /icons/*.png, /_relay/fonts/*
 *                           the home screen files and the code page's fonts
 *   anything else           the built pages (`bun run build`, from ../build)
 *
 * The Worker keeps nothing itself. Durable Objects have no address of their own: a Worker always
 * picks the object for each request (https://developers.cloudflare.com/durable-objects/).
 */
import {
	hashSecret,
	isRelayCode,
	newRelayCode,
	newRoomWord,
	RELAY_WORD_TRIES,
	readRelayCode,
	relayCodeFromCookie,
	relayCookie,
	relayHostCookie
} from '../../src/lib/core/joining/relay.ts';
import { APP_START } from '../../src/lib/brand/mark.ts';
import { APP_VERSION, PROTOCOL_VERSION, type VersionInfo } from '../../src/lib/core/updates/version.ts';
import { catalog, musicBrainz } from './catalog.ts';
import { linkSearch, YouTubeLinkedVideos } from './youtube-link.ts';
import { MAX_LINK_LENGTH, readYouTubeLink } from '../../src/lib/core/songs/youtube-link.ts';
import { fontResponse } from './fonts.ts';
import { homeScreenResponse } from './home-screen.ts';
import { artResponse, previewResponse } from './previews.ts';
import { songInfoResponse } from './song-info.ts';
import { SONG_INFO_PATH } from '../../src/lib/core/songs/song-info.ts';
import { browseResponse } from './browse.ts';
import { runningBuild } from './build-info.ts';
import { codePage, type PageNote } from './page.ts';
import { wordsFor } from './page-words.ts';
import { withPageHeaders } from './page-headers.ts';
import { screenObject, type Screen } from './screen.ts';
import { SHOW_PATH, screenCookie, screenIdFromCookie, screenNameFrom } from '../../src/lib/core/screens/screens.ts';
import type { Host } from './host.ts';
import type { Room } from './room.ts';
import { accountAnswer, hostNameFor, signedInName, type KnownHost, type SignIn } from './sign-in.ts';

export { Host } from './host.ts';
export { Room } from './room.ts';
export { Screen } from './screen.ts';
export { SignIn } from './sign-in.ts';

export interface Env {
	ROOMS: DurableObjectNamespace<Room>;
	HOSTS: DurableObjectNamespace<Host>;
	SCREENS: DurableObjectNamespace<Screen>;
	SIGN_INS: DurableObjectNamespace<SignIn>;
	ASSETS: Fetcher;
	/** Sends the sign-in emails (Cloudflare Email Sending, https://developers.cloudflare.com/email-service/). */
	EMAIL: SendEmail;
	/** The address sign-in emails come from, on a domain onboarded to Email Sending. */
	EMAIL_FROM: string;
	SIGN_IN_LIMIT: RateLimit;
	/** Seals rented GPU API keys in storage (src/gpu-key-seal.ts). A Worker secret Trevor sets in the dashboard; unset, keys stay as Cloudflare stores them. */
	GPU_KEY_SECRET?: string;
	CREATE_LIMIT: RateLimit;
	CODE_LIMIT: RateLimit;
	LOOKUP_LIMIT: RateLimit;
	PAIR_LIMIT: RateLimit;
	/** Development only: another worker bundle (an https address) or image for rented machines. */
	GPU_BUNDLE_URL?: string;
	GPU_IMAGE?: string;
	/** Most megabytes of song files one room keeps (src/room.ts songFilesLimit); 800 unless set. */
	ROOM_SONG_FILES_MB?: string;
}

/**
 * Lookups the relay answers from the catalogues (Deezer, MusicBrainz, ListenBrainz) for any
 * screen, with no room needed. Each address may ask 600 times a minute (LOOKUP_LIMIT in
 * wrangler.jsonc), so a script elsewhere cannot use the relay as an open door to those services,
 * which limit each caller themselves (MusicBrainz: one request a second,
 * https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting). Guest devices on one Wi-Fi network
 * share an address: 600 a minute is 30 devices each asking 20 times a minute, more than a room
 * typing searches and opening pages together asks (our own estimate).
 */
const LOOKUP_PATHS = new Set(['/api/search', '/api/preview', '/api/art', SONG_INFO_PATH, '/api/browse']);

/** Where a host starts a night. */
const HOST_PATH = '/host';
/** Pages that only work in tonight's room. */
const HOST_PAGES = new Set(['/admin', '/stage']);

export default {
	async fetch(request, env): Promise<Response> {
		return withPageHeaders(await answer(request, env));
	}
} satisfies ExportedHandler<Env>;

async function answer(request: Request, env: Env): Promise<Response> {
	const url = new URL(request.url);
	const visitor = request.headers.get('cf-connecting-ip') ?? 'unknown';
	const read = request.method === 'GET' || request.method === 'HEAD';

	if (url.pathname === HOST_PATH) {
		// A plain visit shows the code page with its "Start a new room" button, also to a browser
		// that is still in a room, so a host can always start another night here.
		if (request.method !== 'POST') return codePageFor(request, env, null, 200);
		// A form on another site posts here without this site's cookies, and a new night would give
		// the browser a new host id, losing the one that names its saves (second app review, finding 21).
		if (!fromThisSite(request, url)) return text('Start a room from this site.', 403);
		if (!(await env.CREATE_LIMIT.limit({ key: visitor })).success) return codePageFor(request, env, 'busy', 429);
		return startNight(env, url.origin, await hostNameFor(request, env));
	}

	const account = await accountAnswer(request, env, url, visitor);
	if (account) return account;

	const font = request.method === 'GET' ? fontResponse(url.pathname) : null;
	if (font) return font;
	const homeScreen = read ? homeScreenResponse(url.pathname) : null;
	if (homeScreen) return homeScreen;
	// A rented machine connects out to its room here (src/machines.ts, processor/src/tunnel.rs).
	const machineRoom = /^\/_relay\/machine\/([A-Z]{6})$/.exec(url.pathname)?.[1];
	if (machineRoom && isRelayCode(machineRoom)) {
		const response = await room(env, machineRoom).fetch(new Request(new URL('/_relay/machine', url), request));
		return response.headers.get('x-relay') === 'gone' ? text('This room has closed.', 404) : response;
	}
	if (url.pathname.startsWith('/_relay/')) return text('Not found', 404);

	// A screen that shows the Soundstage by itself waits on /show with a code (src/screen.ts).
	if (url.pathname === SHOW_PATH && read) return showPage(request, env);
	if (url.pathname === '/api/screen' && read) return screenAnswer(request, env);

	if (url.pathname === '/api/version') {
		return Response.json({ mode: 'web', app: APP_VERSION, protocol: PROTOCOL_VERSION, install: true } satisfies VersionInfo, { headers: { 'cache-control': 'no-store' } });
	}
	const lookup = LOOKUP_PATHS.has(url.pathname) || url.pathname.startsWith('/api/browse/');
	if (lookup && read) {
		if (!(await env.LOOKUP_LIMIT.limit({ key: visitor })).success) return text('Too many requests. Try again in a minute.', 429);
		if (url.pathname === '/api/search') return search(url);
		if (url.pathname === '/api/preview') return previewResponse(url);
		if (url.pathname === '/api/art') return artResponse(url);
		if (url.pathname === SONG_INFO_PATH) return songInfoResponse(url);
		return browseResponse(url);
	}

	const typed = /^\/join\/([A-Za-z]{6})\/?$/.exec(url.pathname)?.[1]?.toUpperCase();
	if (typed && isRelayCode(typed)) return join(typed, visitor, env, request);
	if (url.pathname === '/' && url.searchParams.has('join')) {
		const code = readRelayCode(url.searchParams.get('join') ?? '');
		return code ? join(code, visitor, env, request) : codePageFor(request, env, 'wrong', 400);
	}

	const code = relayCodeFromCookie(request.headers.get('cookie'));
	const page = request.method === 'GET' && url.pathname === '/';
	if (page && url.searchParams.get('code') === 'wrong') return codePageFor(request, env, 'wrong', 404);

	if (url.pathname.startsWith('/api/')) {
		if (!code) return text('Open the address shown on the Soundstage, or scan its QR code, to join a Songbird room.', 404);
		const response = await room(env, code).fetch(request);
		if (response.headers.get('x-relay') === 'gone') return gone(request, env, false);
		return response;
	}

	// The host screen and the Soundstage need tonight's room: without one, the room-code page,
	// where the person can join a room or start a new one, never a page that can't connect.
	if (request.method === 'GET' && HOST_PAGES.has(url.pathname.replace(/\/$/, ''))) {
		const open = code ? await room(env, code).isOpen() : false;
		if (!open) {
			if (code && !(await env.CODE_LIMIT.limit({ key: visitor })).success) return codePageFor(request, env, 'busy', 429, { 'set-cookie': relayCookie(null) });
			const headers: Record<string, string> = { location: '/', 'cache-control': 'no-store' };
			if (code) headers['set-cookie'] = relayCookie(null);
			return new Response(null, { status: 302, headers });
		}
	}

	if (page) {
		if (!code) return codePageFor(request, env, null, 200);
		if (!(await room(env, code).isOpen())) return gone(request, env, true);
		// The browser that started tonight's room goes to the host screen, which keeps its key in
		// this browser: when the installed app opens (at /?app, webManifest in
		// src/lib/brand/mark.ts) and whenever the host's browser itself opens this address, such as
		// a reload after an error (Trevor, 2026-12-05: "i got a 500 error and then reloaded, and
		// when i enter a name i get a phone screen"). Only page visits: the service worker's copy
		// of this page (a plain fetch) stays the page itself.
		if (url.searchParams.has(APP_START) || request.headers.get('sec-fetch-mode') === 'navigate') {
			const host = await hostNameFor(request, env);
			if (host && (await room(env, code).startedBy(host.name))) {
				// A waiting screen's QR (screenAddUrl) brings its code along to the host screen.
				const screen = url.searchParams.get('screen');
				const location = screen && /^\d{4}$/.test(screen) ? `/admin?screen=${screen}` : '/admin';
				return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store' } });
			}
		}
	}
	return env.ASSETS.fetch(request);
}

/** The room-code page, with the build this relay runs under its buttons and the signed-in person in its corner. */
async function codePageFor(request: Request, env: Env, note: PageNote, status: number, headers?: Record<string, string>): Promise<Response> {
	const [build, name] = await Promise.all([runningBuild(env.ASSETS), signedInName(request, env)]);
	return codePage(wordsFor(request), note, status, build, headers, name);
}

/**
 * Whether a request came from this site's own pages. Browsers send `Origin` on every POST and
 * `Sec-Fetch-Site` on every request (https://fetch.spec.whatwg.org/#origin-header,
 * https://www.w3.org/TR/fetch-metadata/#sec-fetch-site-header); a request with neither is not
 * from a browser page, so no other site can have sent it.
 */
export function fromThisSite(request: Request, url: URL): boolean {
	const origin = request.headers.get('origin');
	if (origin !== null && origin !== url.origin) return false;
	const site = request.headers.get('sec-fetch-site');
	return site === null || site === 'same-origin' || site === 'none';
}

function room(env: Env, code: string): DurableObjectStub<Room> {
	return env.ROOMS.get(env.ROOMS.idFromName(code));
}

/**
 * Makes the room's code and sends the host to its page: a free word when one of a few tries finds
 * one, otherwise random letters. The room keeps its library and settings in the signed-in
 * account's object (src/sign-in.ts); a browser that is not signed in and starts its first night
 * gets a host id, which keeps its favorites and history for the nights after (src/host.ts).
 */
async function startNight(env: Env, origin: string, known: KnownHost | null): Promise<Response> {
	const secret = randomSecret();
	// A browser that is not signed in gets its host cookie again, so its 400 days start over.
	const hostId = known ? (known.signedIn ? null : known.id) : randomSecret();
	const hostName = known?.name ?? (await hashSecret(hostId!));
	for (let attempt = 0; attempt < RELAY_WORD_TRIES + 5; attempt++) {
		const code = attempt < RELAY_WORD_TRIES ? newRoomWord(randomBelow) : newRelayCode(randomBelow);
		if (await room(env, code).claim(secret, code, origin, hostName)) {
			// The key travels after `#`, so this page load never sends it to a server; the page keeps it (hostKey in room.svelte.ts).
			// Later the page sends it to the relay itself: as the x-songbird-key header, and in the address of /api/socket,
			// where Cloudflare's logs show it as REDACTED (https://developers.cloudflare.com/workers/runtime-apis/handlers/tail/).
			const headers = new Headers({ location: `/admin#key=${secret}`, 'cache-control': 'no-store' });
			headers.append('set-cookie', relayCookie(code));
			if (hostId) headers.append('set-cookie', relayHostCookie(hostId));
			return new Response(null, { status: 303, headers });
		}
	}
	return text('No free code, try again', 503);
}

/** The waiting page, with a long-lived cookie that names this screen the first time. */
async function showPage(request: Request, env: Env): Promise<Response> {
	const page = await env.ASSETS.fetch(request);
	if (screenIdFromCookie(request.headers.get('cookie'))) return page;
	const response = new Response(page.body, page);
	response.headers.append('set-cookie', screenCookie(randomSecret()));
	response.headers.set('cache-control', 'no-store');
	return response;
}

/**
 * What a waiting screen shows: its code, or the key for the room it was added to, with that room's
 * cookie so the Soundstage page finds the room.
 */
async function screenAnswer(request: Request, env: Env): Promise<Response> {
	const secret = screenIdFromCookie(request.headers.get('cookie'));
	if (!secret) return Response.json({ error: 'no-screen' }, { status: 400, headers: { 'cache-control': 'no-store' } });
	const id = await hashSecret(secret);
	const answer = await screenObject(env, id).answer(id, screenNameFrom(request.headers.get('user-agent') ?? ''));
	const headers = new Headers({ 'cache-control': 'no-store' });
	if (answer.kind === 'room' && answer.room) {
		headers.append('set-cookie', relayCookie(answer.room));
		return Response.json({ kind: 'room', key: answer.key }, { headers });
	}
	return Response.json(answer, { headers });
}

/** A phone opened /join/<CODE>: into the room if it is on, else back to the code page with a note. */
async function join(code: string, visitor: string, env: Env, request: Request): Promise<Response> {
	if (!(await room(env, code).isOpen())) {
		// Counted only for codes that miss, so guessing is slow and a busy party is not.
		if (!(await env.CODE_LIMIT.limit({ key: visitor })).success) return codePageFor(request, env, 'busy', 429);
		return new Response(null, { status: 302, headers: { location: '/?code=wrong', 'cache-control': 'no-store' } });
	}
	return new Response(null, { status: 302, headers: { location: '/', 'set-cookie': relayCookie(code), 'cache-control': 'no-store' } });
}

/**
 * The room's night is over: forget it on this device. A cookie that names a room that is not open
 * counts against the same per-address limit as a wrong code at /join, so setting the cookie by
 * hand is no faster way to guess codes (second app review, finding 28).
 */
async function gone(request: Request, env: Env, page: boolean): Promise<Response> {
	const forget = { 'set-cookie': relayCookie(null) };
	if (!(await env.CODE_LIMIT.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' })).success)
		return page ? codePageFor(request, env, 'busy', 429, forget) : text('Too many requests. Try again in a minute.', 429);
	if (page) return codePageFor(request, env, 'closed', 404, forget);
	return new Response('This room has closed.', { status: 404, headers: { ...forget, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

const linkedVideos = new YouTubeLinkedVideos(musicBrainz);

async function search(url: URL): Promise<Response> {
	const typed = url.searchParams.get('q') ?? '';
	// A pasted YouTube link answers that one song (Trevor, 2026-12-06).
	const link = readYouTubeLink(typed.slice(0, MAX_LINK_LENGTH));
	if (link) return linkSearch(link, linkedVideos, catalog);
	const query = typed.slice(0, 100);
	try {
		return Response.json({ songs: await catalog.search(query) });
	} catch {
		return Response.json({ songs: [], code: 'search-down' }, { status: 502 });
	}
}

function text(body: string, status: number): Response {
	return new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

function randomBelow(below: number): number {
	// Rejection sampling keeps every letter and word equally likely.
	const limit = Math.floor(2 ** 32 / below) * below;
	const value = new Uint32Array(1);
	do crypto.getRandomValues(value);
	while (value[0] >= limit);
	return value[0] % below;
}

function randomSecret(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
