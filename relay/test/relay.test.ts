import { env, runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { hashSecret, RELAY_ROOM_TTL_MS } from '../../src/lib/core/joining/relay.ts';
import { ROOM_WORDS } from '../../src/lib/core/joining/room-words.ts';
import type { MachineLink } from '../src/machine-link.ts';
import { emptyLibrary, type Library } from '../../src/lib/core/songs/library.ts';
import { DEMO_SONGS } from '../../src/lib/core/songs/songs.ts';
import type { ServerMessage } from '../../src/lib/core/room/protocol.ts';
import type { RoomState } from '../../src/lib/core/room/queue.ts';
import { PROTOCOL_VERSION } from '../../src/lib/core/updates/version.ts';

const ORIGIN = 'https://songbird.trevorgoldsmith.dev';
const PART = 'A';

let hosts = 0;

/** Starts a night the way the code page's "Start a new room" does. */
/**
 * Starts a night the way the code page's "Start a new room" does. `hostCookie` is the browser's
 * host id cookie from an earlier night, if any.
 */
async function startNight(hostCookie?: string): Promise<{ code: string; key: string; cookie: string; hostCookie: string }> {
	// A new address each time, so the per-address limit on new rooms does not trip.
	const headers: Record<string, string> = { 'cf-connecting-ip': `10.0.0.${++hosts}` };
	if (hostCookie) headers.cookie = hostCookie;
	const response = await SELF.fetch(`${ORIGIN}/host`, { method: 'POST', redirect: 'manual', headers });
	expect(response.status).toBe(303);
	const key = /^\/admin#key=([A-Za-z0-9_-]{43})$/.exec(response.headers.get('location') ?? '')?.[1];
	expect(key).toBeDefined();
	const cookies = response.headers.getSetCookie().map((line) => line.split(';')[0]);
	const cookie = cookies.find((line) => line.startsWith('songbird_room='))!;
	const code = cookie.split('=')[1];
	return { code, key: key!, cookie, hostCookie: cookies.find((line) => line.startsWith('songbird_host='))! };
}

interface Screen {
	socket: WebSocket;
	/** The next message of this type. */
	next: <T extends ServerMessage['type']>(type: T) => Promise<Extract<ServerMessage, { type: T }>>;
	send: (message: object) => void;
	closed: Promise<{ code: number; reason: string }>;
}

let devices = 0;

async function connect(cookie: string, params: Record<string, string>): Promise<Screen> {
	// A guest page always sends its device id (deviceId in src/lib/client/room.svelte.ts).
	const device: Record<string, string> = params.role === 'guest' && !params.device ? { device: `test-device-${++devices}` } : {};
	const query = new URLSearchParams({ v: String(PROTOCOL_VERSION), ...device, ...params });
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
		// A free word from the room word list comes first (Trevor, 2026-12-10).
		expect(ROOM_WORDS).toContain(a.code);
		expect(ROOM_WORDS).toContain(b.code);
		expect(a.code).not.toBe(b.code);
		expect(a.key).not.toBe(b.key);
		// Only a hash of the key is kept.
		await runInDurableObject(env.ROOMS.get(env.ROOMS.idFromName(a.code)), async (_room, state) => {
			const stored = JSON.stringify([...(await state.storage.list()).entries()]);
			expect(stored).not.toContain(a.key);
		});
	});

	it('starts nights only from a form; a plain visit shows the form, even in a room', async () => {
		const { cookie } = await startNight();
		const visit = await SELF.fetch(`${ORIGIN}/host`, { redirect: 'manual', headers: { cookie } });
		expect(visit.status).toBe(200);
		expect(visit.headers.get('set-cookie')).toBeNull();
		expect(await visit.text()).toContain('action="/host"');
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

	it('keeps a room saved before a deploy working: missing fields get their defaults', async () => {
		const { code, key, cookie } = await startNight();
		const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
		// As saved by a version without Queue settings, and read fresh after the deploy.
		await runInDurableObject(stub, async (room, state) => {
			const saved = (await state.storage.get<RoomState>('room'))!;
			const { queueSettings: _dropped, ...older } = saved;
			await state.storage.put('room', older);
			(room as unknown as { room: RoomState | null }).room = null;
		});
		const host = await connect(cookie, { role: 'admin', key });
		await host.next('state');
		host.send({ type: 'enqueue', song: DEMO_SONGS[0], singer: '' });
		const queued = await host.next('state');
		expect(queued.state.queue.map((entry) => entry.song.id)).toEqual([DEMO_SONGS[0].id]);
		expect(queued.state.queueSettings.newSingersFirst).toBe(false);
		host.socket.close();
	});

	it("answers a song's lyrics, song map and parts, and keeps the host's parts for the next room", async () => {
		const first = await startNight();
		const host = await connect(first.cookie, { role: 'admin', key: first.key });
		await host.next('state');
		const song = DEMO_SONGS[0];
		const songUrl = (what: string) => `${ORIGIN}/api/songs/${encodeURIComponent(song.id)}/${what}`;
		// Only songs in the room are answered.
		expect((await SELF.fetch(songUrl('lyrics'), { headers: { cookie: first.cookie } })).status).toBe(404);
		// A damaged % escape is no song's id, and not an error in the room.
		expect((await SELF.fetch(`${ORIGIN}/api/songs/%E0%A4%A/lyrics`, { headers: { cookie: first.cookie } })).status).toBe(404);
		host.send({ type: 'enqueue', song, singer: 'Ana' });
		await host.next('state');

		const lyrics = (await (await SELF.fetch(songUrl('lyrics'), { headers: { cookie: first.cookie } })).json()) as { lines: unknown[] };
		expect(lyrics.lines.length).toBeGreaterThan(0);
		for (const what of ['melody', 'songmap', 'envelopes', 'roman']) {
			expect((await SELF.fetch(songUrl(what), { headers: { cookie: first.cookie } })).status, what).toBe(200);
		}
		const read = (await (await SELF.fetch(songUrl('parts'), { headers: { cookie: first.cookie } })).json()) as { lines: { text: string }[]; saved: unknown };
		expect(read.lines.length).toBeGreaterThan(0);
		expect(read.saved).toBeNull();

		const parts = { version: 1, parts: [{ id: PART, label: 'Ana' }], lines: read.lines.map((line) => ({ text: line.text, parts: [PART] })), source: 'guess' };
		const put = (key: string) =>
			SELF.fetch(songUrl('parts'), {
				method: 'PUT',
				headers: { cookie: first.cookie, 'x-songbird-key': key, 'content-type': 'application/json' },
				body: JSON.stringify(parts)
			});
		expect((await put('wrong')).status).toBe(403);
		expect((await put(first.key)).status).toBe(200);
		// Every screen hears that the parts changed.
		expect((await host.next('state')).state.partsRev).toBe(1);
		host.socket.close();

		// Parts belong to the song, so the same host's next room has them.
		const next = await startNight(first.hostCookie);
		const nextHost = await connect(next.cookie, { role: 'admin', key: next.key });
		await nextHost.next('state');
		nextHost.send({ type: 'enqueue', song, singer: 'Ana' });
		await nextHost.next('state');
		const again = (await (await SELF.fetch(songUrl('parts'), { headers: { cookie: next.cookie } })).json()) as { saved: { source: string } | null };
		expect(again.saved?.source).toBe('saved');
		nextHost.socket.close();
	});

	it('lists the phones for the host, and lets the host remove or block one', async () => {
		const { code, key, cookie } = await startNight();
		const host = await connect(cookie, { role: 'admin', key });
		expect((await host.next('phones')).phones).toEqual([]);
		const guestCookie = await joinCookie(code);
		const ana = await connect(guestCookie, { role: 'guest', name: 'Ana', device: 'phone-ana-1' });
		expect((await host.next('phones')).phones.map((phone) => phone.name)).toEqual(['Ana']);
		const ben = await connect(guestCookie, { role: 'guest', name: 'Ben', device: 'phone-ben-1' });
		expect((await host.next('phones')).phones.map((phone) => phone.name)).toEqual(['Ana', 'Ben']);
		ben.send({ type: 'enqueue', song: DEMO_SONGS[0], singer: 'Ben' });
		await host.next('state');

		// Removed: told why, closed, songs dropped when asked; the phone can come back.
		host.send({ type: 'removeGuest', deviceId: 'phone-ben-1', block: false, dropSongs: true });
		expect(await ben.next('removed')).toEqual({ type: 'removed', blocked: false });
		expect((await ben.closed).code).toBe(4001);
		expect((await host.next('state')).state.queue).toEqual([]);
		const back = await connect(guestCookie, { role: 'guest', name: 'Ben', device: 'phone-ben-1' });
		await back.next('state');

		// Blocked: stays out for the rest of the night.
		host.send({ type: 'removeGuest', deviceId: 'phone-ana-1', block: true, dropSongs: false });
		expect(await ana.next('removed')).toEqual({ type: 'removed', blocked: true });
		expect((await ana.closed).code).toBe(4001);
		const again = await connect(guestCookie, { role: 'guest', name: 'Ana', device: 'phone-ana-1' });
		expect(await again.next('removed')).toEqual({ type: 'removed', blocked: true });
		expect((await again.closed).code).toBe(4001);

		// Only the host can do this.
		back.send({ type: 'removeGuest', deviceId: 'phone-ana-1', block: false, dropSongs: false });
		expect((await back.next('error')).reason).toBe('not-allowed');
		host.socket.close();
		back.socket.close();
	});

	it('closes the room when the host asks, and only the host', async () => {
		const { code, key, cookie } = await startNight();
		const host = await connect(cookie, { role: 'admin', key });
		await host.next('state');
		const guestCookie = await joinCookie(code);
		const ana = await connect(guestCookie, { role: 'guest', name: 'Ana', device: 'phone-ana-1' });
		await ana.next('state');

		ana.send({ type: 'closeRoom' });
		expect((await ana.next('error')).reason).toBe('not-allowed');

		host.send({ type: 'closeRoom' });
		expect((await host.closed).code).toBe(1001);
		expect((await ana.closed).code).toBe(1001);
		// Screens then find no room, and the code is free for a new room.
		expect((await SELF.fetch(`${ORIGIN}/api/socket`, { headers: { cookie } })).status).toBe(404);
		expect(await env.ROOMS.get(env.ROOMS.idFromName(code)).claim('another-secret', code, ORIGIN, 'another-host')).toBe(true);
	});

	it('answers the rented GPU card for the host only, from the host\'s own data', async () => {
		const { key, cookie } = await startNight();
		const asPhone = await SELF.fetch(`${ORIGIN}/api/gpu`, { headers: { cookie } });
		expect(asPhone.status).toBe(403);
		const wrong = await SELF.fetch(`${ORIGIN}/api/gpu`, { headers: { cookie, 'x-songbird-key': 'not-the-key' } });
		expect(wrong.status).toBe(403);
		const host = await SELF.fetch(`${ORIGIN}/api/gpu`, { headers: { cookie, 'x-songbird-key': key } });
		expect(host.status).toBe(200);
		expect(await host.json()).toMatchObject({ keySaved: false, phase: 'none', providers: [{ id: 'vast', name: 'Vast.ai' }] });
	});

	it('keeps its alarm close while a machine is up, also when a screen wakes a room that slept', async () => {
		const { code, key, cookie } = await startNight();
		const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
		await runInDurableObject(stub, async (room, state) => {
			const offer = { id: '1', gpu: 'RTX 3060', place: 'Texas, US', hostId: 'h1', downloadDollarsPerGb: 0, uploadDollarsPerGb: 0 };
			await state.storage.put('machines', {
				phase: 'ready',
				machine: { id: 'i9', provider: 'vast', offer, clock: { startedAt: Date.now(), lastJobAt: Date.now(), busy: false }, run: 0, tokenHash: 'none', songs: 0 },
				candidates: [],
				offers: [],
				bundle: null,
				startingSince: null,
				runs: [{ startedAt: Date.now(), dollarsPerHour: 0.1 }]
			});
			// As after a sleep: the room remembers nothing of its machines or song prep, and its alarm is far away.
			(room as unknown as { forgetSongPrep(): void }).forgetSongPrep();
			await state.storage.setAlarm(Date.now() + 6 * 3_600_000);
		});
		const host = await connect(cookie, { role: 'admin', key });
		await host.next('state');
		const alarm = await runInDurableObject(stub, (_room, state) => state.storage.getAlarm());
		expect(alarm! - Date.now()).toBeLessThanOrEqual(30_000);
		host.socket.close();
	});

	it('lets only one of tonight\'s machines connect, and talks to its worker over that socket', async () => {
		const { code } = await startNight();
		const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
		const token = 'machine-token-0123456789abcdef';
		await runInDurableObject(stub, async (room, state) => {
			const offer = { id: '1', gpu: 'RTX 3060', place: 'Texas, US', hostId: 'h1', downloadDollarsPerGb: 0, uploadDollarsPerGb: 0 };
			await state.storage.put('machines', {
				phase: 'starting',
				machine: null,
				candidates: [{ id: 'i1', provider: 'vast', offer, clock: { startedAt: Date.now(), lastJobAt: Date.now(), busy: false }, run: 0, tokenHash: await hashSecret(token), songs: 0 }],
				offers: [],
				bundle: null,
				startingSince: Date.now(),
				runs: [{ startedAt: Date.now(), dollarsPerHour: 0.1 }]
			});
			// The room read its machines when it set its first alarm; it reads the ones written here on its next step.
			(room as unknown as { forgetSongPrep(): void }).forgetSongPrep();
		});
		const refused = await SELF.fetch(`${ORIGIN}/_relay/machine/${code}`, { headers: { upgrade: 'websocket', authorization: 'Bearer not-the-machine-token-123' } });
		expect(refused.status).toBe(403);
		expect((await SELF.fetch(`${ORIGIN}/_relay/machine/AAAAAA`, { headers: { upgrade: 'websocket', authorization: `Bearer ${token}` } })).status).toBe(404);
		// The start script's reports come to the same address, with the same token.
		const report = (body: string, secret = token) => SELF.fetch(`${ORIGIN}/_relay/machine/${code}`, { method: 'POST', headers: { authorization: `Bearer ${secret}` }, body });
		expect((await report('step bundle 44 88')).status).toBe(200);
		expect((await report('not a report')).status).toBe(400);
		expect((await report(`step bundle ${'9'.repeat(5000)} 88`)).status).toBe(400);
		expect((await report('step tools', 'not-the-machine-token-123')).status).toBe(403);
		await runInDurableObject(stub, async (_room, state) => {
			const stored = await state.storage.get<{ candidates: { step?: unknown }[] }>('machines');
			expect(stored?.candidates[0]?.step).toMatchObject({ name: 'bundle', bytes: 44, total: 88 });
		});

		const response = await SELF.fetch(`${ORIGIN}/_relay/machine/${code}`, { headers: { upgrade: 'websocket', authorization: `Bearer ${token}` } });
		expect(response.status).toBe(101);
		const machine = response.webSocket!;
		machine.accept();
		// The stand-in worker answers every request with its health, in two parts.
		machine.addEventListener('message', (event) => {
			const asked = JSON.parse(event.data as string) as { id: number; path: string };
			machine.send(JSON.stringify({ id: asked.id, status: 200, headers: { 'content-type': 'application/json' } }));
			const body = new TextEncoder().encode(JSON.stringify({ ok: true, ready: 'ready', path: asked.path }));
			for (const part of [body.subarray(0, 4), body.subarray(4)]) {
				const frame = new Uint8Array(4 + part.length);
				new DataView(frame.buffer).setUint32(0, asked.id);
				frame.set(part, 4);
				machine.send(frame.buffer);
			}
			machine.send(JSON.stringify({ id: asked.id, end: true }));
		});
		const health = await runInDurableObject(stub, async (room) => (room as unknown as { link(id: string): MachineLink }).link('i1').health());
		expect(health).toEqual({ ok: true, ready: 'ready', path: '/health' });
		machine.close();
	});

	it('lets only the host retry a song', async () => {
		const { key, cookie } = await startNight();
		expect((await SELF.fetch(`${ORIGIN}/api/prep/retry`, { method: 'POST', headers: { cookie }, body: '{"songId":"x"}' })).status).toBe(403);
		expect((await SELF.fetch(`${ORIGIN}/api/prep/retry`, { method: 'POST', headers: { cookie, 'x-songbird-key': key }, body: '{"songId":"x"}' })).status).toBe(409);
	});

	it('says why no machine starts without a key, and fails songs that need one', async () => {
		const { key, cookie } = await startNight();
		const started = await SELF.fetch(`${ORIGIN}/api/gpu/start`, { method: 'POST', headers: { cookie, 'x-songbird-key': key } });
		expect(started.status).toBe(200);
		expect(await started.json()).toMatchObject({ keySaved: false, phase: 'none', problem: { code: 'no-key' } });

		const host = await connect(cookie, { role: 'admin', key });
		await host.next('state');
		const song = { id: 'deezer:1', title: 'Dancing Queen', artist: 'ABBA', duration: 231, colors: ['#000000', '#ffffff'] };
		host.send({ type: 'enqueue', song, singer: 'Ana' });
		let prep = await host.next('prep');
		while (!prep.songs.some((s) => s.step === 'failed')) prep = await host.next('prep');
		expect(prep.songs[0]).toMatchObject({ songId: 'deezer:1', problem: 'separator-missing' });
		let problems = await host.next('problems');
		while (!problems.problems.length) problems = await host.next('problems');
		expect(problems.problems[0]).toMatchObject({ code: 'separator-missing', songId: 'deezer:1', cause: 'no-key' });

		// The alert's Try again: host only, clears the problem and prepares the song again.
		const id = problems.problems[0].id;
		const ask = (body: unknown, headers: Record<string, string> = { cookie, 'x-songbird-key': key }) =>
			SELF.fetch(`${ORIGIN}/api/problems`, { method: 'POST', headers, body: JSON.stringify(body) });
		expect((await ask({ action: 'retry', id }, { cookie })).status).toBe(403);
		expect((await ask({ action: 'dismiss', id })).status).toBe(409);
		expect((await ask({ action: 'nonsense' })).status).toBe(400);
		expect((await ask({ action: 'retry', id })).status).toBe(200);
		host.socket.close();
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
		expect(await response.text()).toContain('That room has closed.');
		const socket = await SELF.fetch(`${ORIGIN}/api/socket?v=${PROTOCOL_VERSION}&role=guest`, { headers: { upgrade: 'websocket', cookie } });
		expect(socket.status).toBe(404);
		// Free again: the same code can be claimed for a new night.
		expect(await stub.claim('another-secret', code, ORIGIN, 'another-host')).toBe(true);
	});

	it('ends a room from before rooms named their host, at its next alarm', async () => {
		const { code } = await startNight();
		const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
		await runInDurableObject(stub, async (_room, state) => {
			await state.storage.delete('host');
		});
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		expect(await stub.isOpen()).toBe(false);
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

	it('moves on by itself when a song ends, with no Soundstage open', async () => {
		const { code, key, cookie } = await startNight();
		const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
		const host = await connect(cookie, { role: 'admin', key });
		await host.next('state');
		host.send({ type: 'queueSettings', settings: { wait: 0 } });
		await host.next('state');
		host.send({ type: 'enqueue', song: DEMO_SONGS[0], singer: 'Ana' });
		await host.next('state');
		host.send({ type: 'enqueue', song: DEMO_SONGS[1], singer: 'Ben' });
		await host.next('state');
		host.send({ type: 'next' });
		await host.next('state');
		/** Puts the song on stage ten minutes in the past, so it has ended. */
		const endSong = () =>
			runInDurableObject(stub, async (room, state) => {
				const held = room as unknown as { room: RoomState };
				const now = held.room;
				held.room = { ...now, playback: { ...now.playback!, startedAt: Date.now() - 600_000 } };
				await state.storage.put('room', held.room);
			});
		await endSong();
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		let room = await runInDurableObject(stub, async (_room, state) => (await state.storage.get<RoomState>('room'))!);
		expect(room.nowPlaying?.singer).toBe('Ben');
		expect(room.history[0]?.singer).toBe('Ana');

		// With the switch off, the song ends and nothing starts.
		host.send({ type: 'queueSettings', settings: { autoNext: false } });
		host.send({ type: 'enqueue', song: DEMO_SONGS[0], singer: 'Cy' });
		// Earlier states may still be waiting to be read: wait for the one with both changes.
		for (let seen = await host.next('state'); seen.state.queueSettings.autoNext || !seen.state.queue.some((entry) => entry.singer === 'Cy'); seen = await host.next('state'));
		await endSong();
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		room = await runInDurableObject(stub, async (_room, state) => (await state.storage.get<RoomState>('room'))!);
		expect(room.nowPlaying).toBeNull();
		expect(room.queue.map((entry) => entry.singer)).toEqual(['Cy']);
		host.socket.close();
	});

	it('starts a room only from a page on this site, so another site cannot replace the host id', async () => {
		const post = (headers: Record<string, string>) =>
			SELF.fetch(`${ORIGIN}/host`, { method: 'POST', redirect: 'manual', headers: { 'cf-connecting-ip': `10.8.0.${++hosts}`, ...headers } });
		expect((await post({ origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })).status).toBe(403);
		expect((await post({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
		expect((await post({ origin: ORIGIN, 'sec-fetch-site': 'same-origin' })).status).toBe(303);
	});

	it('limits how many rooms one address can make in a minute', async () => {
		const statuses: number[] = [];
		for (let i = 0; i < 7; i++) statuses.push((await SELF.fetch(`${ORIGIN}/host`, { method: 'POST', redirect: 'manual', headers: { 'cf-connecting-ip': '10.9.9.9' } })).status);
		expect(statuses).toContain(429);
	});
});

describe("a room's alarm", () => {
	/** The room's next alarm, in ms from now. */
	async function nextAlarmIn(stub: DurableObjectStub): Promise<number> {
		const at = await runInDurableObject(stub, (_room, state) => state.storage.getAlarm());
		expect(at).not.toBeNull();
		return at! - Date.now();
	}

	it('waits longer after each run that fails, even when a step asks for now (2026-12-05 loop)', async () => {
		const { code } = await startNight();
		const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
		await runInDurableObject(stub, (room) => {
			// A song whose end is past and cannot be moved on from: the step throws, and the next
			// alarm the room asks for is now. Before the pace, that alarm ran again at once, forever.
			const broken = room as unknown as { endSongIfOver(): Promise<void>; schedule(): Promise<void>; setAlarm(at: number): Promise<void> };
			broken.endSongIfOver = () => Promise.reject(new Error('song cannot end'));
			broken.schedule = () => broken.setAlarm(Date.now());
		});
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		expect(await nextAlarmIn(stub)).toBeGreaterThan(25_000);
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		expect(await nextAlarmIn(stub)).toBeGreaterThan(55_000);
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		expect(await nextAlarmIn(stub)).toBeGreaterThan(115_000);
		const pace = await runInDurableObject(stub, (_room, state) => state.storage.get<{ failures: number; runsThisHour: number }>('alarmPace'));
		expect(pace).toMatchObject({ failures: 3, runsThisHour: 3 });
	});

	it('never runs sooner than 5 s after the last run, even when every run is clean', async () => {
		const { code } = await startNight();
		const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
		await runInDurableObject(stub, (room) => {
			const looping = room as unknown as { schedule(): Promise<void>; setAlarm(at: number): Promise<void> };
			looping.schedule = () => looping.setAlarm(Date.now() - 1_000);
		});
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		expect(await nextAlarmIn(stub)).toBeGreaterThan(4_000);
	});

	it('does not throw when a run fails before its steps, so Cloudflare does not run it again outside the pace', async () => {
		const { code } = await startNight();
		const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
		await runInDurableObject(stub, (room) => {
			(room as unknown as { alarmSteps(): Promise<never> }).alarmSteps = () => Promise.reject(new Error('storage gone'));
		});
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		expect(await nextAlarmIn(stub)).toBeGreaterThan(25_000);
	});

	it('wakes at the end of the countdown for a song not ready to sing, so it is held then', async () => {
		const { code } = await startNight();
		const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
		await runInDurableObject(stub, async (room) => {
			const inside = room as unknown as { room: RoomState; schedule(): Promise<void> };
			const entry = { id: 'e1', song: DEMO_SONGS[0], singer: 'Ana', addedAt: Date.now() } as unknown as RoomState['queue'][number];
			inside.room = { ...inside.room, nowPlaying: entry, playback: { startedAt: Date.now() + 12_000, pausedAt: null } };
			await inside.schedule();
		});
		const wait = await nextAlarmIn(stub);
		expect(wait).toBeGreaterThan(10_000);
		expect(wait).toBeLessThanOrEqual(12_000);
	});

	it('keeps nothing in a room that is over', async () => {
		const { code } = await startNight();
		const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
		await runInDurableObject(stub, (_room, state) => state.storage.put('hostSeenAt', Date.now() - RELAY_ROOM_TTL_MS - 1));
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		const left = await runInDurableObject(stub, async (_room, state) => [...(await state.storage.list()).keys()]);
		expect(left).toEqual([]);
	});
});

describe("a host's own data", () => {
	it("keeps the host's liked songs from night to night in the same browser, tells screens only what changed, and keeps them from guest devices", async () => {
		const first = await startNight();
		expect(first.hostCookie).toMatch(/^songbird_host=[A-Za-z0-9_-]{43}$/);
		const firstHost = await connect(first.cookie, { role: 'admin', key: first.key });
		expect((await firstHost.next('library')).library.favorites).toEqual([]);
		const phone = await connect(await joinCookie(first.code), { role: 'guest', name: 'Ana', device: 'phone-ana-1' });
		await phone.next('library');
		// A guest's heart is kept on the guest's own device (device-likes.ts): the room refuses it.
		phone.send({ type: 'favorite', song: DEMO_SONGS[1], on: true });
		expect(await phone.next('error')).toEqual({ type: 'error', reason: 'not-allowed' });
		// The host's like reaches the host screen as the one part that changed.
		firstHost.send({ type: 'favorite', song: DEMO_SONGS[1], on: true });
		const liked = await firstHost.next('libraryUpdate');
		expect(Object.keys(liked.update)).toEqual(['favorites']);
		expect(liked.update.favorites?.map((favorite) => [favorite.song.id, favorite.by])).toEqual([[DEMO_SONGS[1].id, ['Host']]]);
		// A playlist anyone makes reaches both. It is the first change the guest device hears of:
		// the like was not sent to it.
		phone.send({ type: 'makePlaylist', name: 'Duets', song: DEMO_SONGS[2] });
		const made = await phone.next('libraryUpdate');
		expect(Object.keys(made.update)).toEqual(['playlists']);
		expect((await firstHost.next('libraryUpdate')).update.playlists?.map((playlist) => playlist.name)).toEqual(['Duets']);
		// A guest device that joins now gets its part whole, with no Liked songs.
		const late = await connect(await joinCookie(first.code), { role: 'guest', name: 'Ben', device: 'phone-ben-1' });
		const part = (await late.next('library')).library;
		expect(part.favorites).toEqual([]);
		expect(part.playlists.map((playlist) => playlist.name)).toEqual(['Duets']);
		// The Soundstage gets only the recap.
		const stage = await connect(first.cookie, { role: 'stage', key: first.key });
		expect((await stage.next('library')).library).toEqual({ favorites: [], playlists: [], nights: [], recap: null });
		for (const screen of [phone, late, stage, firstHost]) screen.socket.close();

		// The next night in the same browser keeps the same host id and sees the favorite.
		const second = await startNight(first.hostCookie);
		expect(second.hostCookie).toBe(first.hostCookie);
		const host = await connect(second.cookie, { role: 'admin', key: second.key });
		expect((await host.next('library')).library.favorites.map((favorite) => favorite.song.id)).toEqual([DEMO_SONGS[1].id]);
		host.socket.close();

		// Another browser starts with its own, empty library.
		const other = await startNight();
		expect(other.hostCookie).not.toBe(first.hostCookie);
		const otherHost = await connect(other.cookie, { role: 'admin', key: other.key });
		expect((await otherHost.next('library')).library.favorites).toEqual([]);
		otherHost.socket.close();
	});

	it('lets only the host take favorites away or show the recap', async () => {
		const { code, key, cookie } = await startNight();
		const phone = await connect(await joinCookie(code), { role: 'guest', name: 'Ana' });
		await phone.next('library');
		phone.send({ type: 'unfavorite', key: 'anything' });
		expect(await phone.next('error')).toEqual({ type: 'error', reason: 'not-allowed' });
		const host = await connect(cookie, { role: 'admin', key });
		await host.next('library');
		host.send({ type: 'recap', on: true });
		expect(await host.next('error')).toEqual({ type: 'error', reason: 'nothing-sung' });
		phone.socket.close();
		host.socket.close();
	});

	it("answers phones' song suggestions, and keeps the host's settings and singers' voices for the next night", async () => {
		const first = await startNight();
		const host = await connect(first.cookie, { role: 'admin', key: first.key });
		expect(await host.next('suggestOn')).toEqual({ type: 'suggestOn', fits: true, taste: true, rangeCheck: true });
		// Outside sources off, so the test stays off the network.
		host.send({ type: 'suggestSettings', settings: { taste: false, listenbrainz: false, wikidata: false } });
		expect(await host.next('suggestOn')).toEqual({ type: 'suggestOn', fits: true, taste: false, rangeCheck: true });

		const phone = await connect(await joinCookie(first.code), { role: 'guest', name: 'Ana', device: 'phone-ana-2' });
		phone.send({ type: 'rangeCheck', lowest: 52, highest: 74 });
		phone.send({ type: 'suggest', mode: 'me' });
		const answer = await phone.next('suggestions');
		expect(answer.view.singer).toBe('Ana');
		expect(answer.view.taste).toBe(false);
		// The phone hears again when its voice is saved, also if the room slept in between.
		const again = await phone.next('suggestions');
		expect(again.view.voice).not.toBeNull();
		phone.socket.close();
		host.socket.close();

		const second = await startNight(first.hostCookie);
		const nextHost = await connect(second.cookie, { role: 'admin', key: second.key });
		expect(await nextHost.next('suggestOn')).toEqual({ type: 'suggestOn', fits: true, taste: false, rangeCheck: true });
		nextHost.send({ type: 'suggestAdmin' });
		const admin = await nextHost.next('suggestAdmin');
		expect(admin.view.singers.map((singer) => singer.name)).toEqual(['Ana']);
		// Discover on the host screen: lists for the room, or for one singer, beside the settings.
		nextHost.send({ type: 'suggest', mode: 'room' });
		expect((await nextHost.next('suggestions')).view).toMatchObject({ mode: 'room', singer: '' });
		nextHost.send({ type: 'suggest', mode: 'me', singer: 'Ana' });
		const ana = await nextHost.next('suggestions');
		expect(ana.view).toMatchObject({ mode: 'me', singer: 'Ana' });
		expect(ana.view.voice).not.toBeNull();
		nextHost.socket.close();
	});

	it('keeps a library larger than one stored value', async () => {
		const stub = env.HOSTS.get(env.HOSTS.idFromName('large-library-test'));
		const library = emptyLibrary();
		// About 3 MB of history, past the 2 MB a single stored value may hold.
		library.nights = Array.from({ length: 150 }, (_, n) => ({
			id: `night-${n}`,
			startedAt: n,
			lastAt: n,
			sung: Array.from({ length: 200 }, (_, i) => ({ key: `deezer:${n}-${i}-${'x'.repeat(60)}`, singers: ['Ana'], at: i }))
		}));
		await stub.saveLibrary(library);
		const back = (await stub.library()) as unknown as Library;
		expect(back.nights).toHaveLength(150);
		expect(back.nights[149].sung[199].key).toBe(library.nights[149].sung[199].key);
		// Smaller again: pieces left from the larger one are removed.
		await stub.saveLibrary(emptyLibrary());
		expect(((await stub.library()) as unknown as Library).nights).toEqual([]);
		await runInDurableObject(stub, async (_host, state) => {
			expect([...(await state.storage.list()).keys()].sort()).toEqual(['library:0', 'library:pieces']);
		});
	});
});

describe('the relay pages', () => {
	it('asks phones with no room for the code on the TV, and offers hosts a new room', async () => {
		const response = await SELF.fetch(`${ORIGIN}/`);
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('text/html');
		const page = await response.text();
		expect(page).toContain('Type the room code shown on the Soundstage');
		// One plain box: the code reads as a word, with no slots, gap or wide letter spacing (Trevor, 2026-12-10).
		expect(page).toContain('maxlength="6"');
		expect(page).toContain('pattern="[A-Za-z]{6}"');
		expect(page).not.toContain('·');
		expect(page).not.toContain('class="slots"');
		expect(page).not.toContain('letter-spacing:.42em');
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
		const admin = await SELF.fetch(`${ORIGIN}/admin`, { headers: { cookie } });
		expect(admin.status).toBe(200);
		expect(await admin.text()).toContain('/_app/');
	});

	it('sends the host screen and Soundstage to the room-code page when there is no room', async () => {
		for (const path of ['/admin', '/stage', '/admin/']) {
			const none = await SELF.fetch(`${ORIGIN}${path}`, { redirect: 'manual' });
			expect(none.status).toBe(302);
			expect(none.headers.get('location')).toBe('/');
		}
		const stale = await SELF.fetch(`${ORIGIN}/admin`, { redirect: 'manual', headers: { cookie: 'songbird_room=QQQQQQ' } });
		expect(stale.status).toBe(302);
		expect(stale.headers.get('set-cookie')).toContain('songbird_room=;');
		// A screen that lost its room learns it from the socket address: 404 only without a room.
		expect((await SELF.fetch(`${ORIGIN}/api/socket`)).status).toBe(404);
		const { cookie } = await startNight();
		const open = await SELF.fetch(`${ORIGIN}/api/socket`, { headers: { cookie } });
		expect(open.status).toBe(426);
		await open.text();
	});

	it('opens the host screen for the browser that started the night, from the installed app or a page visit, and the guest page for others', async () => {
		const { cookie, hostCookie } = await startNight();
		const host = await SELF.fetch(`${ORIGIN}/?app`, { redirect: 'manual', headers: { cookie: `${cookie}; ${hostCookie}` } });
		expect(host.status).toBe(302);
		expect(host.headers.get('location')).toBe('/admin');
		const guest = await SELF.fetch(`${ORIGIN}/?app`, { redirect: 'manual', headers: { cookie } });
		expect(guest.status).toBe(200);
		expect(await guest.text()).toContain('/_app/');
		const other = await startNight();
		const otherHost = await SELF.fetch(`${ORIGIN}/?app`, { redirect: 'manual', headers: { cookie: `${cookie}; ${other.hostCookie}` } });
		expect(otherHost.status).toBe(200);
		await otherHost.text();
		const none = await SELF.fetch(`${ORIGIN}/?app`, { redirect: 'manual' });
		expect(none.headers.get('x-relay-page')).toBe('code');
		await none.text();

		// The host's browser opening the guest address, such as a reload after an error, goes back to the host screen.
		const reload = await SELF.fetch(`${ORIGIN}/`, { redirect: 'manual', headers: { cookie: `${cookie}; ${hostCookie}`, 'sec-fetch-mode': 'navigate' } });
		expect(reload.status).toBe(302);
		expect(reload.headers.get('location')).toBe('/admin');
		// The service worker keeping its copy of the page is not a visit.
		const copy = await SELF.fetch(`${ORIGIN}/`, { redirect: 'manual', headers: { cookie: `${cookie}; ${hostCookie}`, 'sec-fetch-mode': 'cors' } });
		expect(copy.status).toBe(200);
		await copy.text();
		const guestVisit = await SELF.fetch(`${ORIGIN}/`, { redirect: 'manual', headers: { cookie, 'sec-fetch-mode': 'navigate' } });
		expect(guestVisit.status).toBe(200);
		await guestVisit.text();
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
		const response = await SELF.fetch(`${ORIGIN}/api/nothing-here`, { headers: { cookie } });
		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'not-found' });
	});

	it('serves the home screen manifest and icons to every phone, room or not', async () => {
		// Browsers fetch the manifest without cookies, so it must not depend on the room cookie.
		const manifest = await SELF.fetch(`${ORIGIN}/manifest.webmanifest`);
		expect(manifest.status).toBe(200);
		expect(manifest.headers.get('content-type')).toBe('application/manifest+json');
		const body = (await manifest.json()) as { start_url: string; display: string; icons: { src: string }[] };
		expect(body.start_url).toBe('/?app');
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
