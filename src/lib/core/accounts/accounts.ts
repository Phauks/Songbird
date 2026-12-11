/**
 * Accounts: sign in with an email, so a person's liked songs, playlists, history, settings and
 * rented GPU key follow them to every device they sign in on (Trevor, 2026-12-11: "they don't
 * have to retype API keys between different devices ... get access to their saved songs and
 * playlists from other locations"). Sign-in is by email only, with no password: Songbird mails a
 * 6-digit code and a link (Trevor, 2026-12-11: passkeys are "inaccessible to most ppl"; "I don't
 * mind an email link"). The relay keeps the rules' state (relay/src/sign-in.ts, relay/src/host.ts).
 *
 * The code is typed on the screen that asked; the link signs in whichever device opens it. A screen
 * that signed in by itself once the link was opened elsewhere would let a stranger ask for a link
 * to someone's email from their own screen and be let in when that person tapped it (our own
 * reasoning; the same attack is why such links are bound to the device that opens them).
 */
import { readCookie } from '../joining/relay.ts';

/** How long a code and its link work after they are sent. */
export const SIGN_IN_TTL_MS = 15 * 60 * 1000;
/** Digits in the emailed code. With MAX_CODE_TRIES a guess succeeds once in 200,000 (our own figure). */
export const CODE_DIGITS = 6;
/** Wrong codes before every waiting code for that email stops working. */
export const MAX_CODE_TRIES = 5;
/** Emails one address can be sent in an hour, so the relay cannot be used to flood a mailbox. */
export const MAX_SENDS_PER_HOUR = 5;
/** Codes kept waiting at once for one email: an earlier email still works until it expires. */
const MAX_PENDING = 3;
const HOUR_MS = 60 * 60 * 1000;
/** The longest address mail systems carry (RFC 5321's 256-character path, less its brackets). */
export const MAX_EMAIL_LENGTH = 254;
/** The longest name a person can give their account, the same as a guest's name in a room. */
export const MAX_ACCOUNT_NAME = 40;

/** The email in a form people type, made the same for every way it is typed, or null if it can't be one. */
export function normalizeEmail(text: unknown): string | null {
	if (typeof text !== 'string') return null;
	const email = text.trim().toLowerCase();
	if (email.length > MAX_EMAIL_LENGTH) return null;
	// One @, something before it, a dot in the domain, and no spaces: enough to catch typing mistakes.
	// Whether it really receives mail only the email itself can show.
	return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** A typed code with spaces or dashes taken out, or null if it can't be one. */
export function readCode(text: unknown): string | null {
	if (typeof text !== 'string') return null;
	const code = text.replace(/[\s-]/g, '');
	return new RegExp(`^\\d{${CODE_DIGITS}}$`).test(code) ? code : null;
}

/** One sent email: hashes of its code and link token, never the code or token themselves. */
export interface PendingSignIn {
	codeHash: string;
	linkHash: string;
	at: number;
	used: boolean;
}

/** What the relay keeps for one email address. */
export interface SignInState {
	/** The account this email signs in to (its host object's name), once one was made. */
	account: string | null;
	pending: PendingSignIn[];
	/** Wrong codes typed since the last email was sent. */
	tries: number;
	/** When emails were sent, for MAX_SENDS_PER_HOUR. */
	sends: number[];
}

export function emptySignIn(): SignInState {
	return { account: null, pending: [], tries: 0, sends: [] };
}

/** A stored state as the current rules expect it, whatever it held. */
export function upgradeSignIn(saved: unknown): SignInState {
	const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<SignInState>;
	return {
		account: typeof s.account === 'string' ? s.account : null,
		pending: Array.isArray(s.pending) ? s.pending : [],
		tries: typeof s.tries === 'number' ? s.tries : 0,
		sends: Array.isArray(s.sends) ? s.sends.filter((at) => typeof at === 'number') : []
	};
}

function live(pending: PendingSignIn, now: number): boolean {
	return !pending.used && now - pending.at < SIGN_IN_TTL_MS;
}

/** Whether another email may go to this address now. */
export function canSend(state: SignInState, now: number): boolean {
	return state.sends.filter((at) => now - at < HOUR_MS).length < MAX_SENDS_PER_HOUR;
}

/** The state after an email with this code and link was sent. A new email gives five new tries. */
export function withSent(state: SignInState, codeHash: string, linkHash: string, now: number): SignInState {
	const pending = [...state.pending.filter((p) => live(p, now)), { codeHash, linkHash, at: now, used: false }].slice(-MAX_PENDING);
	return { ...state, pending, tries: 0, sends: [...state.sends.filter((at) => now - at < HOUR_MS), now] };
}

export type UseResult = { ok: true; state: SignInState } | { ok: false; state: SignInState; reason: 'wrong' | 'expired' | 'tries' };

/** A typed code: right once, within its time, and while fewer than MAX_CODE_TRIES wrong codes were typed. */
export function useCode(state: SignInState, codeHash: string, now: number): UseResult {
	const waiting = state.pending.filter((p) => live(p, now));
	if (waiting.length === 0) return { ok: false, state, reason: 'expired' };
	if (state.tries >= MAX_CODE_TRIES) return { ok: false, state, reason: 'tries' };
	const match = waiting.find((p) => p.codeHash === codeHash);
	if (!match) {
		const tries = state.tries + 1;
		return { ok: false, state: { ...state, tries }, reason: tries >= MAX_CODE_TRIES ? 'tries' : 'wrong' };
	}
	return { ok: true, state: used(state, match) };
}

/** An opened link: works once, within its time. Wrong codes typed elsewhere do not stop it. */
export function useLink(state: SignInState, linkHash: string, now: number): UseResult {
	const match = state.pending.find((p) => p.linkHash === linkHash);
	if (!match || !live(match, now)) return { ok: false, state, reason: 'expired' };
	return { ok: true, state: used(state, match) };
}

/** Signing in uses up every email sent so far: an older code must not work after a newer one did. */
function used(state: SignInState, _match: PendingSignIn): SignInState {
	return { ...state, pending: state.pending.map((p) => ({ ...p, used: true })), tries: 0 };
}

/** The account's own details, kept in its host object. */
export interface AccountInfo {
	email: string;
	name: string;
	at: number;
}

/** A name as the account keeps it: trimmed, at most MAX_ACCOUNT_NAME characters. */
export function accountName(text: unknown): string | null {
	if (typeof text !== 'string') return null;
	const name = text.trim().replace(/\s+/g, ' ');
	return name ? [...name].slice(0, MAX_ACCOUNT_NAME).join('') : null;
}

/** One signed-in device. `id` is a hash of the secret in that device's cookie. */
export interface AccountSession {
	id: string;
	device: string;
	at: number;
	lastAt: number;
}

/** How often a session's "last used" time is written: once a day is enough to show (our own choice). */
export const SESSION_TOUCH_MS = 24 * 60 * 60 * 1000;

export function withSession(sessions: readonly AccountSession[], session: AccountSession): AccountSession[] {
	return [...sessions.filter((s) => s.id !== session.id), session];
}

export function withoutSession(sessions: readonly AccountSession[], id: string): AccountSession[] {
	return sessions.filter((s) => s.id !== id);
}

/** The sessions with this one's last use moved to now, when it was last written long enough ago; null when nothing changes. */
export function touchedSession(sessions: readonly AccountSession[], id: string, now: number): AccountSession[] | null {
	const session = sessions.find((s) => s.id === id);
	if (!session || now - session.lastAt < SESSION_TOUCH_MS) return null;
	return sessions.map((s) => (s.id === id ? { ...s, lastAt: now } : s));
}

export const SESSION_COOKIE = 'songbird_session';
/** 400 days, the longest Chrome keeps a cookie (https://developer.chrome.com/blog/cookie-max-age-expires). */
const SESSION_SECONDS = 400 * 24 * 60 * 60;
const HOST_NAME = /^[0-9a-f]{64}$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;

/** The account (its host object's name) and the session secret in a request's cookie header, or null. */
export function sessionFromCookie(header: string | null): { account: string; secret: string } | null {
	const value = readCookie(header, SESSION_COOKIE);
	const [account, secret, ...rest] = (value ?? '').split('.');
	if (rest.length || !account || !secret || !HOST_NAME.test(account) || !SECRET.test(secret)) return null;
	return { account, secret };
}

/** The Set-Cookie value that signs this device in, or out (null). */
export function sessionCookie(session: { account: string; secret: string } | null): string {
	const base = `${SESSION_COOKIE}=${session ? `${session.account}.${session.secret}` : ''}; Path=/; Secure; HttpOnly; SameSite=Lax`;
	return session ? `${base}; Max-Age=${SESSION_SECONDS}` : `${base}; Max-Age=0`;
}

/** What a screen hears about the person signed in on it (GET /api/account). */
export interface AccountView {
	signedIn: true;
	email: string;
	name: string;
	/** Sessions, with `current` on this device's own. */
	devices: { id: string; device: string; at: number; lastAt: number; current: boolean }[];
	saved: { liked: number; playlists: number; sessions: number; gpuKey: boolean };
}

export type AccountAnswer = AccountView | { signedIn: false };

/** Pages a sign-in may return to: the room-code page, the host screen and the Soundstage. Anything else goes to the room-code page. */
export function safeBack(text: unknown): string {
	return typeof text === 'string' && /^\/(admin|stage)?$/.test(text) ? text : '/';
}

/** A name for a new account, from the part of the email before the @, until the person gives one. */
export function nameFromEmail(email: string): string {
	return accountName(email.split('@')[0]?.replace(/[._+-]+/g, ' ')) ?? email;
}

/**
 * The sign-in pages step back through history to the page that opened them, rather than opening it
 * again on top, so Back on that page never lands on a sign-in page (Trevor, 2026-12-11: going back
 * "tries to go back to login pages and the like"; core/navigation/back.ts). Each sign-in page
 * carries how many sign-in pages are in history since that page, counting itself: 1 for the first,
 * one more for each form sent from it. 0 means the sign-in did not open from `back` (a link in the
 * email, a typed address), and its pages then open `back` as they did.
 */
export const MAX_SIGN_IN_STEPS = 50;

/** The first sign-in page: 1 when it opened from `back` on this site (its Referer), else 0. */
export function firstSignInStep(referrer: string | null, back: string, origin: string): number {
	if (!referrer) return 0;
	try {
		const from = new URL(referrer);
		return from.origin === origin && from.pathname === back ? 1 : 0;
	} catch {
		return 0;
	}
}

/** The steps a page sent from a sign-in page carries: one more, or 0 when the count was lost or never began. */
export function nextSignInStep(sent: unknown): number {
	const steps = typeof sent === 'string' && /^\d{1,3}$/.test(sent) ? Number(sent) : 0;
	return steps > 0 && steps < MAX_SIGN_IN_STEPS ? steps + 1 : 0;
}
