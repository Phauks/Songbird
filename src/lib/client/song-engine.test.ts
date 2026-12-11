import { describe, expect, it } from 'vitest';
import { OPUS_RATE } from '#lib/core/playback/ogg-opus.ts';
import { SEEK_STEP_SECONDS } from '#lib/core/playback/timeline.ts';
import { RESTART_FADE, type Voice } from '#lib/core/playback/voices.ts';
import { CHUNK_SAMPLES } from './stem-decoder.ts';
import { AHEAD_SECONDS, BEHIND_SECONDS, chunksFor, nearestFirst, PlainVoices, wantedRanges } from './song-engine.ts';

const S = OPUS_RATE;
const LONG = 300 * S;
const voice = (at: number, offset: number, stop: number | null = null): Voice => ({ at, offset, stop, fadeIn: 0, fadeOut: 0 });

describe('wantedRanges', () => {
	it('keeps at least one Back step, and never less than 5 s, behind what plays', () => {
		expect(BEHIND_SECONDS).toBeGreaterThanOrEqual(SEEK_STEP_SECONDS);
		expect(BEHIND_SECONDS).toBeGreaterThanOrEqual(5);
	});
	it('wants what plays next and a little behind it', () => {
		expect(wantedRanges([voice(10, 30)], 15, null, LONG)).toEqual([[(35 - BEHIND_SECONDS) * S, (35 + AHEAD_SECONDS) * S]]);
	});

	it('wants the next piece of a song with a skipped break', () => {
		// 30 s to 40 s, then from 60 s on.
		const ranges = wantedRanges([voice(10, 30, 20), voice(20, 60)], 15, null, LONG);
		expect(ranges).toEqual([
			[(35 - BEHIND_SECONDS) * S, 40 * S],
			[60 * S, (60 + AHEAD_SECONDS - 5) * S]
		]);
	});

	it('wants the place the song stopped while paused', () => {
		expect(wantedRanges([voice(10, 30, 12)], 15, 32, LONG)).toEqual([[(32 - BEHIND_SECONDS) * S, (32 + AHEAD_SECONDS / 2) * S]]);
		expect(wantedRanges([], 15, null, LONG)).toEqual([]);
	});

	it('moves through the song faster at a faster tempo', () => {
		// Two seconds in at 1.5x is 33 s into the song.
		expect(wantedRanges([voice(10, 30)], 12, null, LONG, S, 1.5)).toEqual([[(33 - BEHIND_SECONDS) * S, (33 + AHEAD_SECONDS) * S]]);
	});

	it('stays inside the song', () => {
		expect(wantedRanges([voice(0, 0)], 0, null, 10 * S)).toEqual([[0, 10 * S]]);
	});
});

describe('chunksFor and nearestFirst', () => {
	it('lists each chunk once, in song order', () => {
		expect(chunksFor([[CHUNK_SAMPLES * 3 + 5, CHUNK_SAMPLES * 5], [0, 10], [CHUNK_SAMPLES * 4, CHUNK_SAMPLES * 4 + 1]])).toEqual([0, 3, 4]);
	});

	it('decodes the chunk playing now first', () => {
		expect(nearestFirst([2, 3, 4, 5, 6], 4 * CHUNK_SAMPLES + 7)).toEqual([4, 5, 6, 2, 3]);
		expect(nearestFirst([2, 3], null)).toEqual([2, 3]);
	});
});

describe('PlainVoices', () => {
	function rig() {
		const posted: Record<string, unknown>[] = [];
		const engine = { context: { currentTime: 10, sampleRate: S }, post: (m: Record<string, unknown>) => posted.push(m), feed: async () => {}, dispose() {} };
		return { posted, engine, voices: new PlainVoices(engine as never, 'whole', null) };
	}

	it('lays its voices on the engine in frames, from where the song should be now', () => {
		const { posted, voices } = rig();
		voices.start(9.5, 30);
		expect(posted[0]).toMatchObject({ type: 'voices', group: 'whole', release: 10 * S, voices: [{ at: 10 * S, offset: 30.5 * S, stop: null }] });
		expect(voices.songTime()).toBeCloseTo(30.5);
		expect(voices.stoppedAt).toBeNull();
	});

	it('fades into a restart and out of a pause, and remembers where it stopped', () => {
		const { posted, voices, engine } = rig();
		voices.start(10, 30);
		voices.start(10, 30.01);
		expect(posted[1]).toMatchObject({ voices: [{ smooth: true, fadeIn: Math.round(RESTART_FADE * S) }] });
		engine.context.currentTime = 12;
		voices.stop(12);
		expect(posted[2]).toEqual({ type: 'stop', group: 'whole', release: 12 * S, releaseFrames: Math.round(RESTART_FADE * S) });
		expect(voices.stoppedAt).toBeCloseTo(32.01);
		expect(voices.songTime()).toBeNull();
	});

	it('plays only at the song speed', () => {
		const { voices } = rig();
		expect(voices.setRate(1)).toBe(true);
		expect(voices.setRate(1.2)).toBe(false);
		expect(voices.setKey()).toBe(false);
	});
});
