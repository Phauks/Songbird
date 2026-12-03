import { describe, expect, it } from 'vitest';
import { demoEnvelopes, demoLyrics, isDemoSong } from './demo-stage.ts';
import { parseEnvelopes } from './look.ts';

describe('demo stage data', () => {
	it('makes timed lines that follow the demo melody', () => {
		const lyrics = demoLyrics('demo-01', 214);
		expect(lyrics.lines.length).toBeGreaterThan(5);
		for (const line of lyrics.lines) for (const word of line.words) expect(word.end).toBeGreaterThan(word.start);
		expect(demoLyrics('demo-01', 214)).toEqual(lyrics);
	});

	it('makes envelopes the stage can read', () => {
		const env = demoEnvelopes('demo-02', 198);
		expect(parseEnvelopes(JSON.parse(JSON.stringify(env)))).not.toBeNull();
		expect(env.stems.drums!.length).toBe(198 * 30);
	});

	it('knows the demo songs', () => {
		expect(isDemoSong('demo-07')).toBe(true);
		expect(isDemoSong('deezer:123')).toBe(false);
	});
});
