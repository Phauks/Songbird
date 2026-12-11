import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { hashSecret } from '../../src/lib/core/joining/relay.ts';
import { emptyLibrary, saveSong, type Library } from '../../src/lib/core/songs/library.ts';
import { DEMO_SONGS } from '../../src/lib/core/songs/songs.ts';
import { emailKey } from '../src/sign-in.ts';
import { PROTOCOL_VERSION } from '../../src/lib/core/updates/version.ts';
import type { QueueEntry } from '../../src/lib/core/room/queue.ts';
import type { NightView } from '../../src/lib/core/songs/library.ts';

const ORIGIN = 'https://songbird.trevorgoldsmith.dev';
let visitors = 0;
const TOKEN = 'T'.repeat(43);

/** A fresh address for each request, so the per-address limits never trip. */
function headers(cookie?: string): Record<string, string> {
	const h: Record<string, string> = { 'cf-connecting-ip': `10.1.0.${++visitors}`, 'user-agent': 'Mozilla/5.0 (Linux; Android 15; Pixel 8) Chrome/131.0 Mobile Safari/537.36' };
	if (cookie) h.cookie = cookie;
	return h;
}

/** Plants an email's code and link as if it was just sent, since tests can't read the mail. */
async function sent(email: string, code: string, token = TOKEN): Promise<string> {
	const key = await emailKey(email);
	const stub = env.SIGN_INS.get(env.SIGN_INS.idFromName(key));
	expect(await stub.send(await hashSecret(`${key}:${code}`), await hashSecret(token))).toBe(true);
	return key;
}

async function typeCode(email: string, code: string, cookie?: string, back = '/'): Promise<Response> {
	return SELF.fetch(`${ORIGIN}/signin/code`, { method: 'POST', redirect: 'manual', headers: headers(cookie), body: new URLSearchParams({ email, code, back }) });
}

function cookiesOf(response: Response): Record<string, string> {
	return Object.fromEntries(response.headers.getSetCookie().map((line) => line.split(';')[0].split(/=(.*)/s).slice(0, 2) as [string, string]));
}

async function startNight(cookie?: string): Promise<{ hostCookie?: string; roomCookie: string }> {
	const response = await SELF.fetch(`${ORIGIN}/host`, { method: 'POST', redirect: 'manual', headers: headers(cookie) });
	expect(response.status).toBe(303);
	const set = cookiesOf(response);
	return { hostCookie: set.songbird_host ? `songbird_host=${set.songbird_host}` : undefined, roomCookie: `songbird_room=${set.songbird_room}` };
}

async function account(cookie: string): Promise<Record<string, unknown>> {
	return (await (await SELF.fetch(`${ORIGIN}/api/account`, { headers: headers(cookie) })).json()) as Record<string, unknown>;
}

function hostOf(name: string) {
	return env.HOSTS.get(env.HOSTS.idFromName(name));
}

describe('signing in with an email', () => {
	it('shows the email box, and checks the address', async () => {
		const page = await SELF.fetch(`${ORIGIN}/signin?back=/admin`, { headers: headers() });
		const html = await page.text();
		expect(html).toContain('action="/signin"');
		expect(html).toContain('name="back" value="/admin"');
		const bad = await SELF.fetch(`${ORIGIN}/signin`, { method: 'POST', headers: headers(), body: new URLSearchParams({ email: 'not an email' }) });
		expect(bad.status).toBe(400);
		expect(await bad.text()).toContain('aria-invalid="true"');
	});

	it('sends the email and shows the code box', async () => {
		const response = await SELF.fetch(`${ORIGIN}/signin`, { method: 'POST', headers: headers(), body: new URLSearchParams({ email: 'mail@example.com', back: '/admin' }) });
		expect(response.status).toBe(200);
		const html = await response.text();
		expect(html).toContain('action="/signin/code"');
		expect(html).toContain('value="mail@example.com"');
	});

	it('makes an account from a code, adopting this browser\'s host data', async () => {
		const night = await startNight();
		const hostId = night.hostCookie!.split('=')[1];
		const hostName = await hashSecret(hostId);
		const library: Library = { ...emptyLibrary(), songs: { [saveSong(DEMO_SONGS[0]).key]: saveSong(DEMO_SONGS[0]) }, favorites: [{ key: saveSong(DEMO_SONGS[0]).key, by: ['Trevor'], at: 1 }] };
		await hostOf(hostName).saveLibrary(library);

		await sent('new.host@example.com', '123456');
		const response = await typeCode('New.Host@Example.com ', '123 456', `${night.hostCookie}; ${night.roomCookie}`, '/admin');
		expect(response.status).toBe(303);
		expect(response.headers.get('location')).toBe('/admin');
		const set = cookiesOf(response);
		expect(set.songbird_host).toBe('');
		const session = `songbird_session=${set.songbird_session}`;
		expect(set.songbird_session.split('.')[0]).toBe(hostName);

		const view = await account(session);
		expect(view).toMatchObject({ signedIn: true, email: 'new.host@example.com', name: 'new host', saved: { liked: 1, gpuKey: false } });
		expect((view.devices as { device: string; current: boolean }[])[0]).toMatchObject({ device: 'Chrome on Android', current: true });

		// The room-code page names the person, and the next room keeps its data in the account.
		expect(await (await SELF.fetch(`${ORIGIN}/host`, { headers: headers(session) })).text()).toContain('new host');
		const next = await startNight(session);
		expect(next.hostCookie).toBeUndefined();
		const code = next.roomCookie.split('=')[1];
		expect(await env.ROOMS.get(env.ROOMS.idFromName(code)).startedBy(hostName)).toBe(true);
	});

	it('brings a second device\'s own data into the account and moves its room', async () => {
		await sent('two@example.com', '111111');
		const first = cookiesOf(await typeCode('two@example.com', '111111'));
		const accountName = first.songbird_session.split('.')[0];

		const other = await startNight();
		const otherName = await hashSecret(other.hostCookie!.split('=')[1]);
		const song = saveSong(DEMO_SONGS[1]);
		await hostOf(otherName).saveLibrary({ ...emptyLibrary(), songs: { [song.key]: song }, favorites: [{ key: song.key, by: ['Sam'], at: 5 }] });

		await sent('two@example.com', '222222');
		const second = await typeCode('two@example.com', '222222', `${other.hostCookie}; ${other.roomCookie}`);
		expect(second.status).toBe(303);
		expect(cookiesOf(second).songbird_session.split('.')[0]).toBe(accountName);
		const merged = (await hostOf(accountName).library()) as unknown as Library;
		expect(merged.favorites.map((f) => f.key)).toContain(song.key);
		const code = other.roomCookie.split('=')[1];
		expect(await env.ROOMS.get(env.ROOMS.idFromName(code)).startedBy(accountName)).toBe(true);
		expect(await hostOf(otherName).accountInfo()).toBeNull();
		expect(((await hostOf(otherName).library()) as unknown as Library).favorites).toEqual([]);
		expect(((await account(`songbird_session=${first.songbird_session}`)).devices as unknown[]).length).toBe(2);
	});

	it('steps back through history to the page that opened sign-in, so Back there skips the sign-in pages', async () => {
		// Opened from the host screen: the email page is the first sign-in page in history.
		const first = await SELF.fetch(`${ORIGIN}/signin?back=/admin`, { headers: { ...headers(), referer: `${ORIGIN}/admin` } });
		const html = await first.text();
		expect(html).toContain('name="steps" value="1"');
		expect(html).toContain('data-steps="1"');
		// The code page is the second, and "Change email" carries the count on.
		const code = await SELF.fetch(`${ORIGIN}/signin`, { method: 'POST', headers: headers(), body: new URLSearchParams({ email: 'steps@example.com', back: '/admin', steps: '1' }) });
		const codeHtml = await code.text();
		expect(codeHtml).toContain('name="steps" value="2"');
		expect(codeHtml).toContain('/signin?back=%2Fadmin&steps=2');
		// Signing in from the code page goes three entries back, to the host screen.
		await sent('steps@example.com', '246810');
		const done = await SELF.fetch(`${ORIGIN}/signin/code`, {
			method: 'POST',
			redirect: 'manual',
			headers: headers(),
			body: new URLSearchParams({ email: 'steps@example.com', code: '246810', back: '/admin', steps: '2' })
		});
		expect(done.status).toBe(200);
		expect(done.headers.get('location')).toBeNull();
		expect(cookiesOf(done).songbird_session).toBeTruthy();
		expect(await done.text()).toContain('history.go(-3)');
		// Signing out from the signed-in page goes two back.
		const out = await SELF.fetch(`${ORIGIN}/signout`, { method: 'POST', redirect: 'manual', headers: headers(`songbird_session=${cookiesOf(done).songbird_session}`), body: new URLSearchParams({ back: '/admin', steps: '1' }) });
		expect(out.status).toBe(200);
		expect(cookiesOf(out).songbird_session).toBe('');
		expect(await out.text()).toContain('history.go(-2)');
	});

	it('opens the page as before when sign-in did not open from it', async () => {
		const typed = await (await SELF.fetch(`${ORIGIN}/signin?back=/admin`, { headers: headers() })).text();
		expect(typed).toContain('name="steps" value="0"');
		expect(typed).not.toContain('data-steps="');
		const elsewhere = await (await SELF.fetch(`${ORIGIN}/signin?back=/admin`, { headers: { ...headers(), referer: 'https://example.com/admin' } })).text();
		expect(elsewhere).toContain('name="steps" value="0"');
	});

	it('stops after five wrong codes until a new email', async () => {
		await sent('tries@example.com', '654321');
		for (let i = 0; i < 4; i++) expect(await (await typeCode('tries@example.com', '000000')).text()).toContain('That code isn&#39;t right');
		expect(await (await typeCode('tries@example.com', '000000')).text()).toContain('Too many wrong codes');
		expect((await typeCode('tries@example.com', '654321')).status).toBe(400);
	});

	it('signs in the device that opens the link, once', async () => {
		const token = 'L'.repeat(43);
		const key = await sent('link@example.com', '999999', token);
		const url = `${ORIGIN}/signin/link?e=${key}&t=${token}&m=${encodeURIComponent('link@example.com')}`;
		const opened = await SELF.fetch(url, { redirect: 'manual', headers: headers() });
		expect(opened.status).toBe(303);
		expect(cookiesOf(opened).songbird_session).toMatch(/^[0-9a-f]{64}\./);
		expect((await SELF.fetch(url, { redirect: 'manual', headers: headers() })).status).toBe(400);
		// A changed address in the link cannot name a new account after someone else's email.
		const token2 = 'M'.repeat(43);
		const key2 = await sent('owner@example.com', '999998', token2);
		const tampered = await SELF.fetch(`${ORIGIN}/signin/link?e=${key2}&t=${token2}&m=${encodeURIComponent('other@example.com')}`, { redirect: 'manual', headers: headers() });
		expect(tampered.status).toBe(400);
	});

	it('signs out one device, others, and deletes the account', async () => {
		await sent('out@example.com', '101010');
		const a = `songbird_session=${cookiesOf(await typeCode('out@example.com', '101010')).songbird_session}`;
		await sent('out@example.com', '202020');
		const b = `songbird_session=${cookiesOf(await typeCode('out@example.com', '202020')).songbird_session}`;
		const devices = (await account(a)).devices as { id: string; current: boolean }[];
		const bId = devices.find((d) => !d.current)!.id;
		const removed = await SELF.fetch(`${ORIGIN}/api/account/devices/${bId}`, { method: 'DELETE', headers: headers(a) });
		expect(((await removed.json()) as { devices: unknown[] }).devices).toHaveLength(1);
		expect(await account(b)).toEqual({ signedIn: false });

		const renamed = await SELF.fetch(`${ORIGIN}/api/account/name`, { method: 'POST', headers: headers(a), body: JSON.stringify({ name: '  Trevor ' }) });
		expect(await renamed.json()).toMatchObject({ name: 'Trevor' });

		const deleted = await SELF.fetch(`${ORIGIN}/api/account`, { method: 'DELETE', headers: headers(a) });
		expect(cookiesOf(deleted).songbird_session).toBe('');
		expect(await account(a)).toEqual({ signedIn: false });
		// The address starts again: the next code makes a new, empty account.
		await sent('out@example.com', '303030');
		const again = `songbird_session=${cookiesOf(await typeCode('out@example.com', '303030')).songbird_session}`;
		expect(await account(again)).toMatchObject({ signedIn: true, saved: { liked: 0 } });
	});

	it('keeps a guest device\'s likes in the account', async () => {
		await sent('guest@example.com', '424242');
		const guest = `songbird_session=${cookiesOf(await typeCode('guest@example.com', '424242')).songbird_session}`;
		const like = { song: saveSong(DEMO_SONGS[2]), at: 7 };
		const saved = await SELF.fetch(`${ORIGIN}/api/account/likes`, { method: 'POST', headers: headers(guest), body: JSON.stringify({ changes: [{ like, on: true }] }) });
		expect(((await saved.json()) as { likes: unknown[] }).likes).toEqual([like]);
		const read = await SELF.fetch(`${ORIGIN}/api/account/likes`, { headers: headers(guest) });
		expect(((await read.json()) as { likes: unknown[] }).likes).toEqual([like]);
		expect((await SELF.fetch(`${ORIGIN}/api/account/likes`, { headers: headers() })).status).toBe(401);
	});

	it("keeps a signed-in guest's sung songs in their own account", async () => {
		const night = await startNight();
		const code = night.roomCookie.split('=')[1];
		await sent('singer@example.com', '515151');
		const guest = `songbird_session=${cookiesOf(await typeCode('singer@example.com', '515151')).songbird_session}`;
		const query = new URLSearchParams({ v: String(PROTOCOL_VERSION), role: 'guest', name: 'Ana', device: 'phone-ana-acct' });
		const socket = (await SELF.fetch(`${ORIGIN}/api/socket?${query}`, { headers: { upgrade: 'websocket', cookie: `${night.roomCookie}; ${guest}` } })).webSocket!;
		socket.accept();
		await new Promise((resolve) => socket.addEventListener('message', resolve, { once: true }));

		const sang = (song: (typeof DEMO_SONGS)[number], singer: string): QueueEntry => ({ id: `e-${song.id}`, song, singer, round: 0, addedAt: 0 });
		await runInDurableObject(env.ROOMS.get(env.ROOMS.idFromName(code)), async (room) => {
			const away = (room as unknown as { songsSungAway: (entries: QueueEntry[], now: number, extras: () => object) => Promise<void> }).songsSungAway;
			await away.call(room, [sang(DEMO_SONGS[1], 'ana'), sang(DEMO_SONGS[2], 'Cy')], 5_000, () => ({ score: 80 }));
		});
		const own = (await (await SELF.fetch(`${ORIGIN}/api/account/sung`, { headers: headers(guest) })).json()) as { nights: NightView[] };
		expect(own.nights.flatMap((n) => n.sung.map((entry) => [entry.song.id, entry.singers, entry.away, entry.score]))).toEqual([[DEMO_SONGS[1].id, ['ana'], true, 80]]);
		expect((await SELF.fetch(`${ORIGIN}/api/account/sung`, { headers: headers() })).status).toBe(401);
		socket.close();
	});
});
