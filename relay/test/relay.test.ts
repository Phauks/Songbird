import { env, runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { RELAY_ROOM_TTL_MS } from '../../src/lib/core/joining/relay.ts';
import { DEMO_SONGS } from '../../src/lib/core/songs/songs.ts';
import type { ServerMessage } from '../../src/lib/core/room/protocol.ts';
import { PROTOCOL_VERSION } from '../../src/lib/core/updates/version.ts';

const ORIGIN = 'https://songbird.trevorgoldsmith.dev';

let hosts = 0;

/** Starts a night the way the code page's "Start a new room" does. */
async function startNight(): Promise<{ code: string; key: string; cookie: string }> {
	// A new address each time, so the per-address limit on new rooms does not trip.
	const response = await SELF.fetch(`${ORIGIN}/host`, { method: 'POST', redirect: 'manual', headers: { 'cf-connecting-ip': `10.0.0.${++hosts}` } });
	expect(response.status).toBe(303);
	const key = /^\/admin#key=([A-Za-z0-9_-]{43})$/.exec(response.headers.get('location') ?? '')?.[1];
	expect(key).toBeDefined();
	const cookie = response.headers.get('set-cookie')!.split(';')[0];
	const code = cookie.split('=')[1];
	return { code, key: key!, cookie };
}

interface Screen {
	socket: WebSocket;
	/** The next message of this type. */
	next: <T extends ServerMessage['type']>(type: T) => Promise<Extract<ServerMessage, { type: T }>>;
	send: (message: object) => void;
	closed: Promise<{ code: number; reason: string }>;
}

async function connect(cookie: string, params: Record<string, string>): Promise<Screen> {
	const query = new URLSearchParams({ v: String(PROTOCOL_VERSION), ...params });
	const response = await SELF.fetch(`${ORIGIN}/api/socket?${query}`, { headers: { upgrade: 'websocket', cookie } });
	expect(response.status).toBe(101);
	const socket = response.webSocket!;
	socket.accept();
	const seen: ServerMessage[] = [];
	const waiting: { type: string; resolve: (message: ServerMessage) => void }[] = [];
	socket.addEventListener('message', (event) => {
		const message = JSON.parse(event.data as string) as ServerMessage;
		const waiter = waiting.findIndex((entry) => entry.type === message.type);
		if (waiter >= 0) waiting.splice(waiter, 1)[0].resolve(message);
		else seen.push(message);
	});
	const closed = new Promise<{ code: number; reason: string }>((resolve) => socket.addEventListener('close', (event) => resolve({ code: event.code, reason: event.reason })));
	const next = <T extends ServerMessage['type']>(type: T) => {
		const ready = seen.findIndex((message) => message.type === type);
		if (ready >= 0) return Promise.resolve(seen.splice(ready, 1)[0] as Extract<ServerMessage, { type: T }>);
		return new Promise<Extract<ServerMessage, { type: T }>>((resolve) => waiting.push({ type, resolve: resolve as (message: ServerMessage) => void }));
	};
	return { socket, next, send: (message) => socket.send(JSON.stringify(message)), closed };
}

async function joinCookie(code: string): Promise<string> {
	const response = await SELF.fetch(`${ORIGIN}/join/${code.toLowerCase()}`, { redirect: 'manual' });
	expect(response.status).toBe(302);
	expect(response.headers.get('location')).toBe('/');
	return response.headers.get('set-cookie')!.split(';')[0];
}

describe('a night in the relay', () => {
	it('gives each host their own code and a key for the host page', async () => {
		const a = await startNight();
		const b = await startNight();
		expect(a.code).toMatch(/^[A-HJKMNP-Z]{6}$/);
		expect(a.code).not.toBe(b.code);
		expect(a.key).not.toBe(b.key);
		// Only a hash of the key is kept.
		await runInDurableObject(env.ROOMS.get(env.ROOMS.idFromName(a.code)), async (_room, state) => {
			const stored = JSON.stringify([...(await state.storage.list()).entries()]);
			expect(stored).not.toContain(a.key);
		});
	});

	it('starts nights only from a form, never from a plain visit', async () => {
		const visit = await SELF.fetch(`${ORIGIN}/host`, { redirect: 'manual' });
		expect(visit.status).toBe(303);
		expect(visit.headers.get('location')).toBe('/');
		expect(visit.headers.get('set-cookie')).toBeNull();
	});

	it('runs the room: the host screen and phones share one queue', async () => {
		const { code, key, cookie } = await startNight();
		const host = await connect(cookie, { role: 'admin', key });
		const first = await host.next('state');
		expect(first.state.join?.code).toBe(code);
		expect(first.state.join?.url).toBe(`${ORIGIN}/join/${code}`);
		expect(first.listeners).toBe(0);

		const phone = await connect(await joinCookie(code), { role: 'guest', name: 'Ana', device: 'phone-ana-1' });
		expect((await phone.next('state')).listeners).toBe(1);
		expect((await host.next('state')).listeners).toBe(1);

		phone.send({ type: 'enqueue', song: DEMO_SONGS[0], singer: 'Ana' });
		const queued = await host.next('state');
		expect(queued.state.queue.map((entry) => [entry.song.id, entry.singer])).toEqual([[DEMO_SONGS[0].id, 'Ana']]);
		expect((await phone.next('state')).state.queue).toHaveLength(1);

		// Host controls stay with the host.
		phone.send({ type: 'next' });
		expect((await phone.next('error')).type).toBe('error');

		// The room is kept in storage, so it survives the object going to sleep.
		await runInDurableObject(env.ROOMS.get(env.ROOMS.idFromName(code)), async (_room, state) => {
			const room = (await state.storage.get<{ queue: unknown[] }>('room'))!;
			expect(room.queue).toHaveLength(1);
		});
		host.socket.close();
		phone.socket.close();
	});

	it('turns away host screens with the wrong key, and screens from another version', async () => {
		const { cookie } = await startNight();
		const other = await startNight();
		const wrong = await connect(cookie, { role: 'stage', key: other.key });
		expect(await wrong.next('error')).toEqual({ type: 'error', reason: 'host-key' });
		expect((await wrong.closed).code).toBe(4001);
		const none = await connect(cookie, { role: 'admin' });
		expect(await none.next('error')).toEqual({ type: 'error', reason: 'host-key' });

		const query = new URLSearchParams({ v: '0', role: 'guest' });
		const response = await SELF.fetch(`${ORIGIN}/api/socket?${query}`, { headers: { upgrade: 'websocket', cookie } });
		const old = response.webSocket!;
		const message = new Promise<string>((resolve) => old.addEventListener('message', (event) => resolve(event.data as string)));
		old.accept();
		expect(JSON.parse(await message)).toEqual({ type: 'reload' });
	});

	it('frees the code when the night is over and clears the phone cookie', async () => {
		const { code, cookie } = await startNight();
		const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
		await runInDurableObject(stub, async (_room, state) => {
			await state.storage.put('hostSeenAt', Date.now() - RELAY_ROOM_TTL_MS - 1);
		});
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		const response = await SELF.fetch(`${ORIGIN}/`, { headers: { cookie } });
		expect(response.status).toBe(404);
		expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
		// Marked as the relay's own page, so a home screen icon shows it instead of the saved room page.
		expect(response.headers.get('x-relay-page')).toBe('closed');
		expect(await response.text()).toContain('closed for the night');
		const socket = await SELF.fetch(`${ORIGIN}/api/socket?v=${PROTOCOL_VERSION}&role=guest`, { headers: { upgrade: 'websocket', cookie } });
		expect(socket.status).toBe(404);
		// Free again: the same code can be claimed for a new night.
		expect(await stub.claim('another-secret', code, ORIGIN)).toBe(true);
	});

	it('keeps the night going while a host screen is open', async () => {
		const { code, key, cookie } = await startNight();
		const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
		const stage = await connect(cookie, { role: 'stage', key });
		await stage.next('state');
		await runInDurableObject(stub, async (_room, state) => {
			await state.storage.put('hostSeenAt', Date.now() - RELAY_ROOM_TTL_MS - 1);
		});
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		expect(await stub.isOpen()).toBe(true);
		stage.socket.close();
	});

	it('limits how many rooms one address can make in a minute', async () => {
		const statuses: number[] = [];
		for (let i = 0; i < 7; i++) statuses.push((await SELF.fetch(`${ORIGIN}/host`, { method: 'POST', redirect: 'manual', headers: { 'cf-connecting-ip': '10.9.9.9' } })).status);
		expect(statuses).toContain(429);
	});
});

describe('the relay pages', () => {
	it('asks phones with no room for the code on the TV, and offers hosts a new room', async () => {
		const response = await SELF.fetch(`${ORIGIN}/`);
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('text/html');
		const page = await response.text();
		expect(page).toContain('Type the 6 letters shown on the TV');
		expect(page).toContain('maxlength="6"');
		expect(page).toContain("font-family:'Pacifico'");
		expect(page).toContain('<link rel="manifest" href="/manifest.webmanifest">');
		expect(page).toContain('<form class="host" method="post" action="/host">');
		expect(response.headers.get('x-relay-page')).toBe('code');
	});

	it('serves the built pages to a phone in a room, and to host screens', async () => {
		const { code } = await startNight();
		const cookie = await joinCookie(code);
		const phone = await SELF.fetch(`${ORIGIN}/`, { headers: { cookie } });
		expect(phone.status).toBe(200);
		expect(phone.headers.get('x-relay-page')).toBeNull();
		expect(await phone.text()).toContain('/_app/');
		const admin = await SELF.fetch(`${ORIGIN}/admin`);
		expect(admin.status).toBe(200);
		expect(await admin.text()).toContain('/_app/');
	});

	it('answers the version and song search itself', async () => {
		const version = await SELF.fetch(`${ORIGIN}/api/version`);
		expect(await version.json()).toMatchObject({ mode: 'web', protocol: PROTOCOL_VERSION, install: true });
		const search = await SELF.fetch(`${ORIGIN}/api/search?q=${encodeURIComponent(DEMO_SONGS[0].title)}`);
		expect(search.status).toBe(200);
		expect(((await search.json()) as { songs: unknown[] }).songs.length).toBeGreaterThan(0);
	});

	it('sends other room requests to the room by cookie', async () => {
		expect((await SELF.fetch(`${ORIGIN}/api/songs/x/lyrics`)).status).toBe(404);
		const { cookie } = await startNight();
		const response = await SELF.fetch(`${ORIGIN}/api/songs/x/lyrics`, { headers: { cookie } });
		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'not-found' });
	});

	it('serves the home screen manifest and icons to every phone, room or not', async () => {
		// Browsers fetch the manifest without cookies, so it must not depend on the room cookie.
		const manifest = await SELF.fetch(`${ORIGIN}/manifest.webmanifest`);
		expect(manifest.status).toBe(200);
		expect(manifest.headers.get('content-type')).toBe('application/manifest+json');
		const body = (await manifest.json()) as { start_url: string; display: string; icons: { src: string }[] };
		expect(body.start_url).toBe('/');
		expect(body.display).toBe('standalone');
		for (const src of [...body.icons.map((icon) => icon.src), '/icons/apple-touch-icon.png']) {
			const icon = await SELF.fetch(`${ORIGIN}${src}`);
			expect(icon.status, src).toBe(200);
			expect(icon.headers.get('content-type')).toBe('image/png');
			const bytes = new Uint8Array(await icon.arrayBuffer());
			expect([...bytes.slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
		}
	});

	it("serves the page's own fonts, kept for a year", async () => {
		for (const name of ['atkinson-400', 'atkinson-700', 'pacifico-400']) {
			const font = await SELF.fetch(`${ORIGIN}/_relay/fonts/${name}.woff2`);
			expect(font.status).toBe(200);
			expect(font.headers.get('content-type')).toBe('font/woff2');
			expect(font.headers.get('cache-control')).toContain('immutable');
			expect((await font.arrayBuffer()).byteLength).toBeGreaterThan(10_000);
		}
		expect((await SELF.fetch(`${ORIGIN}/_relay/fonts/other.woff2`)).status).toBe(404);
	});

	it('sends phones with an unknown code back to the code page', async () => {
		const response = await SELF.fetch(`${ORIGIN}/join/BBBBBB`, { redirect: 'manual' });
		expect(response.status).toBe(302);
		expect(response.headers.get('location')).toBe('/?code=wrong');
		expect(response.headers.get('set-cookie')).toBeNull();
		const wrong = await SELF.fetch(`${ORIGIN}/?code=wrong`);
		expect(wrong.status).toBe(404);
		expect(await wrong.text()).toContain('No room has that code');
	});

	it('takes a typed code from the page, in any case and with spaces', async () => {
		const { code } = await startNight();
		const typed = `${code.slice(0, 3).toLowerCase()} ${code.slice(3)}`;
		const response = await SELF.fetch(`${ORIGIN}/?join=${encodeURIComponent(typed)}`, { redirect: 'manual' });
		expect(response.status).toBe(302);
		expect(response.headers.get('set-cookie')).toContain(`songbird_room=${code}`);
	});
});
