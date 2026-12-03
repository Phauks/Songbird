import { describe, expect, it } from 'vitest';
import { logLine, MAX_DETAIL, problemEntry, redact, summarizeRoom } from './diagnostics.ts';
import { emptyRoom, type RoomState } from './queue.ts';
import { HELP } from './help.ts';

describe('redacting', () => {
	it('removes the host key wherever it appears', () => {
		const key = 'abcdef0123456789abcdef';
		expect(redact(`opened /admin#key=${key} with ${key}`, [key])).toBe('opened /admin#key=[hidden] with [host key]');
	});

	it('removes key parameters, the host header and cookies even without knowing the key', () => {
		expect(redact('GET /api/socket?v=3&key=zzz&role=admin')).toBe('GET /api/socket?v=3&key=[hidden]&role=admin');
		expect(redact('{"x-songbird-key":"secret1"}')).toBe('{"x-songbird-key":"[hidden]"}');
		expect(redact('Cookie: VISITOR_INFO=abc')).toBe('Cookie: [hidden]');
	});

	it('ignores very short secrets so it does not mangle ordinary words', () => {
		expect(redact('the room', ['the'])).toBe('the room');
	});
});

describe('log lines', () => {
	it('are one JSON object each, redacted and with long tool output cut from the front', () => {
		const line = logLine({ t: 'T', level: 'error', area: 'yt-dlp', msg: 'key=abc', detail: 'x'.repeat(MAX_DETAIL + 10) + 'END' });
		expect(line).not.toContain('\n');
		const parsed = JSON.parse(line);
		expect(parsed.msg).toBe('key=abc');
		expect(parsed.detail.length).toBe(MAX_DETAIL);
		expect(parsed.detail.endsWith('END')).toBe(true);
	});

	it('record problems in the same words the screens use', () => {
		const entry = problemEntry({ id: 'p', code: 'lyrics-missing', at: 0, subject: 'Valerie', songId: 's1' }, 'prep');
		expect(entry).toMatchObject({ level: 'warn', area: 'prep', msg: 'Valerie will play without lyrics', code: 'lyrics-missing', songId: 's1' });
		expect(entry.t).toBe('1970-01-01T00:00:00.000Z');
	});
});

describe('the room in a diagnostics bundle', () => {
	const room: RoomState = {
		...emptyRoom('KMBT'),
		queue: [
			{
				id: 'e1',
				song: { id: 's1', title: 'Valerie', artist: 'Amy Winehouse', duration: 233, colors: ['#000000', '#ffffff'] },
				singer: 'Sam',
				partners: ['Alex'],
				round: 0,
				addedAt: 0
			}
		]
	};

	it('leaves out names unless the host asks for them', () => {
		const summary = summarizeRoom(room);
		expect(JSON.stringify(summary)).not.toContain('Sam');
		expect(summary.queueLength).toBe(1);
		expect(summarizeRoom(room, true).singers).toEqual(['Sam', 'Alex']);
	});
});

describe('help pages', () => {
	it('are short and use no em dash or pipe', () => {
		for (const topic of Object.values(HELP)) {
			for (const text of [topic.title, topic.summary, ...topic.steps.map((step) => step.text)]) expect(text, topic.id).not.toMatch(/[—|]/);
			expect(topic.steps.length, topic.id).toBeLessThanOrEqual(5);
		}
	});
});
