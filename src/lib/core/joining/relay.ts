/**
 * The Songbird relay's shared rules: room codes, cookies and the host key hash (relay/, a
 * Cloudflare Worker with one Durable Object per room, which runs the room itself). Design:
 * https://claude.ai/artifact/WARtJTdQzQMcV5ySUoZqKz (approved by Trevor, 2026-12-04). Every guest
 * joins this way (Trevor, 2026-12-04: "I don't want a wi-fi only room, let's just have it all go
 * through the durable object").
 *
 * Room codes are made on demand when a room starts, and end with it (Trevor, 2026-12-04: "i don't
 * think assigning a permanent id is a good idea, just create on demand?").
 */

/** Relay codes use the room-code letters, with no easily confused ones (no I, L, O). */
export const RELAY_CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
/** Six letters: 23^6, about 148 million codes, each alive for one night (our own choice). */
export const RELAY_CODE_LENGTH = 6;
/** A room its host has not reached for this long is deleted and its code is free again. */
export const RELAY_ROOM_TTL_MS = 12 * 60 * 60 * 1000;
/** The cookie that tells the relay which room a phone is in. */
export const RELAY_COOKIE = 'songbird_room';
/** Phones join at /join/<CODE> (Trevor, 2026-12-04: "url should likely be /join/[code]"). */
export const RELAY_JOIN_PATH = '/join/';

/** The address phones open for a room code, such as https://songbird.trevorgoldsmith.dev/join/KXPTRM. */
export function relayJoinUrl(relay: string, code: string): string {
	return new URL(`${RELAY_JOIN_PATH}${code}`, relay).toString();
}
/**
 * Marks a page the relay made itself (the room-code page). The phone page's service worker shows
 * such a page as it is instead of the saved room page (`pageAnswer` in install.ts).
 */
export const RELAY_PAGE_HEADER = 'x-relay-page';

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

/**
 * A code as every screen, share text and QR picture shows it: two halves with a space between,
 * "KXP TRM", so it is easier to read and remember. One format everywhere (Trevor 2026-12-05:
 * "if it has a gap, everywhere needs it"); links keep the plain six letters. A code of any other
 * length stays whole.
 */
export function showRelayCode(code: string): string {
	return code.length === RELAY_CODE_LENGTH ? `${code.slice(0, RELAY_CODE_LENGTH / 2)} ${code.slice(RELAY_CODE_LENGTH / 2)}` : code;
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

/** Whether the room's host has been away so long that the room ends and its code is freed. */
export function roomExpired(hostSeenAt: number, now: number): boolean {
	return now - hostSeenAt >= RELAY_ROOM_TTL_MS;
}
