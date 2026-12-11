import { describe, expect, it } from 'vitest';
import { StemWindow, toFrames, voiceDone, voiceGain, type FrameVoice } from './stem-window.ts';

/** A chunk whose samples count up from its start, so a read shows which song sample it got. */
const ramp = (start: number, length: number) => {
	const left = Float32Array.from({ length }, (_, i) => start + i);
	return { start, left, right: left.map((v) => -v) };
};
const out = (frames: number) => new Map([['vocals', [new Float32Array(frames), new Float32Array(frames)] as const]]);

describe('StemWindow', () => {
	it('plays a voice from its offset on the audio clock', () => {
		const w = new StemWindow();
		w.add('vocals', ramp(0, 1000));
		const o = out(8);
		w.render(100, 8, [{ at: 102, offset: 500, stop: null, fadeIn: 0, fadeOut: 0 }], o);
		expect([...o.get('vocals')![0]]).toEqual([0, 0, 500, 501, 502, 503, 504, 505]);
		expect([...o.get('vocals')![1]].slice(2, 4)).toEqual([-500, -501]);
	});

	it('reads across chunks, and plays silence where nothing is decoded yet, keeping time', () => {
		const w = new StemWindow();
		w.add('vocals', ramp(0, 4));
		w.add('vocals', ramp(6, 4));
		const o = out(10);
		w.render(0, 10, [{ at: 0, offset: 0, stop: null, fadeIn: 0, fadeOut: 0 }], o);
		expect([...o.get('vocals')![0]]).toEqual([0, 1, 2, 3, 0, 0, 6, 7, 8, 9]);
	});

	it('copies a stretch of a stem for the stretcher, silent before the song and where nothing is held', () => {
		const w = new StemWindow();
		w.add('vocals', ramp(0, 4));
		w.add('vocals', ramp(6, 4));
		const left = new Float32Array(8).fill(9);
		const right = new Float32Array(8).fill(9);
		w.copy('vocals', -2, 8, left, right);
		expect([...left]).toEqual([0, 0, 0, 1, 2, 3, 0, 0]);
		w.copy('vocals', 3, 5, left, right);
		expect([...left.subarray(0, 5)]).toEqual([3, 0, 0, 6, 7]);
		expect(right[4]).toBe(-7);
	});

	it('stops a voice at its stop frame', () => {
		const w = new StemWindow();
		w.add('vocals', ramp(0, 100));
		const o = out(6);
		w.render(0, 6, [{ at: 0, offset: 10, stop: 3, fadeIn: 0, fadeOut: 0 }], o);
		expect([...o.get('vocals')![0]]).toEqual([10, 11, 12, 0, 0, 0]);
	});

	it('mixes two voices, the way a skipped break crossfades', () => {
		const w = new StemWindow();
		w.add('vocals', { start: 0, left: new Float32Array(100).fill(1), right: new Float32Array(100).fill(1) });
		const o = out(4);
		w.render(0, 4, [
			{ at: 0, offset: 0, stop: null, fadeIn: 0, fadeOut: 0 },
			{ at: 2, offset: 50, stop: null, fadeIn: 0, fadeOut: 0 }
		], o);
		expect([...o.get('vocals')![0]]).toEqual([1, 1, 2, 2]);
	});

	it('keeps only chunks inside the ranges asked for, and says what it holds', () => {
		const w = new StemWindow();
		for (let s = 0; s < 50; s += 10) w.add('vocals', ramp(s, 10));
		expect(w.held('vocals')).toEqual([[0, 50]]);
		w.keep([[15, 25]]);
		expect(w.held('vocals')).toEqual([[10, 30]]);
		expect(w.samples).toBe(20);
	});
});

describe('voice gains', () => {
	it('fades a released voice out to nothing', () => {
		const v: FrameVoice = { at: 0, offset: 0, stop: null, fadeIn: 0, fadeOut: 0, release: 100, releaseFrames: 10 };
		expect(voiceGain(v, 99)).toBe(1);
		expect(voiceGain(v, 105)).toBeCloseTo(0.5);
		expect(voiceGain(v, 110)).toBe(0);
		expect(voiceDone(v, 109)).toBe(false);
		expect(voiceDone(v, 110)).toBe(true);
	});

	it('turns seconds into frames', () => {
		expect(toFrames({ at: 1, offset: 2, stop: 3, fadeIn: 0.5, fadeOut: 0, smooth: true }, 48000)).toEqual({
			at: 48000,
			offset: 96000,
			stop: 144000,
			fadeIn: 24000,
			fadeOut: 0,
			smooth: true
		});
	});
});
