import { describe, expect, it } from 'vitest';
import { LivePitchDetector } from './live-pitch.ts';
import { hzToMidi } from './melody.ts';

function voice(hz: number, seconds: number, rate: number, start = 0): Float32Array {
	const out = new Float32Array(Math.round(seconds * rate));
	for (let i = 0; i < out.length; i++) {
		const p = (2 * Math.PI * hz * (i + start)) / rate;
		out[i] = 0.2 * Math.sin(p) + 0.1 * Math.sin(2 * p) + 0.05 * Math.sin(3 * p);
	}
	return out;
}

/** Feed audio the way an AudioWorklet does, 128 samples at a time. */
function feed(d: LivePitchDetector, samples: Float32Array) {
	const frames = [];
	for (let i = 0; i < samples.length; i += 128) frames.push(...d.push(samples.subarray(i, i + 128)));
	return frames;
}

describe('LivePitchDetector', () => {
	it.each([82.4, 110, 220, 440, 880])('finds %f Hz within 10 cents at 48 kHz', (hz) => {
		const d = new LivePitchDetector({ sampleRate: 48000 });
		const frames = feed(d, voice(hz, 0.5, 48000));
		const pitched = frames.filter((f) => f.midi !== null);
		expect(pitched.length).toBeGreaterThan(frames.length * 0.9);
		for (const f of pitched) expect(Math.abs((f.midi as number) - hzToMidi(hz))).toBeLessThan(0.1);
	});

	it('gives a frame every 10 ms with centred times', () => {
		const d = new LivePitchDetector({ sampleRate: 44100 });
		const frames = feed(d, voice(300, 1, 44100));
		for (let i = 1; i < frames.length; i++) expect(frames[i].time - frames[i - 1].time).toBeCloseTo(0.01, 2);
		// The first frame is centred half a frame in.
		expect(frames[0].time).toBeCloseTo(d.frameSeconds / 2, 2);
	});

	it('calls silence and noise unpitched', () => {
		const d = new LivePitchDetector({ sampleRate: 48000 });
		expect(feed(d, new Float32Array(9600)).every((f) => f.midi === null)).toBe(true);
		let seed = 1;
		const noise = Float32Array.from({ length: 24000 }, () => {
			seed = (seed * 1103515245 + 12345) % 2 ** 31;
			return (seed / 2 ** 31 - 0.5) * 0.4;
		});
		const frames = feed(d, noise);
		expect(frames.filter((f) => f.midi !== null).length).toBeLessThan(frames.length * 0.1);
	});

	it('follows a note change within a few frames', () => {
		const d = new LivePitchDetector({ sampleRate: 48000 });
		const a = voice(220, 0.3, 48000);
		const b = voice(330, 0.3, 48000);
		const both = new Float32Array(a.length + b.length);
		both.set(a);
		both.set(b, a.length);
		const frames = feed(d, both);
		const late = frames.filter((f) => f.time > 0.36 && f.midi !== null);
		expect(late.length).toBeGreaterThan(10);
		for (const f of late) expect(Math.abs((f.midi as number) - hzToMidi(330))).toBeLessThan(0.15);
	});
});
