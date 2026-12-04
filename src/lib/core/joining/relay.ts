/**
 * The Songbird relay: rules shared by the relay service (relay/, a Cloudflare Worker with one
 * Durable Object per room) and the laptop's adapter (box/relay-access.ts). Design:
 * https://claude.ai/artifact/WARtJTdQzQMcV5ySUoZqKz (approved by Trevor, 2026-12-04).
 *
 * The laptop opens one WebSocket out to its room's Durable Object. Phones reach the relay's
 * address, and the Durable Object passes their requests and room sockets to the laptop as frames
 * on that one socket. Nothing about the room is kept in the cloud: the laptop stays the source of
 * truth. Every guest joins this way (Trevor, 2026-12-04: "I don't want a wi-fi only room, let's
 * just have it all go through the durable object").
 *
 * Room codes are made on demand when the room server starts, and end with the night (Trevor, 2026-12-04: "i don't think assigning a permanent id is a good idea, just create
 * on demand?").
 *
 * Pure TypeScript, run by Bun on the laptop and by the Workers runtime on Cloudflare.
 */

/** Relay codes use the room-code letters, with no easily confused ones (no I, L, O). */
export const RELAY_CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
/** Six letters: 23^6, about 148 million codes, each alive for one night (our own choice). */
export const RELAY_CODE_LENGTH = 6;
/** A room the laptop has not reached for this long is deleted and its code is free again. */
export const RELAY_ROOM_TTL_MS = 12 * 60 * 60 * 1000;
/** The cookie that tells the relay which room a phone is in. */
export const RELAY_COOKIE = 'songbird_room';
/** Where the laptop asks for a code, and where it connects its socket. */
export const RELAY_CREATE_PATH = '/_relay/rooms';
export const RELAY_HOST_PATH = '/_relay/host';
/** Phones join at /join/<CODE> (Trevor, 2026-12-04: "url should likely be /join/[code]"). */
export const RELAY_JOIN_PATH = '/join/';

/** The address phones open for a room code, such as https://songbird.trevorgoldsmith.dev/join/KXPTRM. */
export function relayJoinUrl(relay: string, code: string): string {
	return new URL(`${RELAY_JOIN_PATH}${code}`, relay).toString();
}
/**
 * Marks a page the relay made itself (the room-code page), not one from a laptop. A laptop cannot
 * send it, since only RELAY_RESPONSE_HEADERS pass. The phone page's service worker shows such a
 * page as it is instead of the saved room page (`pageAnswer` in install.ts).
 */
export const RELAY_PAGE_HEADER = 'x-relay-page';
/** Largest phone request body the relay passes on: photos are shrunk on the phone first. */
export const RELAY_MAX_BODY = 12 * 1024 * 1024;
/** Bodies travel in pieces this size, well under the 32 MiB a Durable Object can receive. */
export const RELAY_CHUNK = 256 * 1024;
/** Largest single message a phone may send on its room socket. */
export const RELAY_MAX_GUEST_MESSAGE = 64 * 1024;

const CODE = new RegExp(`^[${RELAY_CODE_LETTERS}]{${RELAY_CODE_LENGTH}}$`);

export function isRelayCode(value: string): boolean {
	return CODE.test(value);
}

/** A new code. `random` gives a whole number below its argument, from a secure source in use. */
export function newRelayCode(random: (below: number) => number): string {
	let code = '';
	for (let i = 0; i < RELAY_CODE_LENGTH; i++) code += RELAY_CODE_LETTERS[random(RELAY_CODE_LETTERS.length)];
	return code;
}

/** Reads a code typed or scanned by a guest: spaces and case do not matter. */
export function readRelayCode(typed: string): string | null {
	const code = typed.replace(/[\s-]/g, '').toUpperCase();
	return isRelayCode(code) ? code : null;
}

/** One cookie's value from a request's cookie header, or null. */
export function readCookie(header: string | null, name: string): string | null {
	if (!header) return null;
	for (const part of header.split(';')) {
		const [key, ...rest] = part.trim().split('=');
		if (key === name) return rest.join('=');
	}
	return null;
}

/** The room code in a request's cookie header, or null. */
export function relayCodeFromCookie(header: string | null): string | null {
	const code = readCookie(header, RELAY_COOKIE);
	return code && isRelayCode(code) ? code : null;
}

/**
 * The cookie that names a host's own data (favorites and history) across nights: a random id
 * the relay gives a browser the first time it starts a night. Only its hash names the data.
 */
export const RELAY_HOST_COOKIE = 'songbird_host';
/** 400 days, the longest Chrome keeps a cookie (https://developer.chrome.com/blog/cookie-max-age-expires). */
const HOST_COOKIE_SECONDS = 400 * 24 * 60 * 60;
const HOST_ID = /^[A-Za-z0-9_-]{43}$/;

/** The host id in a request's cookie header, or null. */
export function relayHostIdFromCookie(header: string | null): string | null {
	const id = readCookie(header, RELAY_HOST_COOKIE);
	return id && HOST_ID.test(id) ? id : null;
}

/** The Set-Cookie value that keeps a host id in this browser. */
export function relayHostCookie(id: string): string {
	return `${RELAY_HOST_COOKIE}=${id}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${HOST_COOKIE_SECONDS}`;
}

/** The Set-Cookie value that puts a phone in a room for the night, or takes it out (null). */
export function relayCookie(code: string | null): string {
	const base = `${RELAY_COOKIE}=${code ?? ''}; Path=/; Secure; HttpOnly; SameSite=Lax`;
	return code ? `${base}; Max-Age=${RELAY_ROOM_TTL_MS / 1000}` : `${base}; Max-Age=0`;
}

/** Hex SHA-256 of the host secret: the relay keeps only this, never the secret. */
export async function hashSecret(secret: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
	return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Compares two hashes in time that does not depend on where they differ. */
export function sameHash(a: string, b: string): boolean {
	if (a.length !== b.length || a.length === 0) return false;
	let difference = 0;
	for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return difference === 0;
}

const SONG_FILE = /^\/api\/songs\/[A-Za-z0-9:._%-]{1,200}\/(melody|lyrics|songmap|parts|envelopes|roman)$/;
const PHOTO = /^\/api\/photos\/[A-Za-z0-9_-]{16,32}$/;

/**
 * What a phone may reach through the relay (our own rule): pages and the guest side of the room,
 * never audio (`/api/stems`, `/api/downloads`) and never the host's controls. The laptop checks
 * this again before answering, since it is the source of truth.
 */
export function relayAllows(method: string, path: string, search = ''): boolean {
	const read = method === 'GET' || method === 'HEAD';
	if (!path.startsWith('/api/')) return read && !path.startsWith('/_relay/');
	if (path === '/api/socket') return read && new URLSearchParams(search).get('role') === 'guest';
	if (path === '/api/version' || path === '/api/search' || path === '/api/facts' || path === '/api/facts/library') return read;
	if (SONG_FILE.test(path)) return read;
	if (path === '/api/photos') return method === 'POST';
	if (path === '/api/photos/mine') return read;
	if (PHOTO.test(path)) return read || method === 'DELETE';
	return false;
}

/** Request headers passed from a phone to the laptop; everything else, cookies and keys included, stays behind. */
export const RELAY_REQUEST_HEADERS = ['accept', 'accept-language', 'content-type', 'if-none-match', 'if-modified-since', 'user-agent'];
/** Response headers passed from the laptop to a phone. */
export const RELAY_RESPONSE_HEADERS = ['cache-control', 'content-language', 'content-type', 'etag', 'last-modified', 'location', 'service-worker-allowed'];

export function pickHeaders(headers: Headers, names: readonly string[]): [string, string][] {
	const out: [string, string][] = [];
	for (const name of names) {
		const value = headers.get(name);
		if (value !== null) out.push([name, value]);
	}
	return out;
}

/** Relay service to laptop. */
export type ToLaptop =
	/** A phone's request: `path` includes the query. Body pieces follow, then `end`. */
	| { t: 'req'; id: string; method: string; path: string; headers: [string, string][] }
	/** A piece of a request body (the bytes ride in the frame). */
	| { t: 'body'; id: string }
	| { t: 'end'; id: string }
	/** The phone gave up waiting. */
	| { t: 'cancel'; id: string }
	/** A phone opened its room socket as channel `ch`. */
	| { t: 'open'; ch: string; path: string; headers: [string, string][] }
	/** A text message from a phone's room socket (the text rides in the frame). */
	| { t: 'msg'; ch: string }
	| { t: 'close'; ch: string };

/** Laptop to relay service. */
export type FromLaptop =
	| { t: 'res'; id: string; status: number; headers: [string, string][] }
	| { t: 'body'; id: string }
	| { t: 'end'; id: string }
	| { t: 'err'; id: string; status: number }
	/** The same text to every channel listed: one frame instead of one per phone. */
	| { t: 'send'; chs: string[] }
	| { t: 'close'; ch: string; code?: number };

export type RelayHeader = ToLaptop | FromLaptop;

/**
 * A frame: 4 bytes giving the header's length (big-endian), the header as JSON, then the payload
 * bytes. One binary WebSocket message per frame, so bodies are never base64-encoded.
 */
export function encodeFrame(header: RelayHeader, payload: Uint8Array | string = new Uint8Array()): Uint8Array<ArrayBuffer> {
	const encoder = new TextEncoder();
	const head = encoder.encode(JSON.stringify(header));
	const body = typeof payload === 'string' ? encoder.encode(payload) : payload;
	const frame = new Uint8Array(4 + head.length + body.length);
	new DataView(frame.buffer).setUint32(0, head.length);
	frame.set(head, 4);
	frame.set(body, 4 + head.length);
	return frame;
}

/** Reads a frame; anything malformed gives null. Checking the header's fields is up to the reader. */
export function decodeFrame(data: ArrayBuffer | Uint8Array): { header: Record<string, unknown>; payload: Uint8Array } | null {
	const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
	if (bytes.length < 4) return null;
	const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
	if (length === 0 || 4 + length > bytes.length) return null;
	try {
		const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length))) as unknown;
		if (typeof header !== 'object' || header === null || Array.isArray(header) || typeof (header as { t?: unknown }).t !== 'string') return null;
		return { header: header as Record<string, unknown>, payload: bytes.subarray(4 + length) };
	} catch {
		return null;
	}
}

/** Splits a body into frames of at most RELAY_CHUNK bytes, then `end`. */
export function bodyFrames(id: string, body: Uint8Array): Uint8Array[] {
	const frames: Uint8Array[] = [];
	for (let start = 0; start < body.length; start += RELAY_CHUNK) frames.push(encodeFrame({ t: 'body', id }, body.subarray(start, start + RELAY_CHUNK)));
	frames.push(encodeFrame({ t: 'end', id }));
	return frames;
}

/** Whether the room's laptop has been away so long that the room ends and its code is freed. */
export function roomExpired(hostSeenAt: number, now: number): boolean {
	return now - hostSeenAt >= RELAY_ROOM_TTL_MS;
}

/**
 * Groups room messages for the relay: the same text to several phones goes as one `send` frame,
 * since the room sends most updates to every phone at once. Each phone still gets its own
 * messages in the order they were sent.
 */
export function groupSends(messages: readonly { ch: string; text: string }[]): { text: string; chs: string[] }[] {
	const groups: { text: string; chs: string[] }[] = [];
	/** The last group each channel is in; a channel's next message may only join a later one. */
	const lastFor = new Map<string, number>();
	for (const { ch, text } of messages) {
		const after = lastFor.get(ch) ?? -1;
		let at = -1;
		for (let i = groups.length - 1; i > after; i--) {
			if (groups[i].text === text && !groups[i].chs.includes(ch)) {
				at = i;
				break;
			}
		}
		if (at < 0) {
			groups.push({ text, chs: [] });
			at = groups.length - 1;
		}
		groups[at].chs.push(ch);
		lastFor.set(ch, at);
	}
	return groups;
}
