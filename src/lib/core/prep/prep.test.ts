import { describe, expect, it } from 'vitest';
import { pickCandidate } from '../songs/audio-match.ts';
import {
	applyPrepToPlayback,
	holdForPrep,
	noMatchProblem,
	noMatchReason,
	prepBadge,
	readyToSing,
	releaseHold,
	slowSongOnStage,
	songEndSeconds,
	songsToPrepare,
	waiting,
	withRecordingLength,
	withRecordingLengths,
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
	playable: step === 'files' || step === 'lyrics' || step === 'ready',
	lyricsPending: step === 'lyrics',
	...extra
});

describe('songsToPrepare', () => {
	it('puts the song on stage first, then the queue, once each', () => {
		const state = room(entry('a'), [entry('b'), entry('c', 'b'), entry('d')]);
		expect(songsToPrepare(state).map((s) => s.id)).toEqual(['a', 'b', 'd']);
	});
});

describe('words', () => {
	it('gives the badge', () => {
		expect(prepBadge(undefined)).toBe('waiting');
		expect(prepBadge(prep('a', 'downloading'))).toBe('working');
		expect(prepBadge(prep('a', 'files'))).toBe('ready');
		expect(prepBadge(prep('a', 'failed'))).toBe('failed');
	});
	it('keeps a song with stems but no lyrics yet as preparing', () => {
		expect(prepBadge(prep('a', 'lyrics'))).toBe('working');
	});
});

describe('readyToSing', () => {
	it('waits for the stems and the lyrics', () => {
		expect(readyToSing(undefined)).toBe(false);
		expect(readyToSing(prep('a', 'separating'))).toBe(false);
		expect(readyToSing(prep('a', 'lyrics'))).toBe(false);
		expect(readyToSing(prep('a', 'files'))).toBe(true);
		expect(readyToSing(prep('a', 'ready'))).toBe(true);
	});
	it('does not wait for lyrics that failed or are switched off', () => {
		expect(readyToSing(prep('a', 'ready', { warnings: ['no-timed-lyrics'] }))).toBe(true);
		expect(readyToSing({ playable: true })).toBe(true);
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
	const later = 2000 + 61_000;
	it('names the held song once it has waited over a minute', () => {
		expect(slowSongOnStage(held, prep('a', 'separating'), later)?.id).toBe('a');
		expect(slowSongOnStage(held, prep('a', 'finding'), later)?.id).toBe('a');
	});
	it('counts a song held for its lyrics too', () => {
		expect(slowSongOnStage(held, prep('a', 'lyrics'), later)?.id).toBe('a');
	});
	it('stays quiet in the first minute, and when playing, failed or not held', () => {
		expect(slowSongOnStage(held, prep('a', 'separating'), 2000 + 59_000)).toBeNull();
		expect(slowSongOnStage(held, prep('a', 'files'), later)).toBeNull();
		expect(slowSongOnStage(held, prep('a', 'failed'), later)).toBeNull();
		expect(slowSongOnStage(room(entry('a'), []), prep('a', 'separating'), later)).toBeNull();
		expect(slowSongOnStage(held, undefined, later)).toBeNull();
	});
});

describe('withRecordingLengths', () => {
	it('gives a song added again after it was prepared the length of its recording', () => {
		// The catalogue says 200 s; the recording that was prepared earlier runs 259.4 s.
		const status = prep('a', 'ready', { seconds: 259.4 });
		const added = room(entry('x', 'a'), [entry('y', 'a'), entry('b')]);
		expect(songEndSeconds(added.nowPlaying!, status)).toBe(200);
		const next = withRecordingLengths(added, (songId) => (songId === 'a' ? status.seconds : undefined));
		expect(next.nowPlaying?.song.duration).toBe(259.4);
		expect(next.queue[0].song.duration).toBe(259.4);
		expect(next.queue[1]).toBe(added.queue[1]);
		expect(songEndSeconds(next.nowPlaying!, status)).toBe(259.4);
	});
	it('returns the same room when no length is known or nothing changes', () => {
		const state = room(entry('a'), [entry('b')]);
		expect(withRecordingLengths(state, () => undefined)).toBe(state);
		const next = withRecordingLengths(state, () => 231);
		expect(withRecordingLengths(next, () => 231)).toBe(next);
		expect(withRecordingLengths(room(null, []), () => 231).queue).toEqual([]);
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
	it('replaces a guessed length, even one that happens to be right', () => {
		const guessed = { ...entry('a'), song: { ...entry('a').song, duration: 240, guessedLength: true } };
		const next = withRecordingLength(room(guessed, []), 'a', 240);
		expect(next.nowPlaying?.song).toEqual({ ...entry('a').song, duration: 240 });
		expect(next.nowPlaying?.song.guessedLength).toBeUndefined();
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

	// What the worker's search found on 2026-12-05 (thread "Fix songs sounding wrong after prep"):
	// no "- Topic" channel at all. The album track is on the artist's own channel, titled with the
	// bare song name, and a re-upload one key lower passes every other check.
	it('takes the album track on an official artist channel as official audio', () => {
		const christmas: Song = { ...song('c', 241), title: 'All I Want for Christmas Is You', artist: 'Mariah Carey' };
		const results = [
			{ id: 'aAkMkVFwAoo', title: 'Mariah Carey - All I Want for Christmas Is You (Make My Wish Come True Edition)', channel: 'Mariah Carey', duration: 243 },
			{ id: 'T_aiaYkcSDo', title: 'Mariah Carey - All I Want for Christmas Is You (Official Unreleased Video Footage)', channel: 'Mariah Carey', duration: 241 },
			{ id: '38cWY7-35Lw', title: 'Mariah Carey - All I Want For Christmas Is You (Down Tuned)', channel: 'VireX Official', duration: 243 },
			{ id: 'ueLKoC0wFJo', title: 'All I Want For Christmas Is You', channel: 'Mariah Carey', duration: 240 }
		];
		const found = youtubeCandidates(results, christmas);
		expect(found.map((c) => c.kind)).toEqual(['other', 'other', 'other', 'official-audio']);
		expect(pickCandidate(christmas, found, 'audio').match?.candidate.ref).toBe('ueLKoC0wFJo');
		// Without the song, the same uploads are only "other": the old pick.
		expect(pickCandidate(christmas, youtubeCandidates(results), 'audio').match?.candidate.ref).toBe('T_aiaYkcSDo');
	});

	it('does not take a cover with the same title on another channel as official audio', () => {
		const christmas = { title: 'All I Want for Christmas Is You', artist: 'Mariah Carey' };
		const [cover] = youtubeCandidates([{ id: 'xxxxxxxxxx9', title: 'All I Want for Christmas Is You', channel: 'Someone Else', duration: 241 }], christmas);
		expect(cover.kind).toBe('other');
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

