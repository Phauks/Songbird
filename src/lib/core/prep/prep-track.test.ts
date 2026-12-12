import { describe, expect, it } from 'vitest';
import { waiting, type SongPrep } from './prep.ts';
import { measuredStep, preparing, prepTrack, stepSeconds, stepStarts, trackShare, upNextMark, type TrackStep } from './prep-track.ts';

const prep = (step: SongPrep['step'], extra: Partial<SongPrep> = {}): SongPrep => ({ ...waiting('a', 0), step, ...extra });
const states = (p: SongPrep | undefined) => prepTrack(p).segments.map((s) => s.state);
const fills = (p: SongPrep | undefined) => prepTrack(p).segments.map((s) => s.fill);

describe("a song's bar", () => {
	it('is empty while it waits, in line or for the GPU to start', () => {
		expect(states(undefined)).toEqual(['todo', 'todo', 'todo', 'todo', 'todo', 'todo']);
		expect(prepTrack(prep('waiting', { detail: { gpuStarting: true } })).current).toBeNull();
		// Found, then in the machine's line: the find part is done, the download not begun.
		expect(states(prep('downloading', { detail: { inLine: 2 } }))).toEqual(['done', 'todo', 'todo', 'todo', 'todo', 'todo']);
		expect(states(prep('separating', { detail: { inLine: 1 } }))).toEqual(['done', 'done', 'todo', 'todo', 'todo', 'todo']);
	});

	it('fills the running part by what the GPU measured', () => {
		expect(fills(prep('downloading', { progress: 0.64 }))).toEqual([1, 0.64, 0, 0, 0, 0]);
		const files = prep('files', { detail: { files: { done: 4, of: 8 }, lyrics: 'working' } });
		expect(states(files)).toEqual(['done', 'done', 'done', 'done', 'live', 'live']);
		expect(fills(files)).toEqual([1, 1, 1, 1, 0.5, 0]);
	});

	it('gives the two vocal steps a part each, which run without a measured share', () => {
		const lead = prep('separating');
		expect(states(lead)).toEqual(['done', 'done', 'live', 'todo', 'todo', 'todo']);
		expect(prepTrack(lead).current).toBe('separate');
		const split = prep('splitting');
		expect(states(split)).toEqual(['done', 'done', 'done', 'live', 'todo', 'todo']);
		expect(fills(split)).toEqual([1, 1, 1, 0, 0, 0]);
		expect(prepTrack(split).current).toBe('split');
		expect(['find', 'download', 'separate', 'split', 'files', 'lyrics'].filter((step) => measuredStep(step as TrackStep))).toEqual(['download', 'files']);
	});

	it('shows word timing on its own once the song files are made', () => {
		expect(states(prep('files', { detail: { files: { done: 2, of: 6 }, lyrics: 'done' } }))).toEqual(['done', 'done', 'done', 'done', 'live', 'done']);
		expect(states(prep('lyrics', { detail: { files: { done: 6, of: 6 }, lyrics: 'working' } }))).toEqual(['done', 'done', 'done', 'done', 'done', 'live']);
	});

	it('skips word timing when the machine was not asked for it', () => {
		expect(states(prep('files', { detail: { files: { done: 1, of: 2 }, lyrics: 'off' } }))).toEqual(['done', 'done', 'done', 'done', 'live', 'off']);
		expect(states(prep('ready', { detail: { lyrics: 'off' } }))).toEqual(['done', 'done', 'done', 'done', 'done', 'off']);
	});

	it('marks where a failed song stopped', () => {
		expect(states(prep('failed', { stoppedAt: 'downloading' }))).toEqual(['done', 'failed', 'todo', 'todo', 'todo', 'todo']);
		expect(states(prep('failed', { stoppedAt: 'splitting' }))).toEqual(['done', 'done', 'done', 'failed', 'todo', 'todo']);
		expect(states(prep('failed'))).toEqual(['failed', 'todo', 'todo', 'todo', 'todo', 'todo']);
	});

	it('is full when ready', () => {
		expect(fills(prep('ready'))).toEqual([1, 1, 1, 1, 1, 1]);
	});

	it('never fills past the ends on odd numbers', () => {
		expect(fills(prep('downloading', { progress: 3 }))[1]).toBe(1);
		expect(fills(prep('files', { detail: { files: { done: 1, of: 0 } } }))[4]).toBe(0);
	});
});

describe('seconds in a step', () => {
	it('counts from the step start by the room clock', () => {
		expect(stepSeconds(prep('separating', { stepSince: 1000 }), 7_900)).toBe(6);
		expect(stepSeconds(prep('separating'), 7_900)).toBeNull();
		expect(stepSeconds(prep('ready', { stepSince: 0 }), 7_900)).toBeNull();
		expect(stepSeconds(prep('finding', { stepSince: 9000 }), 7_900)).toBe(0);
	});

	it('starts a step when it stops waiting for the machine, not when it joined the line', () => {
		expect(stepStarts(prep('separating', { detail: { inLine: 1 } }), prep('separating', { detail: {} }))).toBe(true);
		expect(stepStarts(prep('waiting', { detail: { gpuStarting: true } }), prep('waiting'))).toBe(true);
		expect(stepStarts(prep('separating', { detail: { inLine: 2 } }), prep('separating', { detail: { inLine: 1 } }))).toBe(false);
		expect(stepStarts(prep('separating'), prep('separating'))).toBe(false);
		// A change of step starts the clock anyway (relay/src/prep.ts).
		expect(stepStarts(prep('downloading', { detail: { inLine: 1 } }), prep('separating'))).toBe(false);
	});
});

describe('songs on their way', () => {
	it('counts songs being prepared, not waiting, ready or failed', () => {
		expect(['waiting', 'finding', 'downloading', 'separating', 'splitting', 'files', 'lyrics', 'ready', 'failed'].map((s) => preparing(prep(s as SongPrep['step'])))).toEqual([
			false,
			true,
			true,
			true,
			true,
			true,
			true,
			false,
			false
		]);
	});
});

describe('up next on the Soundstage', () => {
	it('marks each song in Up next', () => {
		const preps: Record<string, SongPrep> = {
			a: prep('ready', { playable: true }),
			b: prep('separating'),
			c: prep('downloading', { detail: { inLine: 1 } }),
			d: prep('failed'),
			e: prep('files', { playable: true }),
			// Stems made but the lyrics still timing: songs wait for their lyrics, so not ready yet.
			g: prep('lyrics', { playable: true, lyricsPending: true })
		};
		expect(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => upNextMark(preps[id]))).toEqual(['ready', 'preparing', 'waiting', 'failed', 'ready', 'waiting', 'preparing']);
	});

	it('gives the share of the whole bar done', () => {
		expect(trackShare(prepTrack(prep('ready')))).toBe(1);
		expect(trackShare(prepTrack(undefined))).toBe(0);
		expect(trackShare(prepTrack(prep('splitting')))).toBeCloseTo(0.5);
	});
});
