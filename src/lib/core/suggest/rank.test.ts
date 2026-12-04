import { describe, expect, it } from 'vitest';
import { rankRoom, rankShelves, type Candidate, type Taste } from './rank.ts';
import { voiceFromRangeCheck } from './singer-profile.ts';
import { profileFromVoiceType, songProfile } from './song-profile.ts';
import type { MelodyNote } from '../singing/melody.ts';

function profile(pitches: number[]) {
	const notes: MelodyNote[] = pitches.map((midi, i) => ({ start: i, end: i + 1, midi, long: false }));
	return songProfile({ notes, tuningCents: 0, pitchTag: 't' })!;
}
function candidate(id: string, artist: string, pitches: number[] | null, extra: Partial<Candidate> = {}): Candidate {
	return {
		song: { id, title: id, artist, duration: 200, colors: ['#000000', '#ffffff'] },
		key: id,
		profile: pitches ? profile(pitches) : null,
		...extra
	};
}
const noTaste: Taste = { favorites: new Set(), artists: new Map(), sung: new Map() };
const baritone = voiceFromRangeCheck(45, 64, 0);
const soprano = voiceFromRangeCheck(60, 81, 0);

describe('rankShelves', () => {
	it('puts songs that fit on the first list, best first, and leaves out ones out of reach', () => {
		const { well } = rankShelves({
			candidates: [
				candidate('high', 'A', [90, 92, 94, 95]),
				candidate('octave', 'B', [62, 64, 65, 66, 67, 68]),
				candidate('easy', 'C', [50, 52, 55, 57])
			],
			voices: [baritone],
			taste: noTaste,
			tonight: new Map(),
			hidden: new Set(),
			limit: 5
		});
		expect(well.map((s) => s.key).sort()).toEqual(['easy', 'octave']);
		expect(well.every((s) => s.fit?.label === 'fits')).toBe(true);
		expect(well.find((s) => s.key === 'octave')?.fit?.octaves).toEqual([-1]);
		expect(well.find((s) => s.key === 'easy')?.detail?.comfortShare).toBeGreaterThan(0.5);
		expect(well.map((s) => s.key)).not.toContain('high');
	});

	it('orders the second list by taste only, shows fit as a badge, and never repeats a song', () => {
		const taste: Taste = {
			favorites: new Set(['fav']),
			artists: new Map([['lumen avenue', 'Lumen Avenue']]),
			sung: new Map([['easy', 88]])
		};
		const { well, like } = rankShelves({
			candidates: [
				candidate('easy', 'C', [50, 52, 55]),
				candidate('popular', 'P', null, { outside: { kind: 'popular', listeners: 1000 } }),
				candidate('fav', 'X', [92, 94, 96]),
				candidate('same-artist', 'Lumen Avenue', null),
				candidate('similar', 'S', [50, 52], { outside: { kind: 'similar', to: 'Lumen Avenue', score: 0.9 } }),
				candidate('nobody', 'Z', null)
			],
			voices: [baritone],
			taste,
			tonight: new Map(),
			hidden: new Set(),
			limit: 10
		});
		expect(well.find((s) => s.key === 'easy')?.reason).toEqual({ kind: 'best', score: 88 });
		expect(like.map((s) => s.key)).toEqual(['fav', 'same-artist', 'popular']);
		expect(like[0].reason).toEqual({ kind: 'favorite' });
		expect(like[0].fit?.label).toBe('out-of-reach');
		expect(like[1].reason).toEqual({ kind: 'artist', artist: 'Lumen Avenue' });
		expect(like[1].fit).toBeNull();
		expect(well.map((s) => s.key)).toContain('similar');
	});

	it('skips hidden songs and duplicates', () => {
		const { well } = rankShelves({
			candidates: [candidate('a', 'A', [50]), candidate('a', 'A', [50]), candidate('b', 'B', [52])],
			voices: [baritone],
			taste: noTaste,
			tonight: new Map(),
			hidden: new Set(['b']),
			limit: 5
		});
		expect(well.map((s) => s.key)).toEqual(['a']);
	});

	it('works with no voice yet: taste only', () => {
		const { well, like } = rankShelves({
			candidates: [candidate('t', 'T', [50], {})],
			voices: [],
			taste: noTaste,
			tonight: new Map([['t', 2]]),
			hidden: new Set(),
			limit: 5
		});
		expect(well).toEqual([]);
		expect(like[0].reason).toEqual({ kind: 'tonight', count: 2 });
	});

	it('ranks a measured fit above an equal guess', () => {
		const guess = { ...candidate('guess', 'G', null), profile: profileFromVoiceType('baritone') };
		const { well } = rankShelves({
			candidates: [guess, candidate('measured', 'M', [50, 52, 54, 55, 57])],
			voices: [baritone],
			taste: noTaste,
			tonight: new Map(),
			hidden: new Set(),
			limit: 5
		});
		expect(well[0].key).toBe('measured');
		expect(well[1].fit?.source).toBe('voice-type');
	});

	it('fits a duet for both voices at one key', () => {
		const { well } = rankShelves({
			candidates: [candidate('duet', 'D', [62, 64, 65, 67])],
			voices: [soprano, baritone],
			taste: noTaste,
			tonight: new Map(),
			hidden: new Set(),
			limit: 5
		});
		expect(well[0].fit?.octaves).toEqual([0, -1]);
	});
});

describe('rankRoom', () => {
	it('puts songs that fit the most singers first', () => {
		const { well, like } = rankRoom({
			candidates: [candidate('low', 'L', [45, 47, 48]), candidate('mid', 'M', [60, 62, 64]), candidate('t', 'T', null)],
			voices: [baritone, soprano, voiceFromRangeCheck(55, 72, 0)],
			tonight: new Map([['t', 1]]),
			limit: 5
		});
		expect(well[0].key).toBe('mid');
		expect(well[0].reason).toEqual({ kind: 'room', fits: 3, of: 3 });
		expect(like.map((s) => s.key)).toEqual(['t']);
	});
});
