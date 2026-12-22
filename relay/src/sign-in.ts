/**
 * Accounts on the relay (Trevor, 2026-12-11: a login so the Vast key, liked songs, history and
 * playlists follow a person; email link only, sent with Cloudflare Email Sending). Rules are in
 * src/lib/core/accounts/accounts.ts; an account's data is its host object (src/host.ts,
 * src/account-data.ts). The Worker (src/index.ts) passes these on:
 *
 *   GET  /signin             the email box (src/sign-in-page.ts), or Sign out when signed in
 *   POST /signin             sends a code and a link to the email, then shows the code box
 *   POST /signin/code        signs this device in with the code
 *   GET  /signin/link        signs in the device that opened the email's link
 *   POST /signout            signs this device out
 *   GET  /api/account        who is signed in here (AccountAnswer), for Settings > Account
 *   POST /api/account/name   renames the account
 *   POST /api/account/signout, DELETE /api/account/devices/<id>, DELETE /api/account
 *   GET  /api/account/likes, POST /api/account/likes   a guest device's Liked songs
 *   GET  /api/account/sung   the account's own sung songs, for a guest device's Sung list
 *
 * One SignIn object per email address, named by a hash of the address, keeps which account the
 * address opens and the codes waiting for it. It never keeps a code or link itself, only hashes.
 */
import { DurableObject } from 'cloudflare:workers';
import {
	accountName,
	CODE_DIGITS,
	canSend,
	firstSignInStep,
	nameFromEmail,
	nextSignInStep,
	normalizeEmail,
	readCode,
	safeBack,
	sessionCookie,
	sessionFromCookie,
	upgradeSignIn,
	useCode,
	useLink,
	withSent,
	type AccountAnswer,
	type SignInState,
	type UseResult
} from '../../src/lib/core/accounts/accounts.ts';
import { hashSecret, relayCodeFromCookie, relayHostCookie, relayHostIdFromCookie } from '../../src/lib/core/joining/relay.ts';
import { readDeviceLikes, type DeviceLike } from '../../src/lib/core/songs/device-likes.ts';
import { screenNameFrom } from '../../src/lib/core/screens/screens.ts';
import type { Env } from './index.ts';
import { wordsFor, type PageWords } from './page-words.ts';
import { codePage, emailPage, returnPage, signedInPage, type SignInProblem } from './sign-in-page.ts';

const STATE_KEY = 'state';

export class SignIn extends DurableObject<Env> {
	private async load(): Promise<SignInState> {
		return upgradeSignIn(await this.ctx.storage.get(STATE_KEY));
	}

	/** Notes an email about to be sent. False when this address had its emails for the hour. */
	async send(codeHash: string, linkHash: string): Promise<boolean> {
		const state = await this.load();
		const now = Date.now();
		if (!canSend(state, now)) return false;
		await this.ctx.storage.put(STATE_KEY, withSent(state, codeHash, linkHash, now));
		return true;
	}

	async code(codeHash: string): Promise<{ ok: boolean; reason?: string; account: string | null }> {
		return this.use((state, now) => useCode(state, codeHash, now));
	}

	async link(linkHash: string): Promise<{ ok: boolean; reason?: string; account: string | null }> {
		return this.use((state, now) => useLink(state, linkHash, now));
	}

	private async use(rule: (state: SignInState, now: number) => UseResult): Promise<{ ok: boolean; reason?: string; account: string | null }> {
		const result = rule(await this.load(), Date.now());
		await this.ctx.storage.put(STATE_KEY, result.state);
		return result.ok ? { ok: true, account: result.state.account } : { ok: false, reason: result.reason, account: null };
	}

	async setAccount(account: string): Promise<void> {
		await this.ctx.storage.put(STATE_KEY, { ...(await this.load()), account });
	}

	/** The account was deleted: this address starts again with nothing. */
	async forget(): Promise<void> {
		await this.ctx.storage.deleteAll();
	}
}

/** The SignIn object's name for an email: a hash, so the address itself is not in object names or links. */
export function emailKey(email: string): Promise<string> {
	return hashSecret(`email:${email}`);
}

function signInObject(env: Env, key: string): DurableObjectStub<SignIn> {
	return env.SIGN_INS.get(env.SIGN_INS.idFromName(key));
}

function hostObject(env: Env, name: string): DurableObjectStub<import('./host.ts').Host> {
	return env.HOSTS.get(env.HOSTS.idFromName(name));
}

/** The person signed in on this request's device: their account (its host object's name) and session id, or null. */
export async function signedIn(request: Request, env: Env): Promise<{ account: string; session: string } | null> {
	const cookie = sessionFromCookie(request.headers.get('cookie'));
	if (!cookie) return null;
	const session = await hashSecret(cookie.secret);
	return (await hostObject(env, cookie.account).hasSession(session)) ? { account: cookie.account, session } : null;
}

/**
 * The host object this device keeps its data in: the account's when signed in, else this
 * browser's own (named by a hash of its host cookie), else null for a browser that has neither.
 */
export async function hostNameFor(request: Request, env: Env): Promise<KnownHost | null> {
	const who = await signedIn(request, env);
	if (who) return { name: who.account, signedIn: true };
	const id = relayHostIdFromCookie(request.headers.get('cookie'));
	return id ? { name: await hashSecret(id), signedIn: false, id } : null;
}

/** The host behind a request: the signed-in account, or the browser's own host id when it is not signed in. */
export type KnownHost = { name: string; signedIn: true } | { name: string; signedIn: false; id: string };

/** The signed-in person's name, for the room-code page's corner. */
export async function signedInName(request: Request, env: Env): Promise<string | null> {
	const who = await signedIn(request, env);
	return who ? ((await hostObject(env, who.account).accountInfo())?.name ?? null) : null;
}

async function form(request: Request): Promise<Record<string, string>> {
	try {
		const data = await request.formData();
		return Object.fromEntries([...data.entries()].filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
	} catch {
		return {};
	}
}

/** The relay's answer for a sign-in page or account request, or null when the path is not one of them. */
export async function accountAnswer(request: Request, env: Env, url: URL, visitor: string): Promise<Response | null> {
	const route = `${request.method} ${url.pathname.replace(/\/$/, '') || '/'}`;
	const words = wordsFor(request);
	switch (route) {
		case 'GET /signin': {
			const back = safeBack(url.searchParams.get('back'));
			// "Change email" carries the count on; a first visit counts from the page it came from.
			const steps = url.searchParams.has('steps')
				? nextSignInStep(url.searchParams.get('steps'))
				: firstSignInStep(request.headers.get('referer'), back, url.origin);
			const who = await signedIn(request, env);
			const info = who ? await hostObject(env, who.account).accountInfo() : null;
			return info ? signedInPage(words, info.name, info.email, back, steps) : emailPage(words, back, { steps });
		}
		case 'POST /signin': {
			const fields = await form(request);
			const back = safeBack(fields.back);
			const steps = nextSignInStep(fields.steps);
			const email = normalizeEmail(fields.email);
			if (!email) return emailPage(words, back, { problem: 'email', email: fields.email ?? '', status: 400, steps });
			if (!(await env.SIGN_IN_LIMIT.limit({ key: visitor })).success) return emailPage(words, back, { problem: 'busy', email, status: 429, steps });
			const sent = await sendSignIn(env, email, url.origin, words);
			if (sent !== 'sent') return emailPage(words, back, { problem: sent, email, status: sent === 'too-many-emails' ? 429 : 502, steps });
			return codePage(words, email, back, null, 200, steps);
		}
		case 'POST /signin/code': {
			const fields = await form(request);
			const back = safeBack(fields.back);
			const steps = nextSignInStep(fields.steps);
			const email = normalizeEmail(fields.email);
			if (!email) return emailPage(words, back, { problem: 'email', status: 400, steps });
			if (!(await env.SIGN_IN_LIMIT.limit({ key: visitor })).success) return codePage(words, email, back, 'busy', 429, steps);
			const code = readCode(fields.code);
			if (!code) return codePage(words, email, back, 'wrong-code', 400, steps);
			const key = await emailKey(email);
			const used = await signInObject(env, key).code(await codeHash(key, code));
			if (!used.ok) return codePage(words, email, back, (used.reason === 'wrong' ? 'wrong-code' : used.reason) as SignInProblem, 400, steps);
			return finish(request, env, key, email, used.account, back, steps);
		}
		case 'GET /signin/link': {
			const key = url.searchParams.get('e') ?? '';
			const token = url.searchParams.get('t') ?? '';
			if (!/^[0-9a-f]{64}$/.test(key) || !/^[A-Za-z0-9_-]{43}$/.test(token)) return emailPage(words, '/', { problem: 'link-expired', status: 400 });
			if (!(await env.SIGN_IN_LIMIT.limit({ key: visitor })).success) return emailPage(words, '/', { problem: 'busy', status: 429 });
			const used = await signInObject(env, key).link(await hashSecret(token));
			if (!used.ok) return emailPage(words, '/', { problem: 'link-expired', status: 400 });
			// The address in the link must be the one the code was sent to; the token alone already proved the mailbox.
			const email = normalizeEmail(url.searchParams.get('m'));
			return finish(request, env, key, email && (await emailKey(email)) === key ? email : '', used.account, '/');
		}
		case 'POST /signout': {
			const fields = await form(request);
			const back = safeBack(fields.back);
			const steps = nextSignInStep(fields.steps);
			if (steps > 0) {
				const headers = new Headers();
				for (const [name, value] of Object.entries(await endSession(request, env))) headers.append(name, value);
				return returnPage(words, back, steps, headers);
			}
			return signOut(request, env, { location: back });
		}
	}
	if (!url.pathname.startsWith('/api/account')) return null;
	return accountApi(request, env, url, route);
}

async function codeHash(key: string, code: string): Promise<string> {
	return hashSecret(`${key}:${code}`);
}

/** Sends the email with a fresh code and link, in the language of the page that asked for it. */
async function sendSignIn(env: Env, email: string, origin: string, words: PageWords): Promise<'sent' | 'too-many-emails' | 'send-failed'> {
	const key = await emailKey(email);
	const code = randomCode();
	const token = randomSecret();
	if (!(await signInObject(env, key).send(await codeHash(key, code), await hashSecret(token)))) return 'too-many-emails';
	// The address rides along only so a brand new account knows its email; the token alone signs in.
	const link = `${origin}/signin/link?e=${key}&t=${token}&m=${encodeURIComponent(email)}`;
	try {
		await env.EMAIL.send({
			from: { email: env.EMAIL_FROM, name: 'Songbird' },
			to: email,
			...signInEmail(words, code, link)
		});
		return 'sent';
	} catch (error) {
		console.log('[sign-in] email not sent', error instanceof Error ? error.message : String(error));
		return 'send-failed';
	}
}

export function signInEmail(words: PageWords, code: string, link: string): { subject: string; text: string; html: string } {
	const { messages } = words;
	return {
		subject: messages.account_email_subject,
		text: `${messages.account_email_body}\n\n${code}\n\n${messages.account_email_button}: ${link}\n\n${messages.account_email_ignore}`,
		html: emailHtml(words, code, link)
	};
}

function emailHtml({ lang, messages }: PageWords, code: string, link: string): string {
	const esc = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
	// Mail apps ignore style sheets and custom properties, so the colours are written out here. They are
	// the app's tokens (src/lib/ui/kit/tokens.css: --bg, --text, --pink, --gold, --accent, --accent-ink, --muted).
	return `<!doctype html><html lang="${lang}"><body style="margin:0;padding:24px;background:#120a1f;font-family:Arial,sans-serif;color:#f6f0ff">
<div style="max-width:520px;margin:0 auto">
<p style="font-size:30px;color:#ff8fbf;margin:0 0 16px">Songbird</p>
<p style="font-size:18px;line-height:1.5;margin:0 0 16px">${esc(messages.account_email_body)}</p>
<p style="font-size:36px;font-weight:700;letter-spacing:6px;color:#ffd166;margin:0 0 20px">${esc(code)}</p>
<p style="margin:0 0 20px"><a href="${esc(link)}" style="display:inline-block;padding:14px 28px;border-radius:999px;background:#ff4f9a;color:#1d0a14;font-weight:700;font-size:18px;text-decoration:none">${esc(messages.account_email_button)}</a></p>
<p style="font-size:15px;line-height:1.5;color:#c9bce3;margin:0">${esc(messages.account_email_ignore)}</p>
</div></body></html>`;
}

/**
 * Signs this device in to the account the email opens, making the account when the address has
 * none: the device's own host object becomes it, so a host who signs up keeps everything. A device
 * that kept data of its own and signs in to an account that already exists brings that data in
 * (src/account-data.ts), and the room it started, if one is open, keeps its library in the account
 * from then on.
 */
/** Signs the device in; `steps` (see sign-in-page.ts) takes it back through history to the page that opened sign-in. */
async function finish(request: Request, env: Env, key: string, email: string, account: string | null, back: string, steps = 0): Promise<Response> {
	const words = wordsFor(request);
	const cookies = request.headers.get('cookie');
	const deviceId = relayHostIdFromCookie(cookies);
	const deviceHost = deviceId ? await hashSecret(deviceId) : null;
	const before = await signedIn(request, env);
	if (before && before.account !== account) await hostObject(env, before.account).endSession(before.session);
	if (!account) {
		// A link opened from a new address with no `m` cannot name the account: it was made from a code. Rare; ask again.
		if (!email) return emailPage(words, back, { problem: 'link-expired', status: 400, steps });
		account = deviceHost ?? (await hashSecret(randomSecret()));
		await hostObject(env, account).startAccount(email, nameFromEmail(email));
		await signInObject(env, key).setAccount(account);
	} else if (deviceHost && deviceHost !== account) {
		await bringIn(env, deviceHost, account, relayCodeFromCookie(cookies));
	}
	const secret = randomSecret();
	await hostObject(env, account).addSession(await hashSecret(secret), screenNameFrom(request.headers.get('user-agent') ?? ''));
	const headers = new Headers({ location: back, 'cache-control': 'no-store' });
	headers.append('set-cookie', sessionCookie({ account, secret }));
	// The session is now this device's only key to the account's data.
	if (deviceId) headers.append('set-cookie', relayHostCookie(null));
	if (steps > 0) {
		headers.delete('location');
		return returnPage(words, back, steps, headers);
	}
	return new Response(null, { status: 303, headers });
}

/** Adds a device's own data to the account, moves its open room over, and deletes the device's copy. */
async function bringIn(env: Env, from: string, to: string, roomCode: string | null): Promise<void> {
	const device = hostObject(env, from);
	await hostObject(env, to).bringIn(await device.exportData());
	if (roomCode) await env.ROOMS.get(env.ROOMS.idFromName(roomCode)).changeHost(from, to);
	await device.deleteAll();
}

/** Ends this device's session; the cookie that forgets it. */
async function endSession(request: Request, env: Env): Promise<{ 'set-cookie': string }> {
	const who = await signedIn(request, env);
	if (who) await hostObject(env, who.account).endSession(who.session);
	return { 'set-cookie': sessionCookie(null) };
}

async function signOut(request: Request, env: Env, extra: Record<string, string> = {}, status = 303): Promise<Response> {
	const forget = await endSession(request, env);
	return new Response(status === 303 ? null : JSON.stringify({ signedIn: false }), {
		status,
		headers: { ...forget, 'cache-control': 'no-store', ...(status === 303 ? {} : { 'content-type': 'application/json' }), ...extra }
	});
}

async function accountApi(request: Request, env: Env, url: URL, route: string): Promise<Response> {
	const who = await signedIn(request, env);
	if (route === 'GET /api/account') {
		const view = who ? await hostObject(env, who.account).accountView(who.session) : null;
		return Response.json((view ?? { signedIn: false }) satisfies AccountAnswer, { headers: { 'cache-control': 'no-store' } });
	}
	if (!who) return Response.json({ error: 'signed-out' }, { status: 401 });
	const host = hostObject(env, who.account);
	if (route === 'POST /api/account/name') {
		const name = accountName(((await request.json().catch(() => ({}))) as { name?: unknown }).name);
		if (!name) return Response.json({ error: 'name' }, { status: 400 });
		await host.renameAccount(name);
		return Response.json(await host.accountView(who.session));
	}
	if (route === 'POST /api/account/signout') return signOut(request, env, {}, 200);
	const device = /^DELETE \/api\/account\/devices\/([0-9a-f]{64})$/.exec(route)?.[1];
	if (device) {
		if (device === who.session) return signOut(request, env, {}, 200);
		await host.endSession(device);
		return Response.json(await host.accountView(who.session));
	}
	if (route === 'DELETE /api/account') {
		const info = await host.accountInfo();
		if (info) await signInObject(env, await emailKey(info.email)).forget();
		await host.deleteAll();
		return new Response(JSON.stringify({ signedIn: false }), { headers: { 'set-cookie': sessionCookie(null), 'content-type': 'application/json', 'cache-control': 'no-store' } });
	}
	if (route === 'GET /api/account/sung') return Response.json({ nights: await host.ownSung() }, { headers: { 'cache-control': 'no-store' } });
	if (route === 'GET /api/account/likes') return Response.json({ likes: await host.likes() }, { headers: { 'cache-control': 'no-store' } });
	if (route === 'POST /api/account/likes') {
		const body = (await request.json().catch(() => ({}))) as { changes?: unknown };
		const changes = readLikeChanges(body.changes);
		if (!changes) return Response.json({ error: 'likes' }, { status: 400 });
		const likes = await host.like(changes);
		// The account may be hosting the room this device is in; that room then sees the like too.
		const code = relayCodeFromCookie(request.headers.get('cookie'));
		if (code) await env.ROOMS.get(env.ROOMS.idFromName(code)).hostLibraryChanged(who.account);
		return Response.json({ likes });
	}
	return Response.json({ error: 'not-found' }, { status: 404 });
}

/** Most likes one request may change: a whole device's likes the first time it signs in (our own bound). */
const MAX_LIKE_CHANGES = 5000;

function readLikeChanges(value: unknown): { like: DeviceLike; on: boolean }[] | null {
	if (!Array.isArray(value) || value.length > MAX_LIKE_CHANGES) return null;
	const likes = readDeviceLikes(JSON.stringify(value.map((change) => (change as { like?: unknown })?.like)));
	if (likes.length !== value.length) return null;
	return likes.map((like, i) => ({ like, on: (value[i] as { on?: unknown }).on !== false }));
}

function randomCode(): string {
	const below = 10 ** CODE_DIGITS;
	// Rejection sampling keeps every code equally likely.
	const limit = Math.floor(2 ** 32 / below) * below;
	const value = new Uint32Array(1);
	do crypto.getRandomValues(value);
	while (value[0] >= limit);
	return String(value[0] % below).padStart(CODE_DIGITS, '0');
}

function randomSecret(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
