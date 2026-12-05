import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { Problem } from '../../src/lib/core/errors/problems.ts';
import type { DiagnosticsBundle } from '../../src/lib/core/errors/diagnostics.ts';
import type { ReportContext } from '../../src/lib/core/errors/report.ts';
import { DEMO_SONGS } from '../../src/lib/core/songs/songs.ts';
import { PROTOCOL_VERSION } from '../../src/lib/core/updates/version.ts';
import type { ReportAnswer } from '../src/help.ts';

const ORIGIN = 'https://songbird.trevorgoldsmith.dev';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let hosts = 100;

async function startRoom(): Promise<{ code: string; key: string; cookie: string }> {
	const response = await SELF.fetch(`${ORIGIN}/host`, { method: 'POST', redirect: 'manual', headers: { 'cf-connecting-ip': `10.0.1.${++hosts}` } });
	const key = /key=([A-Za-z0-9_-]+)$/.exec(response.headers.get('location') ?? '')![1];
	const cookie = response.headers.getSetCookie().map((line) => line.split(';')[0]).find((line) => line.startsWith('songbird_room='))!;
	return { code: cookie.split('=')[1], key, cookie };
}

/** Puts problems in the room as if the room had reported them. */
async function withProblems(code: string, problems: Problem[]): Promise<void> {
	await runInDurableObject(env.ROOMS.get(env.ROOMS.idFromName(code)), async (room, state) => {
		await state.storage.put('problems', problems);
		(room as unknown as { problems: { forget(): void } }).problems.forget();
	});
}

/** Queues a sample song for a singer from the host screen, and waits for the room to take it. */
async function queueFor(cookie: string, key: string, singer: string): Promise<void> {
	const query = new URLSearchParams({ v: String(PROTOCOL_VERSION), role: 'admin', key });
	const socket = (await SELF.fetch(`${ORIGIN}/api/socket?${query}`, { headers: { upgrade: 'websocket', cookie } })).webSocket!;
	socket.accept();
	const queued = new Promise<void>((resolve) =>
		socket.addEventListener('message', (event) => {
			const message = JSON.parse(event.data as string) as { type: string; state?: { queue: unknown[] } };
			if (message.type === 'state' && message.state?.queue.length) resolve();
		})
	);
	socket.send(JSON.stringify({ type: 'enqueue', song: DEMO_SONGS[0], singer }));
	await queued;
	socket.close();
}

const failed: Problem = { id: 'p1', code: 'download-failed', at: Date.UTC(2026, 11, 4, 20), songId: 'deezer:1', subject: 'Song One', detail: 'yt-dlp said no' };

describe('diagnostics and reports in the room', () => {
	it('answers the host only', async () => {
		const { cookie } = await startRoom();
		for (const [method, path] of [
			['GET', '/api/diagnostics'],
			['GET', '/api/report'],
			['POST', '/api/report']
		]) {
			const asPhone = await SELF.fetch(`${ORIGIN}${path}`, { method, headers: { cookie, 'x-songbird-key': 'not-the-key' }, body: method === 'POST' ? '{}' : undefined });
			expect(asPhone.status, path).toBe(403);
		}
	});

	it('exports diagnostics with the browser, the problems and the log, and nothing secret', async () => {
		const { code, key, cookie } = await startRoom();
		await queueFor(cookie, key, 'Ana');
		await withProblems(code, [{ ...failed, detail: `failed for Ana with key=${key}` }]);
		await runInDurableObject(env.ROOMS.get(env.ROOMS.idFromName(code)), async (room) => {
			(room as unknown as { note: (area: string, message: string, detail?: unknown) => void }).note('prep', `asked machine for room ${code}`, { singer: 'Ana' });
		});
		const response = await SELF.fetch(`${ORIGIN}/api/diagnostics`, { headers: { cookie, 'x-songbird-key': key, 'user-agent': CHROME } });
		expect(response.status).toBe(200);
		expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename="songbird-diagnostics-.+\.json"$/);
		const text = await response.text();
		const bundle = JSON.parse(text) as DiagnosticsBundle;
		expect(bundle.app.mode).toBe('web');
		expect(bundle.system).toEqual({ browser: 'Chrome 131', os: 'Windows' });
		expect(bundle.room.queueLength).toBe(1);
		expect(bundle.room.singers).toBeUndefined();
		expect(bundle.problems.map((problem) => problem.code)).toEqual(['download-failed']);
		expect(bundle.log.some((line) => line.includes('asked machine for room'))).toBe(true);
		expect(text).not.toContain(key);
		expect(text).not.toContain(code);
		expect(text).not.toContain('Ana');

		const named = (await (await SELF.fetch(`${ORIGIN}/api/diagnostics?names=1`, { headers: { cookie, 'x-songbird-key': key } })).json()) as DiagnosticsBundle;
		expect(named.room.singers).toEqual(['Ana']);
	});

	it('makes a GitHub issue link from the report, scrubbed of the key and the room code', async () => {
		const { code, key, cookie } = await startRoom();
		await withProblems(code, [failed]);
		const headers = { cookie, 'x-songbird-key': key, 'user-agent': CHROME };
		const context = (await (await SELF.fetch(`${ORIGIN}/api/report`, { headers })).json()) as ReportContext;
		expect(context.system).toEqual({ browser: 'Chrome 131', os: 'Windows' });
		expect(context.problems).toEqual([{ code: 'download-failed', at: failed.at }]);

		const input = { kind: 'problem', title: `Room ${code} stopped`, details: `My key is ${key}`, include: { system: true, problems: true, log: true } };
		const response = await SELF.fetch(`${ORIGIN}/api/report`, { method: 'POST', headers, body: JSON.stringify(input) });
		const answer = (await response.json()) as ReportAnswer;
		expect(answer.url).toMatch(/^https:\/\/github\.com\/Phauks\/Songbird\/issues\/new\?template=bug_report\.yml/);
		expect(answer.text).toContain('web · Chrome 131 · Windows');
		expect(answer.text).toContain('download-failed');
		expect(answer.text).not.toContain(key);
		expect(answer.text).not.toContain(code);
	});
});
