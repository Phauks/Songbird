/**
 * Change recording: the host points a song at another YouTube upload when song prep picked the
 * wrong one (Trevor, 2026-12-05: "say we grab the wrong one, they can point to the right one";
 * mockup https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-recording, approved 2026-12-05
 * with the pick kept per song on this host). The sheet lists the uploads the search found that
 * passed the matcher's checks (audio-match.ts), best first, and takes any YouTube link. A pasted
 * link skips the length check, since the host chose it. The room keeps the pick in the host's
 * own storage (relay/src/host.ts), so later rooms prepare the song from it without a search.
 * Pure TypeScript.
 */
import type { AudioCandidate, CandidateKind } from '../ports.ts';
import { scoreCandidate, type MatchMode } from '../songs/audio-match.ts';
import type { Song } from '../songs/songs.ts';
import { uploadKind, type SongPrep } from './prep.ts';
import { parseSong } from '../room/protocol.ts';

/** Where the host screen sends the pick. */
export const RECORDING_PATH = '/api/prep/recording';
/** Where the host screen asks for a song's uploads: `{ song }` in, `RecordingChoices` out. */
export const RECORDING_CHOICES_PATH = '/api/prep/recording/choices';

/** Uploads the sheet lists besides the one in use (our own choice: one screen on a phone). */
export const MAX_OTHER_UPLOADS = 5;

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const KINDS: readonly CandidateKind[] = ['official-audio', 'music-video', 'other', 'local-file'];
/** Longest title or channel name kept (our own choice; YouTube titles are at most 100 characters). */
const MAX_TEXT = 200;

/** One YouTube upload a song can be prepared from. */
export interface Recording {
	/** The YouTube video id. */
	ref: string;
	title: string;
	channel: string;
	/** Length in seconds, when known (a pasted link's is known only once it is downloaded). */
	duration: number | null;
	kind: CandidateKind;
}

/**
 * The host screen's sheet: the upload in use (song prep's, else the host's saved pick) and what
 * else the search found, best first.
 */
export interface RecordingChoices {
	inUse: Recording | null;
	others: Recording[];
	/**
	 * False when YouTube could not be searched: the relay's own search failed (YouTube refused it
	 * or changed its reply) and no rented GPU is running to search instead. `others` then holds
	 * only the uploads MusicBrainz links to the song's ISRC, and the sheet says that search is not
	 * available right now.
	 */
	searched: boolean;
}

/**
 * The host's pick: `{ songId, video }`, where video is a YouTube id. A song that is not in the
 * room (opened from its song page) comes with the song itself.
 */
export interface RecordingRequest {
	songId: string;
	video: string;
	song?: Song;
}

function text(value: unknown): string | null {
	return typeof value === 'string' ? value.slice(0, MAX_TEXT) : null;
}

/** A recording read from storage or a request; null when anything is off. */
export function parseRecording(value: unknown): Recording | null {
	const v = value as Partial<Record<keyof Recording, unknown>> | null;
	if (!v || typeof v !== 'object') return null;
	const ref = typeof v.ref === 'string' && VIDEO_ID.test(v.ref) ? v.ref : null;
	const title = text(v.title);
	const channel = text(v.channel);
	const duration = typeof v.duration === 'number' && Number.isFinite(v.duration) && v.duration > 0 ? v.duration : null;
	const kind = KINDS.includes(v.kind as CandidateKind) ? (v.kind as CandidateKind) : null;
	if (!ref || title === null || channel === null || !kind) return null;
	return { ref, title, channel, duration, kind };
}

export function parseRecordingChoices(value: unknown): RecordingChoices {
	const v = value as { inUse?: unknown; others?: unknown; searched?: unknown } | null;
	return {
		inUse: parseRecording(v?.inUse),
		others: Array.isArray(v?.others) ? v.others.map(parseRecording).filter((r): r is Recording => !!r) : [],
		searched: v?.searched !== false
	};
}

export function parseRecordingRequest(value: unknown): RecordingRequest | null {
	const v = value as { songId?: unknown; video?: unknown; song?: unknown } | null;
	if (typeof v?.songId !== 'string' || !v.songId || typeof v.video !== 'string' || !VIDEO_ID.test(v.video)) return null;
	const song = v.song === undefined ? null : parseSong(v.song);
	if (song && song.id !== v.songId) return null;
	return { songId: v.songId, video: v.video, ...(song ? { song } : {}) };
}

/** The song a choices request asks about, or null. */
export function parseChoicesRequest(value: unknown): Song | null {
	return parseSong((value as { song?: unknown } | null)?.song);
}

/** A prepared song's upload as a recording (prep.ts `SongPrep.source`), when it is a YouTube upload. */
export function recordingFromSource(source: SongPrep['source'], seconds?: number): Recording | null {
	if (source?.sourceId !== 'youtube') return null;
	return parseRecording({ ref: source.ref, title: source.title, channel: source.channel ?? '', duration: seconds ?? source.duration ?? null, kind: source.kind });
}

/** A search result as a recording. */
export function recordingFrom(candidate: AudioCandidate): Recording {
	return { ref: candidate.ref, title: candidate.title, channel: candidate.artist, duration: candidate.duration, kind: candidate.kind };
}

/**
 * The uploads to offer instead of the one in use: those that pass the matcher's checks for this
 * song, best first, each once.
 */
export function otherRecordings(song: Song, candidates: readonly AudioCandidate[], mode: MatchMode, inUse?: string, max = MAX_OTHER_UPLOADS): Recording[] {
	const scored: { recording: Recording; score: number }[] = [];
	const seen = new Set(inUse ? [inUse] : []);
	for (const candidate of candidates) {
		if (seen.has(candidate.ref)) continue;
		const result = scoreCandidate(song, candidate, mode);
		if (!('score' in result)) continue;
		seen.add(candidate.ref);
		scored.push({ recording: recordingFrom(candidate), score: result.score });
	}
	scored.sort((a, b) => b.score - a.score);
	return scored.slice(0, max).map((entry) => entry.recording);
}

/**
 * The host's pick as a candidate for song prep. A pasted link has no known length, so it takes
 * the catalogue's; the worker reports the real one when it has downloaded it.
 */
export function pickedCandidate(song: Song, pick: Recording): AudioCandidate {
	return { sourceId: 'youtube', ref: pick.ref, title: pick.title, artist: pick.channel, duration: pick.duration ?? song.duration, kind: pick.kind };
}

/**
 * A pasted link's recording, from YouTube's oEmbed answer (title and author_name, no key needed,
 * https://oembed.com section 2.3.4). Its kind comes from the same words song prep reads, so a
 * pasted official video still plays on the Soundstage in video mode.
 */
export function pastedRecording(video: string, oembed: unknown, song: Pick<Song, 'title' | 'artist'>): Recording {
	const o = oembed as { title?: unknown; author_name?: unknown } | null;
	const title = text(o?.title) || song.title;
	const channel = text(o?.author_name) ?? '';
	return { ref: video, title, channel, duration: null, kind: uploadKind(title, channel, song) };
}

/** The YouTube page for a recording, so the host can check it. */
export function youtubeWatchUrl(ref: string): string {
	return `https://www.youtube.com/watch?v=${encodeURIComponent(ref)}`;
}
