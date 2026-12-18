import { describe, expect, it } from 'vitest';
import {
	convertedFrames,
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
	stems: { vocals: 'vocals.opus', drums: 'drums.opus', bass: 'bass.opus', other: 'other.opus' },
	length_fix_frames: { vocals: 0, drums: 0, bass: 0, other: 0 },
	backend: 'cpu',
	seconds_taken: 480
};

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
		expect(audio.stems.vocals).toBe(`/api/stems/${'a'.repeat(64)}/htdemucs/vocals.opus`);
		expect(audio.sampleRate).toBe(44_100);
	});

	it('never builds a path that could leave the stem cache', () => {
		expect(() => stemPath(pkg, '../rooms.json')).toThrow();
		expect(() => stemPath({ ...pkg, input_sha256: '../x' }, 'vocals.opus')).toThrow();
		expect(() => stemPath({ ...pkg, model: 'a/b' }, 'vocals.opus')).toThrow();
		// Only the GPU worker's Opus stems are served.
		expect(() => stemPath(pkg, 'vocals.wav')).toThrow();
	});
});
