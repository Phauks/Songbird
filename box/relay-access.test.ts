/**
 * The laptop's side of the relay (box/relay-access.ts), against a stand-in relay and a stand-in
 * room server, both on localhost. The real relay has its own tests in relay/test.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeFrame, encodeFrame, type ToLaptop } from '../src/lib/core/joining/relay.ts';
import { RelayAccess } from './relay-access.ts';

type Frame = { header: Record<string, unknown>; payload: Uint8Array };

/** A stand-in for relay/src: hands out codes and keeps the laptop's socket. */
function fakeRelay() {
	const codes = new Map<string, string>();
	let made = 0;
	let laptop: import('bun').ServerWebSocket<unknown> | null = null;
	const frames: Frame[] = [];
	const waiting: { t: string; resolve: (frame: Frame) => void }[] = [];
	const server = Bun.serve({
		port: 0,
		async fetch(request, srv) {
			const url = new URL(request.url);
			if (url.pathname === '/_relay/rooms' && request.method === 'POST') {
				const code = ['ABCDEF', 'GHJKMN', 'PQRSTU'][made++];
				codes.set(code, `secret-${code}`);
				return Response.json({ code, secret: `secret-${code}` });
			}
			if (url.pathname === '/_relay/host') {
				const code = url.searchParams.get('code') ?? '';
				if (!codes.has(code)) return new Response('gone', { status: 404, headers: { 'x-relay': 'gone' } });
				if (request.headers.get('upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
				if (request.headers.get('authorization') !== `Bearer ${codes.get(code)}`) return new Response('no', { status: 403 });
				if (srv.upgrade(request)) return undefined;
			}
			return new Response('Not found', { status: 404 });
		},
		websocket: {
			open(ws) {
				laptop = ws;
			},
			message(_ws, message) {
				if (typeof message === 'string') return;
				const frame = decodeFrame(message as Uint8Array)!;
				const at = waiting.findIndex((entry) => entry.t === frame.header.t);
				if (at >= 0) waiting.splice(at, 1)[0].resolve(frame);
				else frames.push(frame);
			}
		}
	});
	return {
		url: `http://localhost:${server.port}`,
		codes,
		send: (header: ToLaptop, payload?: string) => laptop!.send(encodeFrame(header, payload)),
		next: (t: string) => {
			const at = frames.findIndex((frame) => frame.header.t === t);
			if (at >= 0) return Promise.resolve(frames.splice(at, 1)[0]);
			return new Promise<Frame>((resolve) => waiting.push({ t, resolve }));
		},
		frames,
		dropLaptop: () => laptop?.close(),
		stop: () => server.stop(true)
	};
}

/** A stand-in room server: search, a stem file, and room sockets that all hear one broadcast. */
function fakeRoom() {
	const reached: string[] = [];
	const heard: string[] = [];
	const server = Bun.serve({
		port: 0,
		fetch(request, srv) {
			const url = new URL(request.url);
			reached.push(url.pathname);
			if (url.pathname === '/api/socket' && srv.upgrade(request)) return undefined;
			if (url.pathname === '/api/search') return Response.json({ q: url.searchParams.get('q'), host: request.headers.get('x-forwarded-host') });
			return new Response('stem bytes');
		},
		websocket: {
			open(ws) {
				ws.subscribe('room');
			},
			message(_ws, message) {
				heard.push(String(message));
			}
		}
	});
	return {
		url: `http://localhost:${server.port}`,
		reached,
		heard,
		broadcast: (text: string) => server.publish('room', text),
		stop: () => server.stop(true)
	};
}

let dir: string;
let relay: ReturnType<typeof fakeRelay>;
let room: ReturnType<typeof fakeRoom>;
let access: RelayAccess;

beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), 'songbird-relay-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(async () => {
	await access?.close();
	relay?.stop();
	room?.stop();
});

async function start(file = join(dir, `night-${Math.random()}.json`)) {
	relay = fakeRelay();
	room = fakeRoom();
	access = new RelayAccess(relay.url, file);
	return { file, opened: await access.open(room.url) };
}

describe('joining through the relay', () => {
	test("gets a code for the night and keeps it only in this room's data", async () => {
		const { file, opened } = await start();
		expect(opened.publicUrl).toBe(`${relay.url}/join/ABCDEF`);
		expect(access.current()).toBe(opened.publicUrl);
		expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ code: 'ABCDEF', secret: 'secret-ABCDEF' });
	});

	test("answers a phone's request from the room server", async () => {
		await start();
		relay.send({ t: 'req', id: 'r1', method: 'GET', path: '/api/search?q=abba', headers: [['x-forwarded-host', 'songbird.example']] });
		relay.send({ t: 'end', id: 'r1' });
		const head = await relay.next('res');
		expect(head.header).toMatchObject({ id: 'r1', status: 200 });
		const body = await relay.next('body');
		await relay.next('end');
		expect(JSON.parse(new TextDecoder().decode(body.payload))).toEqual({ q: 'abba', host: 'songbird.example' });
	});

	test('never asks the room for audio or host controls, even if the relay passed them on', async () => {
		await start();
		relay.send({ t: 'req', id: 'r2', method: 'GET', path: `/api/stems/${'a'.repeat(64)}/htdemucs/vocals.wav`, headers: [] });
		relay.send({ t: 'end', id: 'r2' });
		expect((await relay.next('err')).header).toMatchObject({ id: 'r2', status: 404 });
		relay.send({ t: 'open', ch: 'admin', path: '/api/socket?role=admin', headers: [] });
		expect((await relay.next('close')).header).toMatchObject({ ch: 'admin' });
		expect(room.reached).not.toContain('/api/stems/' + 'a'.repeat(64) + '/htdemucs/vocals.wav');
		expect(room.reached).not.toContain('/api/socket');
	});

	test('carries room sockets both ways, sending one frame for a message every phone gets', async () => {
		await start();
		relay.send({ t: 'open', ch: 'one', path: '/api/socket?v=1&role=guest&name=Maya', headers: [] });
		relay.send({ t: 'open', ch: 'two', path: '/api/socket?v=1&role=guest&name=Sam', headers: [] });
		relay.send({ t: 'msg', ch: 'one' }, '{"type":"react"}');
		while (room.heard.length === 0) await Bun.sleep(5);
		expect(room.heard).toEqual(['{"type":"react"}']);
		while (room.reached.filter((path) => path === '/api/socket').length < 2) await Bun.sleep(5);
		await Bun.sleep(20);
		room.broadcast('{"type":"state"}');
		const send = await relay.next('send');
		expect((send.header.chs as string[]).toSorted()).toEqual(['one', 'two']);
		expect(new TextDecoder().decode(send.payload)).toBe('{"type":"state"}');
	});

	test('keeps the code after a restart, and makes a new one once the relay has freed it', async () => {
		const { file } = await start();
		await access.close();
		const again = new RelayAccess(relay.url, file);
		expect((await again.open(room.url)).publicUrl).toBe(`${relay.url}/join/ABCDEF`);
		await again.close();
		relay.codes.delete('ABCDEF');
		const later = new RelayAccess(relay.url, file);
		expect((await later.open(room.url)).publicUrl).toBe(`${relay.url}/join/GHJKMN`);
		await later.close();
	});

	test('reports the relay going away, so the room opens it again', async () => {
		await start();
		relay.dropLaptop();
		while (access.current() !== null) await Bun.sleep(5);
		expect((await access.open(room.url)).publicUrl).toBe(`${relay.url}/join/ABCDEF`);
	});
});
