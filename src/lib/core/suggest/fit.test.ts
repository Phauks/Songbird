import { describe, expect, it } from 'vitest';
import { FIT_RULES, fitSong } from './fit.ts';
import { emptyVoice, voiceFromRangeCheck } from './singer-profile.ts';
import { profileFromVoiceType, songProfile } from './song-profile.ts';
import type { MelodyNote } from '../singing/melody.ts';

/** A song of one-second notes at these pitches; `long` marks every note held. */
function song(pitches: number[], long = false) {
	const notes: MelodyNote[] = pitches.map((midi, i) => ({ start: i, end: i + 1, midi, long }));
	return songProfile({ notes, tuningCents: 0, pitchTag: 't' })!;
}

const baritone = voiceFromRangeCheck(45, 64, 0); // A2 to E4

describe('fitSong', () => {
	it('fits a song inside the singer range in the original key', () => {
		const f = fitSong([baritone], song([50, 52, 55, 57, 59]))!;
		expect(f.keyShift).toBe(0);
		expect(f.octaves).toEqual([0]);
		expect(f.score).toBeCloseTo(1);
		expect(f.label).toBe('fits');
		expect(f.source).toBe('melody');
	});

	it('moves the key down for a song a little too high', () => {
		const f = fitSong([voiceFromRangeCheck(55, 64, 0)], song([63, 65, 66, 67]))!;
		expect(f.keyShift).toBeLessThan(0);
		expect(f.keyShift).toBeGreaterThanOrEqual(-FIT_RULES.maxKeyShift);
		expect(f.octaves).toEqual([0]);
		expect(f.label).toBe('fits');
	});

	it('sings an octave down for a soprano song without changing the key', () => {
		const f = fitSong([baritone], song([62, 64, 67, 69, 71]))!;
		expect(f.keyShift).toBe(0);
		expect(f.octaves).toEqual([-1]);
		expect(f.score).toBeCloseTo(1);
	});

	it('marks a song far out of reach', () => {
		const low = voiceFromRangeCheck(45, 50, 0);
		const f = fitSong([low], song([70, 71, 72, 73, 74, 75]))!;
		expect(f.label).toBe('out-of-reach');
	});

	it('charges for long high notes above the comfort band', () => {
		const upper = voiceFromRangeCheck(55, 64, 0);
		const shortNotes = fitSong([upper], song([64, 64, 64]), { ...FIT_RULES, maxKeyShift: 0 })!;
		const held = fitSong([upper], song([64, 64, 64], true), { ...FIT_RULES, maxKeyShift: 0 })!;
		expect(held.score).toBeLessThan(shortNotes.score);
	});

	it('gives null for a singer with no evidence yet', () => {
		expect(fitSong([emptyVoice()], song([60]))).toBeNull();
		expect(fitSong([], song([60]))).toBeNull();
	});

	it('carries the source of a guessed profile', () => {
		expect(fitSong([baritone], profileFromVoiceType('baritone'))!.source).toBe('voice-type');
	});

	it('fits a duet on one shared key, scored on the weaker singer, each in their own octave', () => {
		const notes: MelodyNote[] = [
			{ start: 0, end: 4, midi: 52, long: false },
			{ start: 4, end: 8, midi: 64, long: false }
		];
		const profile = songProfile({ notes, tuningCents: 0, pitchTag: 't' }, [
			{ start: 0, end: 4, part: 0 },
			{ start: 4, end: 8, part: 1 }
		])!;
		const low = voiceFromRangeCheck(45, 57, 0);
		const high = voiceFromRangeCheck(57, 70, 0);
		const f = fitSong([low, high], profile)!;
		expect(f.keyShift).toBe(0);
		expect(f.octaves).toEqual([0, 0]);
		expect(f.score).toBeCloseTo(1);
		// Swapped, each part is out of its singer's range: the high singer takes the low part an octave up.
		const swapped = fitSong([high, low], profile)!;
		expect(swapped.octaves).toEqual([1, -1]);
	});
});
