import { afterEach, describe, expect, it, vi } from 'vitest';
import { PoliteFetch } from '../src/suggest-sources.ts';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('the relay\'s polite client', () => {
	it('asks a busy service once more, a turn later', async () => {
		vi.useFakeTimers();
		const answers = [new Response('busy', { status: 503 }), Response.json({ ok: true })];
		const times: number[] = [];
		vi.stubGlobal('fetch', async () => (times.push(Date.now()), answers.shift()!));
		const found = new PoliteFetch().json('https://musicbrainz.org/ws/2/isrc/SEAYD7601020?fmt=json');
		await vi.advanceTimersByTimeAsync(2000);
		expect(await found).toEqual({ ok: true });
		expect(times).toHaveLength(2);
		expect(times[1] - times[0]).toBeGreaterThanOrEqual(1000);
	});

	it('gives up after the second busy answer', async () => {
		vi.useFakeTimers();
		let asked = 0;
		vi.stubGlobal('fetch', async () => (asked++, new Response('busy', { status: 503 })));
		const found = new PoliteFetch().json('https://musicbrainz.org/ws/2/isrc/SEAYD7601020?fmt=json');
		await vi.advanceTimersByTimeAsync(5000);
		expect(await found).toBeNull();
		expect(asked).toBe(2);
	});

	it('does not ask again for an answer that is not there', async () => {
		let asked = 0;
		vi.stubGlobal('fetch', async () => (asked++, new Response('none', { status: 404 })));
		expect(await new PoliteFetch().json('https://musicbrainz.org/ws/2/isrc/XXXXXXXXXXXX?fmt=json')).toBeNull();
		expect(asked).toBe(1);
	});
});
