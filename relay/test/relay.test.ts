import { env, listDurableObjectIds, runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { bodyFrames, decodeFrame, encodeFrame, RELAY_ROOM_TTL_MS } from '../../src/lib/core/joining/relay.ts';

const ORIGIN = 'https://songbird.trevorgoldsmith.dev';

interface Laptop {
	socket: WebSocket;
	frames: { header: Record<string, unknown>; payload: Uint8Array }[];
	next: (t: string) => Promise<{ header: Record<string, unknown>; payload: Uint8Array }>;
}

let laptops = 0;

async function createRoom(): Promise<{ code: string; secret: string }> {
	// A new address each time, so the per-address limit on new rooms does not trip.
	const response = await SELF.fetch(`${ORIGIN}/_relay/rooms`, { method: 'POST', headers: { 'cf-connecting-ip': `10.0.0.${++laptops}` } });
	expect(response.status).toBe(200);
	return response.json();
}

async function connectLaptop(code: string, secret: string): Promise<Laptop> {
	const response = await SELF.fetch(`${ORIGIN}/_relay/host?code=${code}`, { headers: { upgrade: 'websocket', authorization: `Bearer ${secret}` } });
	expect(response.status).toBe(101);
	const socket = response.webSocket!;
	socket.accept();
	const frames: Laptop['frames'] = [];
	const waiting: { t: string; resolve: (frame: Laptop['frames'][number]) => void }[] = [];
	// Test sockets hand binary messages over as Blobs; a chain keeps them in order.
	let chain = Promise.resolve();
	socket.addEventListener('message', (event) => {
		chain = chain.then(async () => {
			const data = event.data instanceof Blob ? await event.data.arrayBuffer() : (event.data as ArrayBuffer);
			const frame = decodeFrame(data);
			if (!frame) return;
			const waiter = waiting.findIndex((entry) => entry.t === frame.header.t);
			if (waiter >= 0) waiting.splice(waiter, 1)[0].resolve(frame);
			else frames.push(frame);
		});
	});
	const next = (t: string) => {
		const ready = frames.findIndex((frame) => frame.header.t === t);
		if (ready >= 0) return Promise.resolve(frames.splice(ready, 1)[0]);
		return new Promise<Laptop['frames'][number]>((resolve) => waiting.push({ t, resolve }));
	};
	return { socket, frames, next };
}

async function joinCookie(code: string): Promise<string> {
	const response = await SELF.fetch(`${ORIGIN}/join/${code.toLowerCase()}`, { redirect: 'manual' });
	expect(response.status).toBe(302);
	expect(response.headers.get('location')).toBe('/');
	return response.headers.get('set-cookie')!.split(';')[0];
}

describe('the relay', () => {
	it('gives each laptop its own code for the night, and only that laptop can host it', async () => {
		const a = await createRoom();
		const b = await createRoom();
		expect(a.code).toMatch(/^[A-HJKMNP-Z]{6}$/);
		expect(a.code).not.toBe(b.code);
		const wrong = await SELF.fetch(`${ORIGIN}/_relay/host?code=${a.code}`, { headers: { upgrade: 'websocket', authorization: `Bearer ${b.secret}` } });
		expect(wrong.status).toBe(403);
	});

	it('sends phones back to the code page while the laptop is not connected', async () => {
		const { code } = await createRoom();
		const response = await SELF.fetch(`${ORIGIN}/join/${code}`, { redirect: 'manual' });
		expect(response.status).toBe(302);
		expect(response.headers.get('location')).toBe('/?code=wrong');
		expect(response.headers.get('set-cookie')).toBeNull();
	});

	it('passes a phone request to the laptop and its answer back', async () => {
		const { code, secret } = await createRoom();
		const laptop = await connectLaptop(code, secret);
		const cookie = await joinCookie(code);

		const answer = SELF.fetch(`${ORIGIN}/api/search?q=abba`, { headers: { cookie, 'x-songbird-key': 'stolen', 'accept-language': 'sv' } });
		const request = await laptop.next('req');
		expect(request.header).toMatchObject({ t: 'req', method: 'GET', path: '/api/search?q=abba' });
		const headers = Object.fromEntries(request.header.headers as [string, string][]);
		expect(headers['accept-language']).toBe('sv');
		expect(headers['x-forwarded-host']).toBe('songbird.trevorgoldsmith.dev');
		expect(headers['x-songbird-key']).toBeUndefined();
		expect(headers.cookie).toBeUndefined();
		expect((await laptop.next('end')).header.id).toBe(request.header.id);

		const id = request.header.id as string;
		laptop.socket.send(encodeFrame({ t: 'res', id, status: 200, headers: [['content-type', 'application/json'], ['set-cookie', 'x=1']] }));
		for (const frame of bodyFrames(id, new TextEncoder().encode('{"songs":[]}'))) laptop.socket.send(frame);
		const response = await answer;
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('application/json');
		expect(response.headers.get('set-cookie')).toBeNull();
		expect(await response.text()).toBe('{"songs":[]}');
		laptop.socket.close();
	});

	it('never lets audio or host controls through', async () => {
		const { code, secret } = await createRoom();
		const laptop = await connectLaptop(code, secret);
		const cookie = await joinCookie(code);
		for (const path of [`/api/stems/${'a'.repeat(64)}/htdemucs/vocals.wav`, '/api/downloads/abcdefghijk.m4a', '/api/diagnostics', '/api/socket?role=admin']) {
			expect((await SELF.fetch(`${ORIGIN}${path}`, { headers: { cookie } })).status).toBe(404);
		}
		expect(laptop.frames.filter((frame) => frame.header.t === 'req')).toHaveLength(0);
		laptop.socket.close();
	});

	it("carries a phone's room socket both ways, and sends one frame to many phones", async () => {
		const { code, secret } = await createRoom();
		const laptop = await connectLaptop(code, secret);
		const cookie = await joinCookie(code);

		const phones = await Promise.all(
			[1, 2].map(async () => {
				const response = await SELF.fetch(`${ORIGIN}/api/socket?v=1&role=guest&name=Maya`, { headers: { cookie, upgrade: 'websocket' } });
				expect(response.status).toBe(101);
				const socket = response.webSocket!;
				socket.accept();
				return socket;
			})
		);
		const opened = [await laptop.next('open'), await laptop.next('open')];
		expect(opened[0].header.path).toBe('/api/socket?v=1&role=guest&name=Maya');
		const channels = opened.map((frame) => frame.header.ch as string);

		const heard = phones.map((socket) => new Promise<string>((resolve) => socket.addEventListener('message', (event) => resolve(event.data as string))));
		laptop.socket.send(encodeFrame({ t: 'send', chs: channels }, '{"type":"state"}'));
		expect(await Promise.all(heard)).toEqual(['{"type":"state"}', '{"type":"state"}']);

		phones[0].send('{"type":"react","reaction":"clap"}');
		const message = await laptop.next('msg');
		expect(channels).toContain(message.header.ch);
		expect(new TextDecoder().decode(message.payload)).toBe('{"type":"react","reaction":"clap"}');
		laptop.socket.close();
	});

	it('tells phones the room is not on once the laptop goes', async () => {
		const { code, secret } = await createRoom();
		const laptop = await connectLaptop(code, secret);
		const cookie = await joinCookie(code);
		laptop.socket.close(1000, 'bye');
		await new Promise((resolve) => setTimeout(resolve, 50));
		const notOn = await SELF.fetch(`${ORIGIN}/`, { headers: { cookie } });
		expect(notOn.status).toBe(503);
		expect(notOn.headers.get('x-relay-page')).toBe('not-on');
		// Looks again by itself, so a home screen icon joins once the laptop is back.
		expect(await notOn.text()).toContain('location.reload()');
	});

	it('frees the code when the night is over and clears the phone cookie', async () => {
		const { code } = await createRoom();
		const id = env.ROOMS.idFromName(code);
		const stub = env.ROOMS.get(id);
		await runInDurableObject(stub, async (_room, state) => {
			await state.storage.put('hostSeenAt', Date.now() - RELAY_ROOM_TTL_MS - 1);
		});
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		const response = await SELF.fetch(`${ORIGIN}/`, { headers: { cookie: `songbird_room=${code}` } });
		expect(response.status).toBe(404);
		expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
		// Marked as the relay's own page, so a home screen icon shows it instead of the saved room page.
		expect(response.headers.get('x-relay-page')).toBe('closed');
		expect(await response.text()).toContain('closed for the night');
		expect((await listDurableObjectIds(env.ROOMS)).length).toBeGreaterThan(0);
	});

	it('limits how many rooms one address can make in a minute', async () => {
		const statuses: number[] = [];
		for (let i = 0; i < 7; i++) statuses.push((await SELF.fetch(`${ORIGIN}/_relay/rooms`, { method: 'POST', headers: { 'cf-connecting-ip': '10.9.9.9' } })).status);
		expect(statuses).toContain(429);
	});

	it('asks phones with no room for the code on the TV', async () => {
		const response = await SELF.fetch(`${ORIGIN}/`);
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('text/html');
		const page = await response.text();
		expect(page).toContain('Type the 6 letters shown on the TV');
		expect(page).toContain('maxlength="6"');
		expect(page).toContain("font-family:'Pacifico'");
		expect(page).not.toContain('Letters only');
		expect(page).toContain('<link rel="manifest" href="/manifest.webmanifest">');
		expect(response.headers.get('x-relay-page')).toBe('code');
		expect(page).not.toContain('location.reload()');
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
		expect((await SELF.fetch(`${ORIGIN}/icons/other.png`)).status).toBe(404);
	});

	it('never marks a page from the laptop as its own', async () => {
		const { code, secret } = await createRoom();
		const laptop = await connectLaptop(code, secret);
		const cookie = await joinCookie(code);
		const pending = SELF.fetch(`${ORIGIN}/`, { headers: { cookie } });
		const request = await laptop.next('req');
		const id = request.header.id as string;
		laptop.socket.send(encodeFrame({ t: 'res', id, status: 200, headers: [['content-type', 'text/html'], ['x-relay-page', 'code']] }));
		for (const frame of bodyFrames(id, new TextEncoder().encode('<p>room</p>'))) laptop.socket.send(frame);
		const response = await pending;
		expect(response.status).toBe(200);
		expect(response.headers.get('x-relay-page')).toBeNull();
		laptop.socket.close();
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

	it('joins only at /join/<CODE>', async () => {
		const { code, secret } = await createRoom();
		const laptop = await connectLaptop(code, secret);
		expect((await SELF.fetch(`${ORIGIN}/join/${code}`, { redirect: 'manual' })).status).toBe(302);
		const old = await SELF.fetch(`${ORIGIN}/${code}`, { redirect: 'manual' });
		expect(old.status).toBe(404);
		expect(old.headers.get('set-cookie')).toBeNull();
		laptop.socket.close();
	});

	it('takes a typed code from the page, in any case and with spaces', async () => {
		const { code, secret } = await createRoom();
		const laptop = await connectLaptop(code, secret);
		const typed = `${code.slice(0, 3).toLowerCase()} ${code.slice(3)}`;
		const response = await SELF.fetch(`${ORIGIN}/?join=${encodeURIComponent(typed)}`, { redirect: 'manual' });
		expect(response.status).toBe(302);
		expect(response.headers.get('set-cookie')).toContain(`songbird_room=${code}`);
		const wrong = await SELF.fetch(`${ORIGIN}/?code=wrong`);
		expect(wrong.status).toBe(404);
		expect(await wrong.text()).toContain('No room has that code');
		laptop.socket.close();
	});
});
