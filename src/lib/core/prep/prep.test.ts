import { describe, expect, it } from 'vitest';
import { pickCandidate } from '../songs/audio-match.ts';
import {
	applyPrepToPlayback,
	holdForPrep,
	nextToPrepare,
	noMatchProblem,
	noMatchReason,
	parsePrepSettings,
	prepBadge,
	releaseHold,
	separationEstimate,
	slowSongOnStage,
	songEndSeconds,
	songsToPrepare,
	updateSpeed,
	waiting,
	withRecordingLength,
	youtubeCandidates,
	type SongPrep
} from './prep.ts';
import { emptyRoom, type QueueEntry, type RoomState } from '../room/queue.ts';
import type { Song } from '../songs/songs.ts';

const song = (id: string, duration = 200): Song => ({
	id,
	title: `Song ${id}`,
	artist: 'Band',
	duration,
	colors: ['#000000', '#ffffff']
});
const entry = (id: string, songId = id): QueueEntry => ({ id, song: song(songId), singer: 'Ana', round: 0, addedAt: 0 });

function room(
	nowPlaying: QueueEntry | null,
	queue: QueueEntry[],
	playback: RoomState['playback'] = nowPlaying ? { startedAt: 1000, pausedAt: null } : null
): RoomState {
	return { ...emptyRoom('ABCD'), nowPlaying, queue, playback };
}

const prep = (songId: string, step: SongPrep['step'], extra: Partial<SongPrep> = {}): SongPrep => ({
	...waiting(songId, 0),
	step,
	playable: step === 'melody' || step === 'lyrics' || step === 'ready',
	...extra
});

describe('songsToPrepare', () => {
	it('puts the song on stage first, then the queue, once each', () => {
		const state = room(entry('a'), [entry('b'), entry('c', 'b'), entry('d')]);
		expect(songsToPrepare(state).map((s) => s.id)).toEqual(['a', 'b', 'd']);
	});
});

describe('nextToPrepare', () => {
	it('takes the first tonight song with no status or waiting', () => {
		const statuses = new Map([
			['a', prep('a', 'ready')],
			['b', prep('b', 'failed')],
			['c', waiting('c', 0)]
		]);
		const next = nextToPrepare([song('a'), song('b'), song('c')], statuses);
		expect(next).toEqual({ song: song('c'), priority: 'tonight' });
	});
	it('leaves failed songs alone', () => {
		expect(nextToPrepare([song('b')], new Map([['b', prep('b', 'failed')]]))).toBeNull();
	});
	it('only reaches background songs when tonight is done', () => {
		const statuses = new Map([['a', prep('a', 'separating')]]);
		expect(nextToPrepare([song('a')], statuses, [song('f')])).toEqual({ song: song('f'), priority: 'background' });
		expect(nextToPrepare([song('a'), song('b')], statuses, [song('f')])?.song.id).toBe('b');
	});
});

describe('words', () => {
	it('gives the badge', () => {
		expect(prepBadge(undefined)).toBe('waiting');
		expect(prepBadge(prep('a', 'downloading'))).toBe('working');
		expect(prepBadge(prep('a', 'melody'))).toBe('ready');
		expect(prepBadge(prep('a', 'failed'))).toBe('failed');
	});
});

describe('separation estimate', () => {
	it('grows with time and never reaches 100% on its own', () => {
		expect(separationEstimate(200, 100, 2)).toEqual({ progress: 0.25, secondsLeft: 300 });
		expect(separationEstimate(200, 1000, 2).progress).toBe(0.95);
	});
	it('learns the speed', () => {
		expect(updateSpeed(null, 200, 370)).toBeCloseTo(1.85);
		expect(updateSpeed(2, 200, 200)).toBeCloseTo(1.6);
		expect(updateSpeed(2, 0, 10)).toBe(2);
	});
});

describe('holding a song that is not ready', () => {
	it('lets a countdown run out, then holds at the start', () => {
		const state = room(entry('a'), [], { startedAt: 5000, pausedAt: null });
		expect(holdForPrep(state, false, 2000)).toBe(state);
		const held = holdForPrep(state, false, 5400);
		expect(held.playback).toEqual({ startedAt: 5400, pausedAt: 5400, held: true });
		expect(holdForPrep(held, false, 6000)).toBe(held);
	});
	it('does nothing when the song is playable', () => {
		const state = room(entry('a'), []);
		expect(holdForPrep(state, true, 2000)).toBe(state);
	});
	it('releases with a fresh countdown once the stems are ready', () => {
		const held = room(entry('a'), [], { startedAt: 2000, pausedAt: 2000, held: true });
		expect(releaseHold(held, false, 9000)).toBe(held);
		expect(releaseHold(held, true, 9000, 8).playback).toEqual({ startedAt: 17000, pausedAt: null });
	});
	it('applies both rules for the song on stage', () => {
		const state = room(entry('a'), [], { startedAt: 2000, pausedAt: null });
		const held = applyPrepToPlayback(state, () => false, 2000);
		expect(held.playback?.startedAt).toBe(2000);
		expect(held.playback?.held).toBe(true);
		expect(applyPrepToPlayback(held, () => true, 4000).playback).toEqual({ startedAt: 12000, pausedAt: null });
		expect(applyPrepToPlayback(room(null, []), () => false, 0).playback).toBeNull();
	});
});

describe('slowSongOnStage', () => {
	const held = room(entry('a'), [], { startedAt: 2000, pausedAt: 2000, held: true });
	it('names the held song while it is far from ready', () => {
		expect(slowSongOnStage(held, prep('a', 'separating', { secondsLeft: 170 }))?.id).toBe('a');
		expect(slowSongOnStage(held, prep('a', 'finding'))?.id).toBe('a');
	});
	it('stays quiet when it is nearly ready, playing, failed or not held', () => {
		expect(slowSongOnStage(held, prep('a', 'separating', { secondsLeft: 40 }))).toBeNull();
		expect(slowSongOnStage(held, prep('a', 'melody'))).toBeNull();
		expect(slowSongOnStage(held, prep('a', 'failed'))).toBeNull();
		expect(slowSongOnStage(room(entry('a'), []), prep('a', 'separating', { secondsLeft: 170 }))).toBeNull();
		expect(slowSongOnStage(held, undefined)).toBeNull();
	});
});

describe('withRecordingLength', () => {
	it('updates every copy of the song and nothing else', () => {
		const state = room(entry('a'), [entry('b'), entry('c', 'a')]);
		const next = withRecordingLength(state, 'a', 243.27);
		expect(next.nowPlaying?.song.duration).toBe(243.3);
		expect(next.queue[1].song.duration).toBe(243.3);
		expect(next.queue[0]).toBe(state.queue[0]);
		expect(withRecordingLength(next, 'a', 243.27)).toBe(next);
		expect(withRecordingLength(state, 'a', 0)).toBe(state);
	});
	it('rounds up, so the room clock can reach the end of the recording', () => {
		const next = withRecordingLength(room(entry('a'), []), 'a', 215.33);
		expect(next.nowPlaying?.song.duration).toBe(215.4);
		expect(withRecordingLength(room(entry('a'), []), 'a', 215.3).nowPlaying?.song.duration).toBe(215.3);
	});
	it('ends the song at the recording length when known, never past the room duration', () => {
		const long = { ...entry('a'), song: { ...entry('a').song, duration: 243.3 } };
		expect(songEndSeconds(entry('a'), undefined)).toBe(200);
		expect(songEndSeconds(long, prep('a', 'ready', { seconds: 243.27 }))).toBe(243.27);
		// The room has not taken the recording length yet: elapsed stops at 200, so end there.
		expect(songEndSeconds(entry('a'), prep('a', 'ready', { seconds: 243.3 }))).toBe(200);
	});
});

describe('youtubeCandidates', () => {
	const found = [
		{ id: 'xxxxxxxxxx1', title: 'Bohemian Rhapsody (Remastered 2011)', channel: 'Queen - Topic', duration: 355 },
		{ id: 'xxxxxxxxxx2', title: 'Queen – Bohemian Rhapsody (Official Video Remastered)', channel: 'Queen Official', duration: 360 },
		{ id: 'xxxxxxxxxx3', title: 'Queen - Bohemian Rhapsody (Lyrics)', channel: '7clouds Rock', duration: 355 },
		{ id: 'xxxxxxxxxx4', title: 'Queen - Bohemian Rhapsody (Live Aid 1985)', channel: 'Queen Official', duration: 165 },
		{ id: 'xxxxxxxxxx5', title: 'Bohemian Rhapsody', channel: 'QueenVEVO', duration: 358 },
		{ id: 'no-length-0', title: 'Bohemian Rhapsody', channel: 'Queen - Topic', duration: null },
		{ id: 'UCEPMVbUzImPl4p8k4LkGevA', title: 'Queen', channel: 'Queen', duration: 1 }
	];
	const candidates = youtubeCandidates(found);
	it('sorts uploads into kinds and drops ones it cannot check', () => {
		expect(candidates.map((c) => [c.ref, c.kind])).toEqual([
			['xxxxxxxxxx1', 'official-audio'],
			['xxxxxxxxxx2', 'music-video'],
			['xxxxxxxxxx3', 'other'],
			['xxxxxxxxxx4', 'other'],
			['xxxxxxxxxx5', 'music-video']
		]);
	});
	it('lets the matcher pick the Topic upload for audio and the video for video mode', () => {
		const target: Song = { ...song('q', 354), title: 'Bohemian Rhapsody', artist: 'Queen' };
		expect(pickCandidate(target, candidates, 'audio').match?.candidate.ref).toBe('xxxxxxxxxx1');
		expect(pickCandidate(target, candidates, 'video').match?.candidate.kind).toBe('music-video');
	});
});

describe('noMatchReason', () => {
	it('counts why uploads were turned down', () => {
		const text = noMatchReason([
			{ reason: 'Looks like a different version ("live").' },
			{ reason: 'Looks like a different version ("karaoke").' },
			{ reason: 'Length differs by 41 seconds.' }
		]);
		expect(text).toBe("Couldn't find the original recording. 3 uploads checked: 2 another version, 1 the wrong length.");
		expect(noMatchReason([], ['youtube: blocked'])).toBe("Couldn't search for the recording: youtube: blocked");
		expect(noMatchReason([])).toBe("Couldn't find the recording on YouTube.");
	});
});

describe('noMatchProblem', () => {
	it('words a failed search from the downloader and anything else as no recording', () => {
		expect(noMatchProblem([{ reason: 'Length differs by 41 seconds.' }])).toBe('no-recording');
		expect(noMatchProblem([])).toBe('no-recording');
		expect(noMatchProblem([], ["youtube: Sign in to confirm you're not a bot"])).toBe('youtube-blocked');
		expect(noMatchProblem([], ['youtube: HTTP Error 403: Forbidden'])).toBe('ytdlp-outdated');
		// Some uploads were checked, so the search itself worked.
		expect(noMatchProblem([{ reason: 'Looks like a different version ("live").' }], ['other: down'])).toBe('no-recording');
	});
});

describe('parsePrepSettings', () => {
	it('keeps known switches and refuses bad values', () => {
		expect(parsePrepSettings({ melody: false, other: 1 })).toEqual({ melody: false });
		expect(parsePrepSettings({ visuals: false })).toEqual({ visuals: false });
		expect(parsePrepSettings({ separation: 'no' })).toBeNull();
		expect(parsePrepSettings(null)).toBeNull();
	});
});
