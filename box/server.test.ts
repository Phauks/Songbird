/**
 * Tests for the room server as a whole: it is started as its own program (`bun box/server.ts`) on
 * a free port, with a fresh data folder and the sample catalogue, and spoken to over HTTP and its
 * socket, the way the screens do. Run with `bun test box` (part of `bun run test`).
 *
 * They pin what the server promises today (host-only endpoints, settings that survive a restart,
 * the room surviving a restart, safe file serving), so the server can be split into smaller files
 * without changing what it does.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ServerMessage } from '../src/lib/core/room/protocol.ts';
import { PROTOCOL_VERSION } from '../src/lib/core/updates/version.ts';

const KEY = 'test-host-key';
const GPU_KEY_ENV = 'SONGBIRD_SECRET_TEST_API_KEY';
const GPU_KEY = 'gpu-key-Zx81kQ';
const SERVER = join(import.meta.dir, 'server.ts');

type Running = { url: string; port: number; stop: () => Promise<void> };

/** Starts the room server and waits for its SONGBIRD_READY line. */
async function start(dir: string): Promise<Running> {
	const child = Bun.spawn(['bun', SERVER], {
		env: {
			...process.env,
			PORT: '0',
			SONGBIRD_DATA: join(dir, 'data'),
			SONGBIRD_BUILD: join(dir, 'build'),
			SONGBIRD_CATALOG: 'demo',
			SONGBIRD_HOST_KEY: KEY,
			SONGBIRD_MODE: 'box',
			// Keep the test away from any real helper programs on this computer.
			SONGBIRD_PROCESSOR: join(dir, 'no-processor'),
			SONGBIRD_YTDLP: join(dir, 'no-ytdlp'),
			// Nothing listens there, so the room never opens on a relay in these tests.
			SONGBIRD_RELAY: 'http://127.0.0.1:9',
			// A provider key held only in the environment, which reports must never show.
			[GPU_KEY_ENV]: GPU_KEY
		},
		stdout: 'pipe',
		stderr: 'pipe'
	});
	const reader = child.stdout.getReader();
	let text = '';
	const deadline = Date.now() + 15_000;
	while (Date.now() < deadline) {
		const { value, done } = await reader.read();
		if (done) break;
		text += new TextDecoder().decode(value);
		const ready = /SONGBIRD_READY (\{.*\})/.exec(text);
		if (ready) {
			reader.releaseLock();
			const { port } = JSON.parse(ready[1]) as { port: number };
			return {
				port,
				url: `http://localhost:${port}`,
				stop: async () => {
					child.kill('SIGTERM');
					await child.exited;
				}
			};
		}
	}
	child.kill();
	throw new Error(`The room server did not start:\n${text}\n${await new Response(child.stderr).text()}`);
}

const host = { 'x-songbird-key': KEY };

/** Opens a room socket and collects what the server sends. */
function socket(server: Running, query: Record<string, string>) {
	const params = new URLSearchParams({ v: String(PROTOCOL_VERSION), ...query });
	const ws = new WebSocket(`ws://localhost:${server.port}/api/socket?${params}`);
	const messages: ServerMessage[] = [];
	let closeCode: number | null = null;
	const waiters: (() => void)[] = [];
	const wake = () => waiters.splice(0).forEach((fn) => fn());
	ws.onmessage = (event) => {
		messages.push(JSON.parse(String(event.data)));
		wake();
	};
	ws.onclose = (event) => {
		closeCode = event.code;
		wake();
	};
	const opened = new Promise<void>((resolve, reject) => {
		ws.onopen = () => resolve();
		ws.onerror = () => reject(new Error('socket error'));
	});
	return {
		ws,
		opened,
		messages,
		closeCode: () => closeCode,
		send: (message: unknown) => ws.send(JSON.stringify(message)),
		/** Waits until a message matches, or the socket closes. */
		async until<T extends ServerMessage>(match: (m: ServerMessage) => m is T, ms = 5000): Promise<T> {
			const deadline = Date.now() + ms;
			for (;;) {
				const found = messages.find(match);
				if (found) return found;
				if (closeCode !== null || Date.now() > deadline) throw new Error(`No matching message; got ${messages.map((m) => m.type).join(', ')}`);
				await new Promise<void>((resolve) => {
					waiters.push(resolve);
					setTimeout(resolve, 100);
				});
			}
		}
	};
}

const isState = (m: ServerMessage): m is Extract<ServerMessage, { type: 'state' }> => m.type === 'state';
const isError = (m: ServerMessage): m is Extract<ServerMessage, { type: 'error' }> => m.type === 'error';

let dir: string;
let server: Running;

beforeAll(async () => {
	dir = mkdtempSync(join(tmpdir(), 'songbird-server-'));
	mkdirSync(join(dir, 'build'), { recursive: true });
	writeFileSync(join(dir, 'build', 'index.html'), '<html>app shell</html>');
	writeFileSync(join(dir, 'build', 'app.js'), 'console.log("app")');
	writeFileSync(join(dir, 'build', 'service-worker.js'), 'self.addEventListener("fetch", () => {});');
	writeFileSync(join(dir, 'secret.txt'), 'outside the build folder');
	server = await start(dir);
});

afterAll(async () => {
	await server?.stop();
	rmSync(dir, { recursive: true, force: true });
});

describe('basic endpoints', () => {
	test('version says the mode and protocol', async () => {
		const response = await fetch(`${server.url}/api/version`);
		expect(await response.json()).toMatchObject({ mode: 'box', protocol: PROTOCOL_VERSION, install: false });
	});

	test('search answers from the sample catalogue', async () => {
		const body = (await (await fetch(`${server.url}/api/search?q=`)).json()) as { songs: { id: string }[] };
		expect(body.songs.length).toBeGreaterThan(0);
		expect(body.songs[0].id).toMatch(/^demo-/);
	});

	test('an unknown API path is 404, not the app shell', async () => {
		const response = await fetch(`${server.url}/api/no-such-thing`);
		expect(response.status).toBe(404);
	});
});

describe('serving the pages', () => {
	test('a built file is served as it is', async () => {
		expect(await (await fetch(`${server.url}/app.js`)).text()).toBe('console.log("app")');
	});

	test('any other path gets the app shell', async () => {
		expect(await (await fetch(`${server.url}/admin`)).text()).toBe('<html>app shell</html>');
	});

	test('paths cannot climb out of the build folder', async () => {
		for (const path of ['/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/secret.txt']) {
			const text = await (await fetch(`${server.url}${path}`)).text();
			expect(text).not.toContain('outside the build folder');
		}
	});
});

describe('host-only endpoints', () => {
	const hostOnly: [string, string][] = [
		['POST', '/api/remote'],
		['POST', '/api/prep/retry'],
		['POST', '/api/prep/settings'],
		['POST', '/api/problems'],
		['GET', '/api/help'],
		['POST', '/api/help/update-downloader'],
		['GET', '/api/diagnostics'],
		['GET', '/api/report'],
		['POST', '/api/report'],
		['GET', '/api/storage'],
		['POST', '/api/storage'],
		['POST', '/api/storage/clear'],
		['GET', '/api/tools'],
		['POST', '/api/tools']
	];

	for (const [method, path] of hostOnly) {
		test(`${method} ${path} refuses a request without the host key`, async () => {
			const response = await fetch(`${server.url}${path}`, { method, body: method === 'POST' ? '{}' : undefined });
			expect(response.status).toBe(403);
		});

		test(`${method} ${path} refuses a wrong host key`, async () => {
			const response = await fetch(`${server.url}${path}`, {
				method,
				headers: { 'x-songbird-key': 'not-the-key' },
				body: method === 'POST' ? '{}' : undefined
			});
			expect(response.status).toBe(403);
		});
	}

	test('help lists the helper programs for the host', async () => {
		const body = (await (await fetch(`${server.url}/api/help`, { headers: host })).json()) as { helpers: { id: string }[] };
		expect(body.helpers.map((helper) => helper.id)).toContain('room');
	});

	test('the downloader setting is saved, and a Box keeps its own programs', async () => {
		const response = await fetch(`${server.url}/api/tools`, {
			method: 'POST',
			headers: host,
			body: JSON.stringify({ autoUpdateDownloader: false })
		});
		const body = (await response.json()) as { managed: boolean; settings: { autoUpdateDownloader: boolean } };
		expect(body.managed).toBe(false);
		expect(body.settings.autoUpdateDownloader).toBe(false);
		const again = (await (await fetch(`${server.url}/api/tools`, { headers: host })).json()) as typeof body;
		expect(again.settings.autoUpdateDownloader).toBe(false);
	});

	test('diagnostics leave out names unless asked', async () => {
		const body = (await (await fetch(`${server.url}/api/diagnostics`, { headers: host })).json()) as Record<string, unknown>;
		expect(body).toHaveProperty('app');
		expect(body).toHaveProperty('room');
		expect(JSON.stringify(body)).not.toContain(KEY);
	});

	test('a report shows what it can include, and its link hides the secrets the server holds', async () => {
		const context = (await (await fetch(`${server.url}/api/report`, { headers: host })).json()) as { app: { version: string }; log: string[] };
		expect(context.app.version).toBeTruthy();
		expect(Array.isArray(context.log)).toBe(true);
		const response = await fetch(`${server.url}/api/report`, {
			method: 'POST',
			headers: host,
			body: JSON.stringify({ kind: 'crash', title: 'It stopped', details: `pasted ${KEY} and ${GPU_KEY}`, problemCode: 'server-restarted' })
		});
		const body = (await response.json()) as { url: string; text: string };
		const url = new URL(body.url);
		expect(url.origin + url.pathname).toBe('https://github.com/Phauks/Songbird/issues/new');
		expect(url.searchParams.get('template')).toBe('crash_report.yml');
		for (const secret of [KEY, GPU_KEY]) {
			expect(decodeURIComponent(body.url)).not.toContain(secret);
			expect(body.text).not.toContain(secret);
		}
	});

	test('a problem that is gone answers 404', async () => {
		const response = await fetch(`${server.url}/api/problems`, {
			method: 'POST',
			headers: host,
			body: JSON.stringify({ action: 'dismiss', id: 'no-such-problem' })
		});
		expect(response.status).toBe(404);
	});
});

describe('joining through the relay', () => {
	test('the room is not open to phones while the relay cannot be reached, and Try again says why', async () => {
		const room = (await (await fetch(`${server.url}/api/help`, { headers: host })).json()) as { helpers: { id: string; state: string }[] };
		expect(room.helpers.find((helper) => helper.id === 'relay')?.state).toBe('reconnecting');
		const again = await fetch(`${server.url}/api/remote`, { method: 'POST', headers: host, body: JSON.stringify({ again: true }) });
		expect(again.status).toBe(502);
		expect(((await again.json()) as { code: string }).code).toBe('relay-failed');
		expect((await fetch(`${server.url}/api/remote`, { method: 'POST', headers: host, body: JSON.stringify({ on: false }) })).status).toBe(400);
	});

	test('the home screen files: no manifest from the room server (the relay serves it), the service worker only through the relay', async () => {
		expect((await fetch(`${server.url}/manifest.webmanifest`)).status).toBe(404);
		expect((await fetch(`${server.url}/service-worker.js`)).status).toBe(404);
		expect((await fetch(`${server.url}/service-worker.js`, { headers: { 'x-forwarded-host': '127.0.0.1:9' } })).status).toBe(200);
	});
});

describe('prep settings', () => {
	test('anyone can read them, only the host can change them, and bad ones are refused', async () => {
		const read = await fetch(`${server.url}/api/prep/settings`);
		expect(read.status).toBe(200);
		const settings = (await read.json()) as Record<string, unknown>;
		expect(typeof settings.visuals).toBe('boolean');

		const bad = await fetch(`${server.url}/api/prep/settings`, { method: 'POST', headers: host, body: '"nonsense"' });
		expect(bad.status).toBe(400);

		const changed = await fetch(`${server.url}/api/prep/settings`, {
			method: 'POST',
			headers: host,
			body: JSON.stringify({ visuals: !settings.visuals })
		});
		expect(((await changed.json()) as Record<string, unknown>).visuals).toBe(!settings.visuals);
		const saved = JSON.parse(readFileSync(join(dir, 'data', 'prep-settings.json'), 'utf8'));
		expect(saved.visuals).toBe(!settings.visuals);
	});
});

describe('room socket', () => {
	test('a stage without the host key is turned away', async () => {
		const stage = socket(server, { role: 'stage', name: 'TV', device: 'tv-1' });
		const error = await stage.until(isError);
		expect(error.reason).toBe('host-key');
		await stage.until((_message): _message is never => false, 2000).catch(() => {});
		expect(stage.closeCode()).toBe(4001);
	});

	test('a screen built for another protocol is told to reload', async () => {
		const old = socket(server, { role: 'guest', name: 'Maya', device: 'phone-0', v: String(PROTOCOL_VERSION + 100) });
		await old.until((m): m is Extract<ServerMessage, { type: 'reload' }> => m.type === 'reload');
	});

	test('a guest joins, adds a song, and every screen sees the queue', async () => {
		const admin = socket(server, { role: 'admin', name: 'Host', device: 'laptop', key: KEY });
		await admin.opened;
		const guest = socket(server, { role: 'guest', name: 'Maya', device: 'phone-1' });
		await guest.opened;
		const first = await guest.until(isState);
		expect(first.state.code).toMatch(/^[A-Z]{4}$/);

		const song = ((await (await fetch(`${server.url}/api/search?q=`)).json()) as { songs: unknown[] }).songs[0];
		guest.send({ type: 'enqueue', song, singer: 'Maya' });
		const queued = (m: ServerMessage): m is Extract<ServerMessage, { type: 'state' }> =>
			isState(m) && [m.state.nowPlaying, ...m.state.queue].some((entry) => entry?.singer === 'Maya');
		await guest.until(queued);
		await admin.until(queued);
		guest.ws.close();
		admin.ws.close();
	});
});

describe('restarts', () => {
	test('the room and the prep settings survive a restart', async () => {
		const before = (await (await fetch(`${server.url}/api/prep/settings`)).json()) as Record<string, unknown>;
		const guest = socket(server, { role: 'guest', name: 'Sam', device: 'phone-2' });
		const state = await guest.until(isState);
		guest.ws.close();

		await server.stop();
		server = await start(dir);

		const after = (await (await fetch(`${server.url}/api/prep/settings`)).json()) as Record<string, unknown>;
		expect(after).toEqual(before);
		const again = socket(server, { role: 'guest', name: 'Sam', device: 'phone-2' });
		const restored = await again.until(isState);
		expect(restored.state.code).toBe(state.state.code);
		expect(restored.state.queue.length + (restored.state.nowPlaying ? 1 : 0)).toBeGreaterThan(0);
		again.ws.close();
	});
});
