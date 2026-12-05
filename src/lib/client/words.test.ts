import { describe, expect, it } from 'vitest';
import { waiting, type SongPrep } from '#lib/core/prep/prep.ts';
import { DEFAULT_SOUND, LOUDNESS_TAG, songLevel, type Loudness, type SoundSettings } from '#lib/core/sound/sound.ts';
import type { Fact } from '#lib/core/ports.ts';
import { factText, meterWords, roomErrorWords, monitorDelayText, prepLine, prepWarnings, singerNames, slowText, songLevelText, stoppedWords, timingWords } from './words.ts';

const song = (integratedLufs: number | null, truePeakDbtp: number | null): Loudness => ({
	loudnessTag: LOUDNESS_TAG,
	integratedLufs,
	truePeakDbtp,
	loudnessRangeLu: 6,
	seconds: 200
});
const settings = (change: Partial<SoundSettings> = {}): SoundSettings => ({ ...DEFAULT_SOUND, ...change });
const prep = (step: SongPrep['step'], extra: Partial<SongPrep> = {}): SongPrep => ({ ...waiting('a', 0), step, ...extra });

describe('timing words', () => {
	it('says how the timing went', () => {
		expect(timingWords(null)).toBe('No notes caught yet');
		expect(timingWords(-0.1)).toBe('A little early');
		expect(timingWords(0.02)).toBe('On the beat');
		expect(timingWords(0.1)).toBe('A little late');
	});
});

describe('prep line', () => {
	it('writes one line from what the GPU reports, never a time left', () => {
		expect(prepLine(prep('separating', { progress: 0.634, secondsLeft: 170 }))).toBe('Removing the vocals');
		expect(prepLine(prep('downloading', { progress: 0.5 }))).toBe('Downloading · 50%');
		expect(prepLine(prep('separating', { detail: { part: { at: 2, of: 2 } }, stepSince: 1000 }), 7_500)).toBe('Removing the vocals · part 2 of 2 · 6 s');
		expect(prepLine(prep('separating', { detail: { part: { at: 1, of: 1 } }, stepSince: 0 }), 72_000)).toBe('Removing the vocals · 1:12');
		expect(prepLine(prep('files', { detail: { files: { done: 4, of: 7 } }, stepSince: 0 }), 9000)).toBe('Making the song files · 4 of 7');
		expect(prepLine(prep('downloading', { detail: { inLine: 2 } }))).toBe('In line · 2nd');
		expect(prepLine(prep('downloading', { detail: { inLine: 3 } }))).toBe('In line · 3rd');
		expect(prepLine(prep('waiting', { detail: { gpuStarting: true } }))).toBe('Waiting for the GPU to start');
		expect(stoppedWords('download')).toBe('Stopped at Download');
		expect(prepLine(prep('ready', { progress: 1 }))).toBe('Ready');
		expect(prepLine(prep('failed', { problem: 'no-recording' }))).toBe('No original recording found for this song');
		expect(prepLine(prep('failed'))).toBe('Not ready');
		expect(prepLine(undefined)).toBe('Waiting');
	});
	it('words what a ready song is missing', () => {
		expect(prepWarnings(['no-melody', 'no-timed-lyrics'])).toBe("No notes lane for this song · The lyrics couldn't be timed");
		expect(prepWarnings([])).toBe('');
	});
});

describe('song level', () => {
	it('says what happened to the song', () => {
		const loud = song(-10.4, 0);
		expect(songLevelText(loud, songLevel(loud, settings()))).toBe('Measured -10.4 LUFS · turned down 7.6 dB');
		const quiet = song(-24, -4);
		expect(songLevelText(quiet, songLevel(quiet, settings()))).toBe('Measured -24.0 LUFS · turned up 3.0 dB, as far as its peaks allow');
		expect(songLevelText(quiet, songLevel(quiet, settings({ quietSongs: 'limiter' })))).toBe('Measured -24.0 LUFS · turned up 6.0 dB, limiter on');
		expect(songLevelText(null, songLevel(null, settings()))).toBe('Not measured yet: playing at its own level.');
		expect(songLevelText(loud, songLevel(loud, settings({ evenVolume: false })))).toMatch(/off/);
	});

	it('uses no em dash or pipe', () => {
		const text = songLevelText(song(-30, -20), songLevel(song(-30, -20), settings()));
		expect(text).not.toMatch(/[—|]/);
	});
});

describe('mic monitor delay', () => {
	it('warns only when the delay is past the line', () => {
		expect(slowText(null)).toBeNull();
		expect(slowText(20)).toBeNull();
		expect(slowText(48)).toMatch(/48 ms/);
	});

	it('says the delay', () => {
		expect(monitorDelayText(14.2)).toBe('Mic to speaker delay 14 ms');
		expect(monitorDelayText(null)).toMatch(/not known/);
	});
});

describe('singer names', () => {
	it('joins names the way the language does', () => {
		const entry = { singer: 'Ana', partners: ['Bo', 'Cy'] } as unknown as Parameters<typeof singerNames>[0];
		expect(singerNames(entry)).toBe('Ana, Bo, and Cy');
		expect(singerNames({ ...entry, partners: [] })).toBe('Ana');
	});
});

describe('meter words', () => {
	it('words every reading', () => {
		expect(meterWords('touch-high')).toBe('A touch high');
		expect(meterWords('in-tune')).toBe('In tune');
	});
});

describe('fact text', () => {
	const fact = (words: Fact['words']): Fact => ({ id: 'f', kind: 'chart', about: 'song', text: 'English fallback.', sourceName: 'Wikidata', sourceUrl: 'https://www.wikidata.org/', words });
	it('words a fact from its structured words, or keeps its text', () => {
		expect(factText(fact({ id: 'chart-peak', rank: 3, chart: 'Indie Chart', year: null }))).toBe('Reached number 3 on the Indie Chart.');
		expect(factText(fact({ id: 'written-by', names: ['Ana', 'Ben', 'Cy'] }))).toBe('Written by Ana, Ben, and Cy.');
		expect(factText(fact(undefined))).toBe('English fallback.');
	});
});

describe('room errors', () => {
	it('words every refusal, with the beep count for the delay check', () => {
		expect(roomErrorWords({ reason: 'queue-full' })).not.toBe('');
		expect(roomErrorWords({ reason: 'delay-heard', heard: 2 })).toContain('2');
	});
});
