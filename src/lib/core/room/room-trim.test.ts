import { describe, expect, it } from 'vitest';
import { elapsedSeconds, emptyRoom, playSeconds, secondsUntil, songSecondsAt, upgradeRoom, type RoomState } from './queue.ts';
import { parseClientMessage } from './protocol.ts';
import { applyMessage, type MessageContext } from './room.ts';
import { DEMO_SONGS } from '../songs/songs.ts';
import { DEFAULT_TRIM, linesFromNotes, parseSongMap, parseTrimSettings, plainMap, planPlayback, type SongMap } from '../playback/trim.ts';

// A made-up 100 s song at 120 beats a minute: a bar every 2 s, singing from 24 s, a break 37 to 60 s.
const song = { ...DEMO_SONGS[0], duration: 100 };
const beats = Array.from({ length: 200 }, (_, i) => i * 0.5);
const map: SongMap = {
	duration: 100,
	beats,
	downbeats: beats.filter((_, i) => i % 4 === 0),
	lines: [
		{ from: 24, to: 30 },
		{ from: 31, to: 37 },
		{ from: 60, to: 66 },
		{ from: 66.5, to: 72 }
	]
};

let n = 0;
function ctx(now: number, sender?: string, maps: Record<string, SongMap> = { [song.id]: map }): MessageContext {
	return { now, newId: () => `id${++n}`, sender, songMap: (id) => maps[id] ?? null };
}

function state(outcome: ReturnType<typeof applyMessage>): RoomState {
	if (outcome.kind !== 'state') throw new Error(outcome.kind === 'error' ? outcome.reason : 'expected state');
	return outcome.state;
}

/** Ana's song on stage, started at server time 0 (after the countdown). */
function playing(trim = DEFAULT_TRIM, maps?: Record<string, SongMap>): RoomState {
	let room = { ...emptyRoom('ABCD'), trim };
	room = state(applyMessage(room, { type: 'enqueue', song, singer: 'Ana' }, 'admin', ctx(0)));
	room = state(applyMessage(room, { type: 'next' }, 'admin', ctx(-10_000, undefined, maps)));
	expect(room.playback?.startedAt).toBe(0);
	return room;
}

describe('starting a song with a plan', () => {
	it('plans the song from the room settings and its map', () => {
		const room = playing();
		expect(room.playback?.plan?.segments).toEqual([{ from: 0, to: 78 }]);
		expect(playSeconds(room)).toBe(78);
	});

	it('plays the whole song when there is no map yet', () => {
		const room = playing(DEFAULT_TRIM, {});
		expect(room.playback?.plan).toBeUndefined();
		expect(playSeconds(room)).toBe(100);
	});

	it('maps played time to song time', () => {
		const room = playing({ ...DEFAULT_TRIM, intro: 'auto' });
		expect(songSecondsAt(room, 0)).toBe(20);
		expect(songSecondsAt(room, 5_000)).toBe(25);
		expect(songSecondsAt(room, -3_000)).toBe(-3);
		expect(elapsedSeconds(room, 5_000)).toBe(5);
	});

	it('a restart makes a fresh plan, dropping live skips', () => {
		const skipped = state(applyMessage(playing(), { type: 'skip' }, 'admin', ctx(10_000)));
		expect(skipped.playback?.plan?.segments.length).toBe(2);
		const restarted = state(applyMessage(skipped, { type: 'restart' }, 'admin', ctx(20_000)));
		expect(restarted.playback?.plan?.segments).toEqual([{ from: 0, to: 78 }]);
		expect(restarted.playback?.lastSkip).toBeUndefined();
	});

	it('a resume keeps the plan', () => {
		const skipped = state(applyMessage(playing(), { type: 'skip' }, 'admin', ctx(10_000)));
		const paused = state(applyMessage(skipped, { type: 'pause' }, 'admin', ctx(11_000)));
		const resumed = state(applyMessage(paused, { type: 'resume' }, 'admin', ctx(15_000)));
		expect(resumed.playback?.plan).toEqual(skipped.playback?.plan);
	});
});

describe('Skip intro and Skip break', () => {
	it('the host skips the rest of the intro', () => {
		const room = state(applyMessage(playing(), { type: 'skip' }, 'admin', ctx(10_000)));
		expect(room.playback?.plan?.segments[0]).toEqual({ from: 0, to: 12 });
		expect(room.playback?.plan?.segments[1].from).toBe(20);
		expect(room.playback?.lastSkip).toMatchObject({ kind: 'intro', at: 10_000 });
		// 8 s of intro skipped, plus the half-second the joint's crossfade overlaps.
		expect(room.playback?.lastSkip?.saved).toBeCloseTo(8.5);
		// startedAt never moves: after the joint, song time is past the skipped part.
		expect(room.playback?.startedAt).toBe(0);
		expect(songSecondsAt(room, 13_000)).toBeCloseTo(21.5);
	});

	it('the singer can skip from their phone when the host allows it', () => {
		expect(applyMessage(playing(), { type: 'skip' }, 'guest', ctx(10_000, 'ana')).kind).toBe('state');
		const other = applyMessage(playing(), { type: 'skip' }, 'guest', ctx(10_000, 'Ben'));
		expect(other.kind === 'error' && other.reason).toBe('singers-skip-only');
		const off = applyMessage(playing({ ...DEFAULT_TRIM, phoneSkips: false }), { type: 'skip' }, 'guest', ctx(10_000, 'Ana'));
		expect(off.kind).toBe('error');
	});

	it('skips a break with the same message', () => {
		const room = state(applyMessage(playing(), { type: 'skip' }, 'admin', ctx(40_000)));
		expect(room.playback?.lastSkip?.kind).toBe('break');
	});

	it('refuses when singing, when turned off, without a map, or while paused', () => {
		expect(applyMessage(playing(), { type: 'skip' }, 'admin', ctx(26_000)).kind).toBe('error');
		expect(applyMessage(playing({ ...DEFAULT_TRIM, intro: 'off' }), { type: 'skip' }, 'admin', ctx(10_000)).kind).toBe('error');
		expect(applyMessage(playing({ ...DEFAULT_TRIM, breaks: 'off' }), { type: 'skip' }, 'admin', ctx(40_000)).kind).toBe('error');
		expect(applyMessage(playing(DEFAULT_TRIM, {}), { type: 'skip' }, 'admin', ctx(10_000, undefined, {})).kind).toBe('error');
		const paused = state(applyMessage(playing(), { type: 'pause' }, 'admin', ctx(10_000)));
		expect(applyMessage(paused, { type: 'skip' }, 'admin', ctx(11_000)).kind).toBe('error');
	});
});

describe('End early', () => {
	it('ends after the line being sung, on a bar line, with the fade', () => {
		const room = state(applyMessage(playing(), { type: 'endEarly', mode: 'after-line' }, 'admin', ctx(32_000)));
		expect(room.playback?.plan?.segments).toEqual([{ from: 0, to: 40 }]);
		expect(room.playback?.lastSkip?.kind).toBe('end');
		expect(playSeconds(room)).toBe(40);
	});

	it('fades out now even with no map', () => {
		const room = state(applyMessage(playing(DEFAULT_TRIM, {}), { type: 'endEarly', mode: 'now' }, 'admin', ctx(32_000, undefined, {})));
		expect(playSeconds(room)).toBeCloseTo(34.25);
	});

	it('is for the host only', () => {
		expect(applyMessage(playing(), { type: 'endEarly', mode: 'now' }, 'guest', ctx(32_000, 'Ana')).kind).toBe('error');
		expect(applyMessage(playing(), { type: 'keepPlaying' }, 'guest', ctx(32_000, 'Ana')).kind).toBe('error');
	});
});

describe('Keep playing', () => {
	const auto = { ...DEFAULT_TRIM, intro: 'auto' as const, breaks: 'auto' as const, outroFade: true };

	it('takes an early ending back: the plan and the place in the song are as before', () => {
		const before = playing(auto);
		const ending = state(applyMessage(before, { type: 'endEarly', mode: 'after-line' }, 'admin', ctx(10_000)));
		expect(ending.playback?.endsEarly).toBeDefined();
		expect(playSeconds(ending)).toBeLessThan(playSeconds(before));
		const kept = state(applyMessage(ending, { type: 'keepPlaying' }, 'admin', ctx(12_000)));
		expect(kept.playback?.plan).toEqual(before.playback?.plan);
		expect(kept.playback?.endsEarly).toBeUndefined();
		expect(kept.playback?.lastSkip).toBeUndefined();
		expect(songSecondsAt(kept, 12_000)).toBeCloseTo(songSecondsAt(before, 12_000));
	});

	it('takes back a fade that has begun, and the first ending when the host ended twice', () => {
		const before = playing();
		const line = state(applyMessage(before, { type: 'endEarly', mode: 'after-line' }, 'admin', ctx(32_000)));
		const fading = state(applyMessage(line, { type: 'endEarly', mode: 'now' }, 'admin', ctx(33_000)));
		expect(playSeconds(fading)).toBeLessThan(playSeconds(line));
		const kept = state(applyMessage(fading, { type: 'keepPlaying' }, 'admin', ctx(34_000)));
		expect(kept.playback?.plan).toEqual(before.playback?.plan);
		expect(playSeconds(kept)).toBe(playSeconds(before));
	});

	it('changes nothing when no early ending is set, and needs a song on stage', () => {
		const room = playing();
		expect(state(applyMessage(room, { type: 'keepPlaying' }, 'admin', ctx(5000)))).toBe(room);
		expect(applyMessage(emptyRoom('ABCD'), { type: 'keepPlaying' }, 'admin', ctx(0)).kind).toBe('error');
	});

	it('is no longer set after a seek past the ending or a restart', () => {
		const ending = state(applyMessage(playing(), { type: 'endEarly', mode: 'after-line' }, 'admin', ctx(32_000)));
		const inside = state(applyMessage(ending, { type: 'seek', to: 20 }, 'admin', ctx(33_000)));
		expect(inside.playback?.endsEarly).toBeDefined();
		const past = state(applyMessage(ending, { type: 'seek', to: 80 }, 'admin', ctx(33_000)));
		expect(past.playback?.endsEarly).toBeUndefined();
		const again = state(applyMessage(ending, { type: 'restart' }, 'admin', ctx(33_000)));
		expect(again.playback?.endsEarly).toBeUndefined();
	});
});

describe('settings and song length', () => {
	it('the host changes trim settings', () => {
		const room = state(applyMessage(emptyRoom('ABCD'), { type: 'trim', trim: { intro: 'auto', crossfade: 'off' } }, 'admin', ctx(0)));
		expect(room.trim).toEqual({ ...DEFAULT_TRIM, intro: 'auto', crossfade: 'off' });
		expect(applyMessage(room, { type: 'trim', trim: { intro: 'off' } }, 'guest', ctx(0)).kind).toBe('error');
	});

	it('a queued song gets a length that its plan uses when it starts', () => {
		let room = state(applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Ana' }, 'admin', ctx(0)));
		const id = room.queue[0].id;
		room = state(applyMessage(room, { type: 'setLength', entryId: id, length: 'shorter' }, 'admin', ctx(0)));
		expect(room.queue[0].length).toBe('shorter');
		room = state(applyMessage(room, { type: 'next' }, 'admin', ctx(0)));
		expect(room.playback?.plan).toEqual(planPlayback(map, DEFAULT_TRIM, 'shorter'));
	});

	it('the song on stage can change length only before it starts', () => {
		let room = state(applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Ana' }, 'admin', ctx(0)));
		room = state(applyMessage(room, { type: 'next' }, 'admin', ctx(0)));
		const id = room.nowPlaying!.id;
		const before = state(applyMessage(room, { type: 'setLength', entryId: id, length: 120 }, 'admin', ctx(1_000)));
		expect(before.nowPlaying?.length).toBe(120);
		expect(applyMessage(room, { type: 'setLength', entryId: id, length: 120 }, 'admin', ctx(20_000)).kind).toBe('error');
	});

	it('wait times use the shorter lengths', () => {
		let room = playing();
		room = state(applyMessage(room, { type: 'enqueue', song, singer: 'Ben' }, 'admin', ctx(0)));
		room = state(applyMessage(room, { type: 'enqueue', song, singer: 'Cy' }, 'admin', ctx(0)));
		room = state(applyMessage(room, { type: 'setLength', entryId: room.queue[0].id, length: 120 }, 'admin', ctx(0)));
		// Ana's planned 78 s, minus 10 s played, plus Ben's song (100 s, under its 120 s cap).
		expect(secondsUntil(room, room.queue[1].id, 10_000)).toBe(168);
	});

	it('old saved rooms get the default settings', () => {
		const old = { ...emptyRoom('ABCD') } as Partial<RoomState> & { code: string };
		delete old.trim;
		expect(upgradeRoom(old).trim).toEqual(DEFAULT_TRIM);
	});
});

describe('messages and files', () => {
	it('parses the new messages and drops bad ones', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'skip' }))).toEqual({ type: 'skip' });
		expect(parseClientMessage(JSON.stringify({ type: 'endEarly', mode: 'now' }))).toEqual({ type: 'endEarly', mode: 'now' });
		expect(parseClientMessage(JSON.stringify({ type: 'endEarly', mode: 'later' }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'keepPlaying' }))).toEqual({ type: 'keepPlaying' });
		expect(parseClientMessage(JSON.stringify({ type: 'setLength', entryId: 'a', length: 150 }))).toEqual({ type: 'setLength', entryId: 'a', length: 150 });
		expect(parseClientMessage(JSON.stringify({ type: 'setLength', entryId: 'a', length: 99 }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'trim', trim: { breaks: 'auto' } }))).toEqual({ type: 'trim', trim: { breaks: 'auto' } });
	});

	it('checks trim settings field by field', () => {
		expect(parseTrimSettings({ leadInBars: 4, fadeOut: 0, crossfade: 1 })).toEqual({ leadInBars: 4, fadeOut: 0, crossfade: 1 });
		expect(parseTrimSettings({ leadInBars: 2.5 })).toBeNull();
		expect(parseTrimSettings({ intro: 'sometimes' })).toBeNull();
		expect(parseTrimSettings({ longGap: 1 })).toBeNull();
		expect(parseTrimSettings({})).toBeNull();
	});

	it('reads a saved song map and refuses a broken one', () => {
		expect(parseSongMap(map)).toEqual(map);
		expect(parseSongMap({ duration: 10, lines: [{ from: 3, to: 1 }] })).toBeNull();
		expect(parseSongMap({ duration: 10, lines: [], beats: [2, 1] })).toBeNull();
		expect(parseSongMap({ duration: 10, lines: [] })).toEqual({ duration: 10, lines: [], beats: [], downbeats: [] });
	});

	it('makes lines from melody notes when there are no lyrics', () => {
		const notes = [
			{ start: 10, end: 10.5 },
			{ start: 10.6, end: 11 },
			{ start: 13, end: 14 }
		];
		expect(linesFromNotes(notes)).toEqual([
			{ from: 10, to: 11 },
			{ from: 13, to: 14 }
		]);
		expect(plainMap(50, linesFromNotes(notes)).beats).toEqual([]);
	});
});

describe('room default length', () => {
	it('songs with no length of their own use the room default', () => {
		let room = state(applyMessage(emptyRoom('ABCD'), { type: 'trim', trim: { length: 150 } }, 'admin', ctx(0)));
		room = state(applyMessage(room, { type: 'enqueue', song, singer: 'Ana' }, 'admin', ctx(0)));
		room = state(applyMessage(room, { type: 'next' }, 'admin', ctx(0)));
		expect(room.playback?.plan).toEqual(planPlayback(map, room.trim, 150));
	});
});
