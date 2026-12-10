/**
 * Screens that show the Soundstage by themselves (Trevor, 2026-12-06: casting to TVs, "go ahead
 * with this"; research https://claude.ai/artifact/FfiFKbbfxF4VXfFdnmg6eU, approved mockups
 * https://claude.ai/artifact/VLWfT6pyeUxzx12P2t55zp). Any screen with a web browser opens /show,
 * gets a short code there, and the host types that code on the host screen. The screen then joins
 * the room as a Soundstage with a key of its own that admits a Soundstage only, never the host
 * screen. The host's own object remembers it, so the screen comes back by itself in the host's
 * later rooms until the host removes it.
 */
import { clipGraphemes } from '../languages/text.ts';

/** Where a screen waits for a code. */
export const SHOW_PATH = '/show';
/** Digits in a code: four, typed on the host screen (our own choice, as on the mockups). */
export const PAIR_CODE_LENGTH = 4;
/**
 * How long a code stays good. Ten minutes is our own choice: long enough to walk from the screen
 * to the host device, short enough that an old code photo is useless. Each code works once.
 */
export const PAIR_CODE_TTL_MS = 10 * 60 * 1000;
/** How often the waiting page asks for news (our own choice: a code typed shows within 2 s). */
export const SHOW_POLL_MS = 2000;
/** Most characters in a screen's name, counted as people see them. */
export const SCREEN_NAME_MAX = 40;
/** The cookie that names a screen; long-lived, like the host's (relay.ts HOST_COOKIE_SECONDS). */
export const SCREEN_COOKIE = 'songbird_screen';
const SCREEN_COOKIE_SECONDS = 400 * 24 * 60 * 60;

/**
 * A screen as the host sees it: its id (a hash, never its cookie), its name, whether it shows the
 * Soundstage now, and whether it plays the song (outputs.ts; kept with the screen, so it lasts into
 * the host's later rooms; missing means on).
 */
export interface ScreenInfo {
	id: string;
	name: string;
	online?: boolean;
	sound?: boolean;
}

/** What /api/screen answers a waiting screen: a code to show, or the key to join the room with. */
export type ShowAnswer = { kind: 'code'; code: string; expiresAt: number } | { kind: 'room'; key: string };

/** A new code. `random` gives a whole number below its argument, from a secure source. */
export function newPairCode(random: (below: number) => number): string {
	let code = '';
	for (let i = 0; i < PAIR_CODE_LENGTH; i++) code += String(random(10));
	return code;
}

/** A code as typed, with spaces and dashes left out, or null when it is not four digits. */
export function readPairCode(typed: unknown): string | null {
	if (typeof typed !== 'string') return null;
	const digits = typed.replace(/[\s-]/g, '');
	return new RegExp(`^\\d{${PAIR_CODE_LENGTH}}$`).test(digits) ? digits : null;
}

export function pairCodeExpired(expiresAt: number, now: number): boolean {
	return now >= expiresAt;
}

/**
 * The address in the waiting screen's QR. It opens the room page, which takes the host to the
 * host screen with the code filled in; a guest's device just sees the room.
 */
export function screenAddUrl(origin: string, code: string): string {
	const url = new URL('/', origin);
	url.searchParams.set('screen', code);
	return url.toString();
}

/** A name typed for a screen: trimmed and clipped, or null when nothing is left. */
export function parseScreenName(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const name = clipGraphemes(value.replace(/\s+/g, ' ').trim(), SCREEN_NAME_MAX);
	return name || null;
}

/**
 * A first name for a screen from its browser's user agent: the device for TVs and game consoles
 * (product names, which stay the same in every language), else the browser and the system joined by
 * a middle dot. The host can rename it, so a wrong guess costs little. Fire TV models start with
 * AFT (https://developer.amazon.com/docs/fire-tv/user-agent-strings.html) and WebKit's PlayStation
 * port says "PlayStation" (https://trac.webkit.org/r275590); the other patterns are our own reading
 * of common user agents, to be checked on real devices.
 */
export function screenNameFrom(userAgent: string): string {
	const devices: [RegExp, string][] = [
		[/PlayStation 5/i, 'PlayStation 5'],
		[/PlayStation/i, 'PlayStation'],
		[/Xbox/i, 'Xbox'],
		[/\bAFT[A-Z0-9]/, 'Fire TV'],
		[/CrKey/, 'Chromecast'],
		[/Google ?TV|Android TV|BRAVIA/i, 'Google TV'],
		[/Tizen/i, 'Samsung Smart TV'],
		[/Web0S|webOS/i, 'LG Smart TV'],
		[/Roku/i, 'Roku']
	];
	for (const [pattern, name] of devices) if (pattern.test(userAgent)) return name;
	const browser = /Edg\//.test(userAgent)
		? 'Edge'
		: /Silk\//.test(userAgent)
			? 'Silk'
			: /Firefox\//.test(userAgent)
				? 'Firefox'
				: /Chrome\//.test(userAgent)
					? 'Chrome'
					: /Safari\//.test(userAgent)
						? 'Safari'
						: '';
	const system = /iPhone/.test(userAgent)
		? 'iPhone'
		: /iPad/.test(userAgent)
			? 'iPad'
			: /Android/.test(userAgent)
				? 'Android'
				: /CrOS/.test(userAgent)
					? 'ChromeOS'
					: /Mac OS X|Macintosh/.test(userAgent)
						? 'macOS'
						: /Windows/.test(userAgent)
							? 'Windows'
							: /Linux/.test(userAgent)
								? 'Linux'
								: '';
	return [browser, system].filter(Boolean).join(' on ') || 'Browser';
}

/** The host's remembered screens with one added, or renamed if it is there already (keeping its sound choice). */
export function withScreen(screens: readonly ScreenInfo[], screen: ScreenInfo): ScreenInfo[] {
	const kept = { id: screen.id, name: screen.name };
	return screens.some((s) => s.id === screen.id)
		? screens.map((s) => (s.id === screen.id ? { ...kept, ...(s.sound === false ? { sound: false } : {}) } : s))
		: [...screens, kept];
}

/** The remembered screens with one's sound turned on or off; only "off" is kept, since on is the default. */
export function withScreenSound(screens: readonly ScreenInfo[], id: string, on: boolean): ScreenInfo[] {
	return screens.map((s) => (s.id === id ? { id: s.id, name: s.name, ...(on ? {} : { sound: false }) } : s));
}

/** The remembered screens as stored, dropping anything that is not one. */
export function parseScreens(value: unknown): ScreenInfo[] {
	if (!Array.isArray(value)) return [];
	const screens: ScreenInfo[] = [];
	for (const item of value) {
		if (!item || typeof item !== 'object') continue;
		const { id, name, sound } = item as Record<string, unknown>;
		const parsed = parseScreenName(name);
		if (typeof id === 'string' && /^[0-9a-f]{64}$/.test(id) && parsed && !screens.some((s) => s.id === id))
			screens.push({ id, name: parsed, ...(sound === false ? { sound: false } : {}) });
	}
	return screens;
}

/** The Set-Cookie value that names a screen. */
export function screenCookie(id: string): string {
	return `${SCREEN_COOKIE}=${id}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${SCREEN_COOKIE_SECONDS}`;
}

/** The screen's own id from the Cookie header, or null. */
export function screenIdFromCookie(cookie: string | null): string | null {
	const match = new RegExp(`(?:^|;\\s*)${SCREEN_COOKIE}=([A-Za-z0-9_-]{20,64})`).exec(cookie ?? '');
	return match ? match[1] : null;
}

/**
 * A Soundstage opened from /show carries `screen=1` beside its key, so it goes back to /show, not to
 * the room-code page, when its room ends or the host removes it.
 */
export function fromShowPage(hash: string): boolean {
	return /(?:^#|&)screen=1(?:&|$)/.test(hash);
}
