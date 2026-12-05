/**
 * Getting queued songs ready to sing: find the original recording, download it, separate the
 * stems, make the song files, then time the lyrics. The room (relay/src/prep.ts) does the work;
 * these are the rules, pure and tested, so every screen describes a song's state the same way.
 *
 * A song is ready to sing once its stems exist and its lyrics are timed (Trevor, 2026-12-05: "we
 * should not let the song play before lyrics are ready"). The melody and the rest finish in the
 * background, and a failure in any of them, lyrics too, never stops the song (our own call:
 * singing without a notes lane beats not singing).
 */
import type { AudioCandidate, SongAudio } from '../ports.ts';
import { classifyToolFailure, type ProblemCode } from '../errors/problems.ts';
import type { QueueEntry, RoomState } from '../room/queue.ts';
import type { Song } from '../songs/songs.ts';
import type { Loudness } from '../sound/sound.ts';
import { foldForSearch } from '../languages/text.ts';
import type { PrepDetail } from './prep-track.ts';

export const PREP_STEPS = [
	'waiting',
	'finding',
	'downloading',
	'separating',
	'files',
	'lyrics',
	'ready',
	'failed'
] as const;
export type PrepStep = (typeof PREP_STEPS)[number];

/**
 * Why a ready song is missing something. Screens word these (src/lib/client/words.ts):
 * - original-vocals: vocal removal is off, so the recording plays as it is.
 * - no-melody: the notes lane could not be read.
 * - no-lyrics: no lyrics were found for the song.
 * - no-timed-lyrics: lyrics were found but could not be timed.
 * - no-visuals: the stage visuals will not move with the song.
 * - no-beats: skips and trims in the song will not land on bar lines.
 * - no-video: video mode is on but the music video could not be downloaded.
 */
export const PREP_WARNINGS = ['original-vocals', 'no-melody', 'no-lyrics', 'no-timed-lyrics', 'no-visuals', 'no-beats', 'no-video'] as const;
export type PrepWarning = (typeof PREP_WARNINGS)[number];

/** What the screens know about one song's preparation. */
export interface SongPrep {
	songId: string;
	step: PrepStep;
	/** Progress through the current step, 0 to 1, when it can be measured or estimated. */
	progress: number | null;
	/** Estimated seconds until the current step ends, when known. */
	secondsLeft: number | null;
	/** Stems exist: the stage can play it. True once the stems and loudness are made, and on 'ready'. */
	playable: boolean;
	/**
	 * The lyrics are still being found or timed. The song waits for them before it plays
	 * (readyToSing); absent or false once they are done, failed or switched off.
	 */
	lyricsPending?: boolean;
	/**
	 * Why it failed (step 'failed'), as a code from the shared error model (problems.ts). The
	 * room server also reports it as a Problem with the tool's own output as host-only detail.
	 */
	problem?: ProblemCode;
	/** What a playable song is missing. */
	warnings?: PrepWarning[];
	/** Stem URLs and the recording's real length, once playable. */
	audio?: SongAudio;
	seconds?: number;
	/** How loud the song measured, for even volume (sound.ts). Absent until measured. */
	loudness?: Loudness;
	/**
	 * The upload that was chosen, for "why this one" and the host's Change recording sheet
	 * (recording.ts): its channel and its length as YouTube lists it, and `picked` when the host
	 * chose it.
	 */
	source?: { sourceId: string; ref: string; title: string; kind: AudioCandidate['kind']; channel?: string; duration?: number; picked?: boolean };
	/** What the rented GPU reports about the step running now (prep-track.ts). */
	detail?: PrepDetail;
	/** When the step began, in server milliseconds, for the seconds shown while it runs. */
	stepSince?: number;
	/** The step a failed song stopped at, for its bar. */
	stoppedAt?: PrepStep;
	/** When this status was last changed, in server milliseconds. */
	updatedAt: number;
}

export function waiting(songId: string, now: number): SongPrep {
	return { songId, step: 'waiting', progress: null, secondsLeft: null, playable: false, updatedAt: now };
}

/**
 * Whether a song can start: its stems exist and its lyrics are not still being timed, so the
 * words are on the Soundstage from the first line (Trevor, 2026-12-05). Lyrics that fail or are
 * switched off do not hold it.
 */
export function readyToSing(prep: Pick<SongPrep, 'playable' | 'lyricsPending'> | undefined): boolean {
	return !!prep?.playable && !prep.lyricsPending;
}

/** The badge on a queue row: Waiting, Preparing, Ready or Not ready. */
export function prepBadge(prep: SongPrep | undefined): 'waiting' | 'working' | 'ready' | 'failed' {
	if (!prep || prep.step === 'waiting') return 'waiting';
	if (prep.step === 'failed') return 'failed';
	if (readyToSing(prep)) return 'ready';
	return 'working';
}

/** Songs tonight's room needs, in the order to prepare them: on stage first, then the queue. */
export function songsToPrepare(state: RoomState): Song[] {
	const seen = new Set<string>();
	const songs: Song[] = [];
	const entries: QueueEntry[] = [...(state.nowPlaying ? [state.nowPlaying] : []), ...state.queue];
	for (const entry of entries) {
		if (seen.has(entry.song.id)) continue;
		seen.add(entry.song.id);
		songs.push(entry.song);
	}
	return songs;
}

/**
 * Holds the song on stage while it is not ready to sing (readyToSing: stems and timed lyrics):
 * playback is paused at the start and marked `held`, so the stage shows "Preparing this song"
 * instead of playing without words. A song
 * still in its get-ready countdown is left alone until the countdown ends, so the last song's
 * score card and the countdown play out as usual (the room server checks every second). Returns
 * the same object when nothing changes.
 */
export function holdForPrep(state: RoomState, playable: boolean, now: number): RoomState {
	const playback = state.playback;
	if (!state.nowPlaying || !playback || playable || playback.held) return state;
	if (playback.pausedAt === null && playback.startedAt > now) return state;
	return { ...state, playback: { ...playback, startedAt: now, pausedAt: now, held: true } };
}

/** Seconds of "get ready" countdown after a held song becomes ready to sing. */
export const RELEASE_LEAD_SECONDS = 8;

/**
 * Lets a held song start once it is ready to sing: a fresh countdown from now (or the original
 * start, if that is still ahead), then it plays from the top. Returns the same object when
 * nothing changes.
 */
export function releaseHold(state: RoomState, playable: boolean, now: number, leadSeconds = RELEASE_LEAD_SECONDS): RoomState {
	const playback = state.playback;
	if (!state.nowPlaying || !playback?.held || !playable) return state;
	// Keeps the rest of playback (a tempo change's rate, for one) and drops only the hold.
	const { held: _held, ...rest } = playback;
	return { ...state, playback: { ...rest, startedAt: Math.max(playback.startedAt, now + leadSeconds * 1000), pausedAt: null } };
}

/** Applies the hold rules for the song on stage, given what is playable. */
export function applyPrepToPlayback(state: RoomState, isPlayable: (songId: string) => boolean, now: number): RoomState {
	if (!state.nowPlaying) return state;
	const playable = isPlayable(state.nowPlaying.song.id);
	return releaseHold(holdForPrep(state, playable, now), playable, now);
}

/**
 * A song held on stage this long is "taking a while". Our own threshold: the first song of a night
 * measured about a minute from asking for a machine to ready (vast-study/REPORT.md), and the rented
 * GPU reports no time left while it separates, so the wait itself is the measure.
 */
export const SLOW_PREP_SECONDS = 60;

/**
 * The song on stage, when it has been held waiting for its stems for over a minute, so the room
 * server can say so ('prep-slow' in problems.ts). Null otherwise.
 */
export function slowSongOnStage(state: RoomState, prep: SongPrep | undefined, now: number): QueueEntry | null {
	const entry = state.nowPlaying;
	const playback = state.playback;
	if (!entry || !playback?.held || !prep || readyToSing(prep) || prep.step === 'failed') return null;
	return now - (playback.pausedAt ?? now) > SLOW_PREP_SECONDS * 1000 ? entry : null;
}

/**
 * Once the recording is known, its real length replaces the catalogue's in the room's copies of
 * the song, so wait times and the stage's end of song follow the audio that plays (a music video
 * can run longer than the album track). Returns the same object when nothing changes.
 */
export function withRecordingLength(state: RoomState, songId: string, seconds: number): RoomState {
	if (!(seconds > 0 && seconds < 3600)) return state;
	// Rounded up, so the room's elapsed time (capped at the duration) can reach the recording's end.
	const duration = Math.ceil(seconds * 10 - 1e-9) / 10;
	let changed = false;
	const fix = (entry: QueueEntry): QueueEntry => {
		if (entry.song.id !== songId || entry.song.duration === duration) return entry;
		changed = true;
		return { ...entry, song: { ...entry.song, duration } };
	};
	const nowPlaying = state.nowPlaying ? fix(state.nowPlaying) : null;
	const queue = state.queue.map(fix);
	return changed ? { ...state, nowPlaying, queue } : state;
}

/** One upload as the processor's `search` lists it (processor/src/youtube.rs, `Found`). */
export interface YouTubeFound {
	id: string;
	title: string;
	channel: string;
	duration: number | null;
	query?: string;
}

/** Words in a title that mark an official music video. */
const VIDEO_WORDS = /\bofficial\s+(music\s+)?video\b|\bofficial\s+mv\b/i;

/** Loose form for comparing a title or channel with the song's. */
const same = (a: string, b: string) => {
	const fold = (text: string) => foldForSearch(text.replace(/&/g, ' and '));
	return fold(a) !== '' && fold(a) === fold(b);
};

/** What kind of upload a YouTube title and channel are, by the rules below. */
export function uploadKind(title: string, channel: string, song?: Pick<Song, 'title' | 'artist'>): AudioCandidate['kind'] {
	const artTrack = !!song && same(channel, song.artist) && same(title, song.title);
	if (/\s-\s*topic$/i.test(channel.trim()) || artTrack) return 'official-audio';
	return VIDEO_WORDS.test(title) || /vevo$/i.test(channel.trim()) ? 'music-video' : 'other';
}

/**
 * Turns YouTube search results into candidates for the matcher (audio-match.ts). YouTube Music's
 * official audio is an upload on "<Artist> - Topic", or, for an artist with an official artist
 * channel, an upload on that channel titled with the song's own name and nothing else: YouTube
 * moves the Topic channel's uploads there (seen 2026-12-05: Mariah Carey's "All I Want for
 * Christmas Is You" from the album Merry Christmas is on the channel "Mariah Carey", "Provided to
 * YouTube by Columbia"). A title saying "official video", or a VEVO channel, is a music video;
 * anything else is "other" and only wins when nothing official fits. Uploads with no length are
 * dropped, since the length check is what rules out edits.
 */
export function youtubeCandidates(found: readonly YouTubeFound[], song?: Pick<Song, 'title' | 'artist'>): AudioCandidate[] {
	const candidates: AudioCandidate[] = [];
	for (const item of found) {
		if (!/^[A-Za-z0-9_-]{11}$/.test(item.id) || !(item.duration && item.duration > 0)) continue;
		const kind = uploadKind(item.title, item.channel, song);
		candidates.push({
			sourceId: 'youtube',
			ref: item.id,
			title: item.title,
			artist: item.channel,
			duration: item.duration,
			kind
		});
	}
	return candidates;
}

/**
 * Why no recording was chosen, as a problem code: a failed search (every source errored) is
 * worded from the downloader's output, anything else is 'no-recording'.
 */
export function noMatchProblem(rejected: readonly unknown[], errors: readonly string[] = []): ProblemCode {
	return rejected.length === 0 && errors.length ? classifyToolFailure('yt-dlp', 1, errors.join('\n')) : 'no-recording';
}

/**
 * "3 uploads checked: 2 another version, 1 the wrong length." The detail of a no-recording
 * problem, which only the host's log and diagnostics show (problems.ts), so it stays English.
 */
export function noMatchReason(rejected: readonly { reason: string }[], errors: readonly string[] = []): string {
	if (rejected.length === 0)
		return errors.length ? `Couldn't search for the recording: ${errors[0]}` : "Couldn't find the recording on YouTube.";
	const counts = new Map<string, number>();
	for (const { reason } of rejected) {
		const kind = reason.startsWith('Length')
			? 'the wrong length'
			: reason.startsWith('Looks like')
				? 'another version'
				: 'a different song';
		counts.set(kind, (counts.get(kind) ?? 0) + 1);
	}
	const parts = [...counts].map(([kind, n]) => `${n} ${kind}`);
	return `Couldn't find the original recording. ${rejected.length} ${rejected.length === 1 ? 'upload' : 'uploads'} checked: ${parts.join(', ')}.`;
}

/**
 * When the song on stage ends, in song seconds: the recording's real length once known, else
 * the catalogue's. The stage moves on at this point.
 */
export function songEndSeconds(entry: QueueEntry, prep: SongPrep | undefined): number {
	// Never past the entry's duration: the room's elapsed time stops there (elapsedSeconds), so a
	// later end would never be reached and the song would not move on.
	return prep?.seconds && prep.seconds > 0 ? Math.min(prep.seconds, entry.song.duration) : entry.song.duration;
}

/**
 * Which processing steps run (Trevor, 2026-12-03: "all our processing of audio should be able to
 * be configured or enabled and disabled"). With vocal removal off a song plays as the original
 * recording, one track, and melody and lyric timing (which read the vocal stem) are skipped.
 */
export interface PrepSettings {
	separation: boolean;
	/**
	 * Split the lead singer from the backing vocals first, so the mixer has a Backing vocals fader
	 * (Trevor, 2026-12-04, picked the GPL karaoke model for the best quality). Needs separation.
	 */
	backing: boolean;
	melody: boolean;
	lyrics: boolean;
	/** Measure each stem's loudness so the stage visuals move with the song (envelopes.json). */
	visuals: boolean;
	/** Find beats and bar starts so trims land on bar lines and count-ins follow the beat (beats.json). */
	beats: boolean;
}

export const DEFAULT_PREP_SETTINGS: PrepSettings = { separation: true, backing: true, melody: true, lyrics: true, visuals: true, beats: true };

/** Checks a settings change from the host; unknown keys are dropped, a bad value refuses all. */
export function parsePrepSettings(value: unknown): Partial<PrepSettings> | null {
	if (typeof value !== 'object' || value === null) return null;
	const input = value as Record<string, unknown>;
	const out: Partial<PrepSettings> = {};
	for (const key of Object.keys(DEFAULT_PREP_SETTINGS) as (keyof PrepSettings)[])
		if (key in input) {
			if (typeof input[key] !== 'boolean') return null;
			out[key] = input[key] as boolean;
		}
	return out;
}

/** The stem name a song gets when it plays unseparated. Mixer faders leave it at full level. */
export const ORIGINAL_STEM = 'original';
