import { describe, expect, it } from 'vitest';
import type { AudioCandidate } from '../ports.ts';
import type { Song } from '../songs/songs.ts';
import {
	MAX_OTHER_UPLOADS,
	otherRecordings,
	parseRecording,
	parseRecordingChoices,
	parseRecordingRequest,
	parseChoicesRequest,
	pastedRecording,
	recordingFromSource,
	pickedCandidate,
	youtubeWatchUrl
} from './recording.ts';

const song: Song = { id: 'deezer:1', title: 'All I Want for Christmas Is You', artist: 'Mariah Carey', duration: 241, colors: ['#000000', '#ffffff'] };

const candidate = (ref: string, title: string, channel: string, duration: number, kind: AudioCandidate['kind'] = 'other'): AudioCandidate => ({
	sourceId: 'youtube',
	ref,
	title,
	artist: channel,
	duration,
	kind
});

// What the search found on 2026-12-05 (sound check, thread "Fix songs sounding wrong after prep").
const found = [
	candidate('T_aiaYkcSDo', 'Mariah Carey - All I Want for Christmas Is You (Official Unreleased Video Footage)', 'Mariah Carey', 241),
	candidate('ueLKoC0wFJo', 'All I Want for Christmas Is You', 'Mariah Carey', 240, 'official-audio'),
	candidate('38cWY7-35Lw', 'Mariah Carey - All I Want for Christmas Is You (Down Tuned)', 'Tuned Music', 242),
	candidate('j-ShrHapbYw', 'Mariah Carey - All I Want For Christmas Is You (Lyrics)', '7clouds', 242),
	candidate('xxxxxxxxxxx', 'Mariah Carey - All I Want for Christmas Is You (Live)', 'Mariah Carey', 300)
];

describe('Change recording', () => {
	it('offers the uploads that pass the checks, best first, without the one in use', () => {
		const others = otherRecordings(song, found, 'audio', 'T_aiaYkcSDo');
		expect(others.map((r) => r.ref)).toEqual(['ueLKoC0wFJo', 'j-ShrHapbYw']);
		expect(others[0]).toEqual({ ref: 'ueLKoC0wFJo', title: 'All I Want for Christmas Is You', channel: 'Mariah Carey', duration: 240, kind: 'official-audio' });
	});

	it('lists each upload once and at most a few', () => {
		const many = Array.from({ length: 9 }, (_, i) => candidate(`abcdefghij${i}`, song.title, 'Mariah Carey', 241));
		expect(otherRecordings(song, [...many, ...many], 'audio')).toHaveLength(MAX_OTHER_UPLOADS);
	});

	it('prepares a pick as it is, with the catalogue length when its own is not known', () => {
		const pick = { ref: 'ueLKoC0wFJo', title: 'All I Want for Christmas Is You', channel: 'Mariah Carey', duration: null, kind: 'official-audio' as const };
		expect(pickedCandidate(song, pick)).toEqual({ sourceId: 'youtube', ref: 'ueLKoC0wFJo', title: pick.title, artist: 'Mariah Carey', duration: 241, kind: 'official-audio' });
	});

	it("names a pasted link from YouTube's oEmbed answer, and reads its kind like a search result", () => {
		expect(pastedRecording('ueLKoC0wFJo', { title: 'All I Want for Christmas Is You', author_name: 'Mariah Carey' }, song)).toEqual({
			ref: 'ueLKoC0wFJo',
			title: 'All I Want for Christmas Is You',
			channel: 'Mariah Carey',
			duration: null,
			kind: 'official-audio'
		});
		expect(pastedRecording('aAkMkVFwAoo', { title: 'Mariah Carey - All I Want for Christmas Is You (Official Video)', author_name: 'Mariah Carey' }, song).kind).toBe('music-video');
		// No answer: the song's own title stands in.
		expect(pastedRecording('aAkMkVFwAoo', null, song)).toMatchObject({ title: song.title, channel: '', kind: 'other' });
	});

	it('reads requests, picks and choices, and refuses anything else', () => {
		expect(parseRecordingRequest({ songId: 'deezer:1', video: 'ueLKoC0wFJo' })).toEqual({ songId: 'deezer:1', video: 'ueLKoC0wFJo' });
		expect(parseRecordingRequest({ songId: 'deezer:1', video: 'https://youtu.be/ueLKoC0wFJo' })).toBeNull();
		expect(parseRecordingRequest({ songId: '', video: 'ueLKoC0wFJo' })).toBeNull();
		expect(parseRecording({ ref: 'ueLKoC0wFJo', title: 'x', channel: 'y', duration: 240, kind: 'official-audio' })).not.toBeNull();
		expect(parseRecording({ ref: 'ueLKoC0wFJo', title: 'x', channel: 'y', duration: -1, kind: 'official-audio' })?.duration).toBeNull();
		expect(parseRecording({ ref: 'bad', title: 'x', channel: 'y', kind: 'other' })).toBeNull();
		expect(parseRecording({ ref: 'ueLKoC0wFJo', title: 'x', channel: 'y', kind: 'tape' })).toBeNull();
		expect(parseRecordingChoices({ others: [{ ref: 'ueLKoC0wFJo', title: 'x', channel: 'y', kind: 'other' }, { ref: 'bad' }] }).others).toHaveLength(1);
		expect(parseRecordingChoices(null)).toEqual({ inUse: null, others: [], searched: true });
		expect(parseRecordingChoices({ others: [], searched: false }).searched).toBe(false);
		expect(parseRecordingChoices({ inUse: { ref: 'ueLKoC0wFJo', title: 'x', channel: 'y', kind: 'other' }, others: [] }).inUse?.ref).toBe('ueLKoC0wFJo');
		// A song from its song page comes with the request, and must be the song named.
		expect(parseRecordingRequest({ songId: song.id, video: 'ueLKoC0wFJo', song })).toEqual({ songId: song.id, video: 'ueLKoC0wFJo', song });
		expect(parseRecordingRequest({ songId: 'deezer:2', video: 'ueLKoC0wFJo', song })).toBeNull();
		expect(parseChoicesRequest({ song })).toEqual(song);
		expect(parseChoicesRequest({})).toBeNull();
	});

	it("reads a prepared song's upload, with the length it really had", () => {
		const source = { sourceId: 'youtube', ref: 'T_aiaYkcSDo', title: 'Footage', kind: 'other' as const, channel: 'Mariah Carey', duration: 241 };
		expect(recordingFromSource(source, 241.5)).toEqual({ ref: 'T_aiaYkcSDo', title: 'Footage', channel: 'Mariah Carey', duration: 241.5, kind: 'other' });
		expect(recordingFromSource({ ...source, channel: undefined, duration: undefined })).toMatchObject({ channel: '', duration: null });
		expect(recordingFromSource(undefined)).toBeNull();
		expect(recordingFromSource({ ...source, sourceId: 'local' })).toBeNull();
	});

	it('links to the upload on YouTube', () => {
		expect(youtubeWatchUrl('ueLKoC0wFJo')).toBe('https://www.youtube.com/watch?v=ueLKoC0wFJo');
	});
});
