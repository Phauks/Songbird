import { describe, expect, it } from 'vitest';
import { demoEnvelopes, demoLyrics, demoRoman, isDemoSong } from './demo-stage.ts';
import { lyricWindow, parseEnvelopes } from './look.ts';

describe('demo stage data', () => {
	it('makes timed lines that follow the demo melody', () => {
		const lyrics = demoLyrics('demo-01', 214);
		expect(lyrics.lines.length).toBeGreaterThan(5);
		for (const line of lyrics.lines) for (const word of line.words) expect(word.end).toBeGreaterThan(word.start);
		expect(demoLyrics('demo-01', 214)).toEqual(lyrics);
	});

	it('marks who sings each line of the duet demo only', () => {
		const duet = demoLyrics('demo-11', 247).lines.map((line) => line.singers);
		expect(duet.slice(0, 6)).toEqual([['Ivy'], ['Ivy'], ['Theo'], ['Theo'], ['Ivy', 'Theo'], ['Ivy', 'Theo']]);
		expect(demoLyrics('demo-01', 214).lines.some((line) => line.singers)).toBe(false);
	});

	it('makes envelopes the stage can read', () => {
		const env = demoEnvelopes('demo-02', 198);
		expect(parseEnvelopes(JSON.parse(JSON.stringify(env)))).not.toBeNull();
		expect(env.stems.drums!.length).toBe(198 * 30);
	});

	it('romanizes the Japanese demo song only', () => {
		const roman = demoRoman('demo-05', 256);
		expect(roman.length).toBe(demoLyrics('demo-05', 256).lines.length);
		expect(roman.every((line) => line !== null)).toBe(true);
		const shown = lyricWindow(demoLyrics('demo-05', 256), 0, 1, false, roman);
		expect(shown[0].words.every((word) => word.roman && /^[a-z ]+$/.test(word.roman))).toBe(true);
		expect(demoRoman('demo-01', 214).every((line) => line === null)).toBe(true);
	});

	it('knows the demo songs', () => {
		expect(isDemoSong('demo-07')).toBe(true);
		expect(isDemoSong('deezer:123')).toBe(false);
	});
});
