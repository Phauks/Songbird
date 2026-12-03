import { describe, expect, it } from 'vitest';
import {
	convertedFrames,
	parseProcessorLine,
	songAudioFromPackage,
	stemPath,
	syncProblems,
	type StemPackage
} from './separation.ts';

// The package songbird-processor printed for a 4 min 2.6 s song at 48 kHz (processor tests).
const pkg: StemPackage = {
	input_sha256: 'a'.repeat(64),
	model: 'htdemucs',
	model_tag: 'audio.cpp@v0.9.7/htdemucs@b0f532ac',
	input_rate: 48_000,
	input_frames: 11_642_736,
	rate: 44_100,
	frames: 10_696_764,
	seconds: 242.557,
	start_offset_seconds: 0,
	stems: { vocals: 'vocals.wav', drums: 'drums.wav', bass: 'bass.wav', other: 'other.wav' },
	length_fix_frames: { vocals: 0, drums: 0, bass: 0, other: 0 },
	backend: 'cpu',
	seconds_taken: 480
};

describe('processor output', () => {
	it('reads progress, done and error lines and skips anything else', () => {
		expect(parseProcessorLine('{"event":"progress","stage":"decode"}')).toEqual({ event: 'progress', stage: 'decode' });
		expect(parseProcessorLine('{"event":"error","message":"no model"}')?.event).toBe('error');
		expect(parseProcessorLine(JSON.stringify({ event: 'done', package: pkg }))).toEqual({ event: 'done', package: pkg });
		expect(parseProcessorLine('loading ggml backend')).toBeNull();
		expect(parseProcessorLine('{"event":"other"}')).toBeNull();
		expect(parseProcessorLine('{broken')).toBeNull();
	});
});

describe('stem sync', () => {
	it('converts lengths the way the processor does', () => {
		expect(convertedFrames(48_000 * 187 + 14_400, 48_000, 44_100)).toBe(8_259_930);
		expect(convertedFrames(1_323_000, 44_100, 44_100)).toBe(1_323_000);
		expect(convertedFrames(pkg.input_frames, 48_000, 44_100)).toBe(pkg.frames);
	});

	it('accepts stems exactly as long as the original', () => {
		expect(syncProblems(pkg)).toEqual([]);
	});

	it('refuses stems that are longer, shorter or shifted', () => {
		expect(syncProblems({ ...pkg, frames: pkg.frames - 1 })).toHaveLength(1);
		expect(syncProblems({ ...pkg, start_offset_seconds: 0.046 })).toHaveLength(1);
		expect(syncProblems({ ...pkg, stems: {} })).toHaveLength(1);
	});
});

describe('stem URLs', () => {
	it('gives every stem a URL and the stem rate', () => {
		const audio = songAudioFromPackage(pkg, stemPath);
		expect(Object.keys(audio.stems).sort()).toEqual(['bass', 'drums', 'other', 'vocals']);
		expect(audio.stems.vocals).toBe(`/api/stems/${'a'.repeat(64)}/htdemucs/vocals.wav`);
		expect(audio.sampleRate).toBe(44_100);
	});

	it('never builds a path that could leave the stem cache', () => {
		expect(() => stemPath(pkg, '../rooms.json')).toThrow();
		expect(() => stemPath({ ...pkg, input_sha256: '../x' }, 'vocals.wav')).toThrow();
		expect(() => stemPath({ ...pkg, model: 'a/b' }, 'vocals.wav')).toThrow();
	});
});
