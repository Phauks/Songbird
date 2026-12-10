import { env, runInDurableObject, SELF } from 'cloudflare:test';
import type { Screen } from '../src/screen.ts';
import { describe, expect, it } from 'vitest';
import type { ServerMessage } from '../../src/lib/core/room/protocol.ts';
import type { ScreenInfo, ShowAnswer } from '../../src/lib/core/screens/screens.ts';
import type { OutputInfo } from '../../src/lib/core/screens/outputs.ts';
import { PROTOCOL_VERSION } from '../../src/lib/core/updates/version.ts';

const ORIGIN = 'https://songbird.trevorgoldsmith.dev';

let hosts = 600;
let screens = 0;

/** Starts a room as "Start a new room" does; `hostCookie` keeps the same host from an earlier room. */
async function startRoom(hostCookie?: string): Promise<{ key: string; code: string; cookie: string; hostCookie: string }> {
	const headers: Record<string, string> = { 'cf-connecting-ip': `10.0.6.${++hosts}` };
	if (hostCookie) headers.cookie = hostCookie;
	const response = await SELF.fetch(`${ORIGIN}/host`, { method: 'POST', redirect: 'manual', headers });
	const key = /key=([A-Za-z0-9_-]+)$/.exec(response.headers.get('location') ?? '')![1];
	const cookies = response.headers.getSetCookie().map((line) => line.split(';')[0]);
	const room = cookies.find((line) => line.startsWith('songbird_room='))!;
	return { key, code: room.split('=')[1], cookie: cookies.join('; '), hostCookie: cookies.find((line) => line.startsWith('songbird_host='))! };
}

/** A new screen: its cookie, as /show sets it the first time. */
async function newScreen(): Promise<string> {
	const id = `screen-${++screens}-${'x'.repeat(24)}`;
	return `songbird_screen=${id}`;
}

async function ask(screen: string): Promise<{ answer: ShowAnswer; roomCookie: string | null }> {
	const response = await SELF.fetch(`${ORIGIN}/api/screen`, { headers: { cookie: screen, 'user-agent': 'Mozilla/5.0 (Linux; Android 9; AFTKA) Silk/124 Chrome/124 Safari/537.36' } });
	expect(response.status).toBe(200);
	const roomCookie = response.headers.getSetCookie().find((line) => line.startsWith('songbird_room='))?.split(';')[0] ?? null;
	return { answer: (await response.json()) as ShowAnswer, roomCookie };
}

async function addScreen(host: { key: string; cookie: string }, code: string): Promise<Response> {
	return SELF.fetch(`${ORIGIN}/api/screens`, {
		method: 'POST',
		headers: { cookie: host.cookie, 'x-songbird-key': host.key, 'content-type': 'application/json' },
		body: JSON.stringify({ code })
	});
}

async function list(host: { key: string; cookie: string }): Promise<ScreenInfo[]> {
	const response = await SELF.fetch(`${ORIGIN}/api/screens`, { headers: { cookie: host.cookie, 'x-songbird-key': host.key } });
	return ((await response.json()) as { screens: ScreenInfo[] }).screens;
}

async function socket(cookie: string, role: string, key: string): Promise<ServerMessage> {
	const query = new URLSearchParams({ v: String(PROTOCOL_VERSION), role, key });
	const response = await SELF.fetch(`${ORIGIN}/api/socket?${query}`, { headers: { upgrade: 'websocket', cookie } });
	const ws = response.webSocket!;
	ws.accept();
	const first = await new Promise<ServerMessage>((resolve) => ws.addEventListener('message', (event) => resolve(JSON.parse(event.data as string) as ServerMessage), { once: true }));
	ws.close();
	return first;
}

async function closeRoom(host: { key: string; cookie: string }): Promise<void> {
	const query = new URLSearchParams({ v: String(PROTOCOL_VERSION), role: 'admin', key: host.key });
	const response = await SELF.fetch(`${ORIGIN}/api/socket?${query}`, { headers: { upgrade: 'websocket', cookie: host.cookie } });
	const ws = response.webSocket!;
	ws.accept();
	const closed = new Promise((resolve) => ws.addEventListener('close', resolve));
	ws.send(JSON.stringify({ type: 'closeRoom' }));
	await closed;
}

describe('screens added by their code', () => {
	it('gives a screen its cookie on the waiting page', async () => {
		const response = await SELF.fetch(`${ORIGIN}/show`);
		expect(response.headers.getSetCookie().some((line) => line.startsWith('songbird_screen=') && line.includes('HttpOnly'))).toBe(true);
		const again = await SELF.fetch(`${ORIGIN}/show`, { headers: { cookie: await newScreen() } });
		expect(again.headers.getSetCookie()).toEqual([]);
		await response.body?.cancel();
		await again.body?.cancel();
	});

	it('shows a code, then the room once the host types it', async () => {
		const screen = await newScreen();
		const waiting = await ask(screen);
		expect(waiting.answer.kind).toBe('code');
		const code = waiting.answer.kind === 'code' ? waiting.answer.code : '';
		expect(code).toMatch(/^\d{4}$/);
		// The same code until it runs out.
		expect((await ask(screen)).answer).toEqual(waiting.answer);

		const host = await startRoom();
		expect((await addScreen(host, '0000x')).status).toBe(400);
		const added = await addScreen(host, code);
		expect(added.status).toBe(200);
		const [info] = ((await added.json()) as { screens: ScreenInfo[] }).screens;
		expect(info.name).toBe('Fire TV');
		expect(info.online).toBe(false);
		// A code works once.
		expect((await addScreen(host, code)).status).toBe(404);

		const joined = await ask(screen);
		expect(joined.answer.kind).toBe('room');
		expect(joined.roomCookie).toBe(`songbird_room=${host.code}`);
		const key = joined.answer.kind === 'room' ? joined.answer.key : '';

		// The screen key opens the Soundstage, never the host screen.
		expect((await socket(joined.roomCookie!, 'stage', key)).type).not.toBe('error');
		expect(await socket(joined.roomCookie!, 'admin', key)).toMatchObject({ type: 'error', reason: 'host-key' });
		// It reads what the Soundstage shows, and changes nothing.
		const pictures = await SELF.fetch(`${ORIGIN}/api/pictures`, { headers: { cookie: joined.roomCookie!, 'x-songbird-key': key } });
		expect(pictures.status).toBe(200);
		await pictures.body?.cancel();
		const clear = await SELF.fetch(`${ORIGIN}/api/photos`, { method: 'DELETE', headers: { cookie: joined.roomCookie!, 'x-songbird-key': key } });
		expect(clear.status).toBe(403);
		await clear.body?.cancel();
		const notHost = await SELF.fetch(`${ORIGIN}/api/screens`, { headers: { cookie: joined.roomCookie!, 'x-songbird-key': key } });
		expect(notHost.status).toBe(403);
		await notHost.body?.cancel();
	});

	it("comes back by itself in the host's next room, until the host removes it", async () => {
		const screen = await newScreen();
		const first = await startRoom();
		const waiting = await ask(screen);
		await (await addScreen(first, waiting.answer.kind === 'code' ? waiting.answer.code : '')).body?.cancel();
		const [info] = await list(first);

		const renamed = await SELF.fetch(`${ORIGIN}/api/screens/${info.id}`, {
			method: 'POST',
			headers: { cookie: first.cookie, 'x-songbird-key': first.key, 'content-type': 'application/json' },
			body: JSON.stringify({ name: ' Living room ' })
		});
		expect(((await renamed.json()) as { screens: ScreenInfo[] }).screens[0].name).toBe('Living room');

		const second = await startRoom(first.hostCookie);
		expect(second.code).not.toBe(first.code);
		const next = await ask(screen);
		expect(next.answer.kind).toBe('room');
		expect(next.roomCookie).toBe(`songbird_room=${second.code}`);
		expect((await list(second)).map((s) => s.name)).toEqual(['Living room']);

		const removed = await SELF.fetch(`${ORIGIN}/api/screens/${info.id}`, { method: 'DELETE', headers: { cookie: second.cookie, 'x-songbird-key': second.key } });
		expect(((await removed.json()) as { screens: ScreenInfo[] }).screens).toEqual([]);
		expect((await ask(screen)).answer.kind).toBe('code');
		const oldKey = next.answer.kind === 'room' ? next.answer.key : '';
		expect(await socket(next.roomCookie!, 'stage', oldKey)).toMatchObject({ type: 'error', reason: 'host-key' });
	});

	it("goes to another host who types its code, and leaves the first host's list", async () => {
		const screen = await newScreen();
		const code = async () => {
			const { answer } = await ask(screen);
			return answer.kind === 'code' ? answer.code : '';
		};
		const a = await startRoom();
		await (await addScreen(a, await code())).body?.cancel();
		// a's room closes: the screen shows a code again, and b types it.
		await closeRoom(a);
		const b = await startRoom();
		await (await addScreen(b, await code())).body?.cancel();
		expect((await list(b)).length).toBe(1);
		// a's next room does not take it back, and forgets it.
		const a2 = await startRoom(a.hostCookie);
		expect(await list(a2)).toEqual([]);
		expect((await ask(screen)).roomCookie).toBe(`songbird_room=${b.code}`);
	});

	it('lines several Soundstages up on the slowest, and lets go when it leaves', async () => {
		const host = await startRoom();
		const open = async () => {
			const query = new URLSearchParams({ v: String(PROTOCOL_VERSION), role: 'stage', key: host.key });
			const ws = (await SELF.fetch(`${ORIGIN}/api/socket?${query}`, { headers: { upgrade: 'websocket', cookie: host.cookie } })).webSocket!;
			const states: number[] = [];
			const waiting: Array<{ want: number; done: () => void }> = [];
			ws.addEventListener('message', (event) => {
				const message = JSON.parse(event.data as string) as ServerMessage;
				if (message.type !== 'state') return;
				states.push(message.state.stageDelay);
				for (const wait of waiting.filter((w) => w.want === message.state.stageDelay)) wait.done();
			});
			ws.accept();
			const until = (want: number) => (states.at(-1) === want ? Promise.resolve() : new Promise<void>((done) => waiting.push({ want, done })));
			return { ws, until };
		};
		const quick = await open();
		const slow = await open();
		await quick.until(0);
		quick.ws.send(JSON.stringify({ type: 'stageDelay', seconds: 0.04 }));
		await slow.until(0.04);
		slow.ws.send(JSON.stringify({ type: 'stageDelay', seconds: 0.25 }));
		await quick.until(0.25);
		// The quicker one says it again: the room keeps the slower one's.
		quick.ws.send(JSON.stringify({ type: 'stageDelay', seconds: 0.05 }));
		slow.ws.close();
		await quick.until(0.05);
		quick.ws.close();
	});

	it('plays the song only where the host turned it on, and lines up only those', async () => {
		const host = await startRoom();
		const open = async (role: string, out: string) => {
			const query = new URLSearchParams({ v: String(PROTOCOL_VERSION), role, key: host.key, out });
			const ws = (await SELF.fetch(`${ORIGIN}/api/socket?${query}`, { headers: { upgrade: 'websocket', cookie: host.cookie, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36' } })).webSocket!;
			const seen: ServerMessage[] = [];
			const waiting: Array<{ test: (m: ServerMessage) => boolean; done: () => void }> = [];
			ws.addEventListener('message', (event) => {
				const message = JSON.parse(event.data as string) as ServerMessage;
				seen.push(message);
				for (const wait of waiting.filter((w) => w.test(message))) wait.done();
			});
			ws.accept();
			const until = (test: (m: ServerMessage) => boolean) => (seen.some(test) ? Promise.resolve() : new Promise<void>((done) => waiting.push({ test, done })));
			const forget = () => seen.splice(0);
			return { ws, until, forget };
		};
		const sound = (on: boolean) => (m: ServerMessage) => m.type === 'output' && m.sound === on;
		const delay = (seconds: number) => (m: ServerMessage) => m.type === 'state' && m.state.stageDelay === seconds;
		const turn = async (id: string, on: boolean) => {
			const response = await SELF.fetch(`${ORIGIN}/api/screens/sound`, {
				method: 'POST',
				headers: { cookie: host.cookie, 'x-songbird-key': host.key, 'content-type': 'application/json' },
				body: JSON.stringify({ id, on })
			});
			expect(response.status).toBe(200);
			return ((await response.json()) as { outputs: OutputInfo[] }).outputs;
		};

		const stage = await open('stage', 'stage-tab-0001');
		const here = await open('admin', 'host-tab-00001');
		// A Soundstage plays the song unless turned off; a host screen only once turned on.
		await stage.until(sound(true));
		await here.until(sound(false));
		stage.ws.send(JSON.stringify({ type: 'stageDelay', seconds: 0.1 }));
		await here.until(delay(0.1));
		// A host screen that is off holds nobody back.
		here.ws.send(JSON.stringify({ type: 'stageDelay', seconds: 0.3 }));
		stage.ws.send(JSON.stringify({ type: 'ping', sent: 1 }));
		await stage.until((m) => m.type === 'pong');
		await stage.until(delay(0.1));

		const outputs = await turn('host-tab-00001', true);
		await here.until(sound(true));
		await stage.until(delay(0.3));
		expect(outputs).toEqual([
			{ id: 'stage-tab-0001', kind: 'stage', name: 'Chrome on Windows', online: true, sound: true, delay: 0.1 },
			{ id: 'host-tab-00001', kind: 'host', name: 'Chrome on Windows', online: true, sound: true, delay: 0.3 }
		]);

		// Turned off, a Soundstage is told and plays nothing; the room keeps the host screen's delay.
		await turn('stage-tab-0001', false);
		await stage.until(sound(false));

		// The choice lasts for the room: the same tab coming back keeps it.
		here.ws.close();
		await stage.until(delay(0));
		const back = await open('admin', 'host-tab-00001');
		await back.until(sound(true));

		const bad = await SELF.fetch(`${ORIGIN}/api/screens/sound`, {
			method: 'POST',
			headers: { cookie: host.cookie, 'x-songbird-key': host.key, 'content-type': 'application/json' },
			body: JSON.stringify({ id: 'x', on: true })
		});
		expect(bad.status).toBe(400);
		await bad.body?.cancel();
		stage.ws.close();
		back.ws.close();
	});

	it("keeps a screen's sound with the host for later rooms", async () => {
		const screen = await newScreen();
		const first = await startRoom();
		const waiting = await ask(screen);
		await (await addScreen(first, waiting.answer.kind === 'code' ? waiting.answer.code : '')).body?.cancel();
		const [info] = await list(first);
		expect(info.sound).toBeUndefined();
		const off = await SELF.fetch(`${ORIGIN}/api/screens/sound`, {
			method: 'POST',
			headers: { cookie: first.cookie, 'x-songbird-key': first.key, 'content-type': 'application/json' },
			body: JSON.stringify({ id: info.id, on: false })
		});
		const answer = (await off.json()) as { screens: ScreenInfo[]; outputs: OutputInfo[] };
		expect(answer.screens[0].sound).toBe(false);
		expect(answer.outputs).toEqual([{ id: info.id, kind: 'screen', name: 'Fire TV', online: false, sound: false }]);

		const second = await startRoom(first.hostCookie);
		const next = await ask(screen);
		const key = next.answer.kind === 'room' ? next.answer.key : '';
		const query = new URLSearchParams({ v: String(PROTOCOL_VERSION), role: 'stage', key });
		const ws = (await SELF.fetch(`${ORIGIN}/api/socket?${query}`, { headers: { upgrade: 'websocket', cookie: next.roomCookie! } })).webSocket!;
		const told = new Promise<ServerMessage>((resolve) =>
			ws.addEventListener('message', (event) => {
				const message = JSON.parse(event.data as string) as ServerMessage;
				if (message.type === 'output') resolve(message);
			})
		);
		ws.accept();
		expect(await told).toEqual({ type: 'output', sound: false });
		ws.close();
		expect((await list(second))[0].sound).toBe(false);
	});

	it('counts wrong codes, so nobody can try every code for the screens waiting elsewhere', async () => {
		const host = await startRoom();
		const tryCode = (code: string) =>
			SELF.fetch(`${ORIGIN}/api/screens`, {
				method: 'POST',
				headers: { cookie: host.cookie, 'x-songbird-key': host.key, 'content-type': 'application/json', 'cf-connecting-ip': '10.0.6.250' },
				body: JSON.stringify({ code })
			});
		const statuses: number[] = [];
		// The limiter under test counts in clock minutes. A run that crosses into a new minute gets a
		// fresh count, so the refusal comes by try 11 whenever the run starts: at most 5 land in the
		// first minute and 5 in the second.
		for (let i = 0; i < 11; i++) statuses.push((await tryCode(`00${10 + i}`)).status);
		expect(statuses.slice(0, 5)).toEqual([404, 404, 404, 404, 404]);
		expect(statuses).toContain(429);
	});

	it('writes a waiting screen to storage only when something changed', async () => {
		const stub = env.SCREENS.get(env.SCREENS.idFromName('screen:writes-test'));
		const writes = await runInDurableObject(stub, async (screen: Screen, state) => {
			let count = 0;
			const put = state.storage.put.bind(state.storage);
			(state.storage as unknown as { put: unknown }).put = (...args: unknown[]) => {
				count++;
				return (put as (...a: unknown[]) => Promise<void>)(...args);
			};
			const first = await screen.answer('writes-test', 'Den', 1_000_000);
			const afterFirst = count;
			// The page asks again, two seconds later and again: the same code, and nothing written.
			expect(await screen.answer('writes-test', 'Den', 1_002_000)).toEqual(first);
			expect(await screen.answer('writes-test', 'Den', 1_004_000)).toEqual(first);
			return { afterFirst, total: count };
		});
		expect(writes.afterFirst).toBe(1);
		expect(writes.total).toBe(1);
	});

	it('needs a screen cookie to ask', async () => {
		const response = await SELF.fetch(`${ORIGIN}/api/screen`);
		expect(response.status).toBe(400);
		await response.body?.cancel();
	});
});
