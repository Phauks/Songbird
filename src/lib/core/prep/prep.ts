/**
 * Getting queued songs ready to sing: find the original recording, download it, separate the
 * stems, then read the melody and time the lyrics. The room server (box/prep.ts) does the work;
 * these are the rules, pure and tested, so every screen describes a song's state the same way.
 *
 * A song can play as soon as its stems exist. Melody and lyrics finish in the background and a
 * failure there never stops the song (our own call: singing without a notes lane beats not
 * singing).
 */
import type { AudioCandidate, SongAudio } from '../ports.ts';
import { classifyToolFailure, type ProblemCode } from '../errors/problems.ts';
import type { QueueEntry, RoomState } from '../room/queue.ts';
import type { Song } from '../songs/songs.ts';
import type { Loudness } from '../sound/sound.ts';

export const PREP_STEPS = [
	'waiting',
	'finding',
	'downloading',
	'separating',
	'melody',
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
 */
export const PREP_WARNINGS = ['original-vocals', 'no-melody', 'no-lyrics', 'no-timed-lyrics', 'no-visuals', 'no-beats'] as const;
export type PrepWarning = (typeof PREP_WARNINGS)[number];

/** What the screens know about one song's preparation. */
export interface SongPrep {
	songId: string;
	step: PrepStep;
	/** Progress through the current step, 0 to 1, when it can be measured or estimated. */
	progress: number | null;
	/** Estimated seconds until the current step ends, when known. */
	secondsLeft: number | null;
	/** Stems exist: the stage can play it. True from 'melody' on, and on 'ready'. */
	playable: boolean;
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
	/** The upload that was chosen, for "why this one". */
	source?: { sourceId: string; ref: string; title: string; kind: AudioCandidate['kind'] };
	/** When this status was last changed, in server milliseconds. */
	updatedAt: number;
}

export function waiting(songId: string, now: number): SongPrep {
	return { songId, step: 'waiting', progress: null, secondsLeft: null, playable: false, updatedAt: now };
}

/** The badge on a queue row: Waiting, Getting ready, Ready or Not ready. */
export function prepBadge(prep: SongPrep | undefined): 'waiting' | 'working' | 'ready' | 'failed' {
	if (!prep || prep.step === 'waiting') return 'waiting';
	if (prep.step === 'failed') return 'failed';
	if (prep.playable) return 'ready';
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

export type PrepPriority = 'tonight' | 'background';

/**
 * The next song to work on, or null. Tonight's songs come first, in queue order; background
 * songs (favorites made ready ahead of time) only when nothing for tonight is waiting. Songs that
 * failed are left alone until the host asks to try again.
 */
export function nextToPrepare(
	tonight: readonly Song[],
	statuses: ReadonlyMap<string, SongPrep>,
	background: readonly Song[] = []
): { song: Song; priority: PrepPriority } | null {
	const pending = (song: Song) => {
		const prep = statuses.get(song.id);
		return !prep || prep.step === 'waiting';
	};
	const first = tonight.find(pending);
	if (first) return { song: first, priority: 'tonight' };
	const later = background.find(pending);
	return later ? { song: later, priority: 'background' } : null;
}

/**
 * How long separation will take, from how fast this computer was before. `speed` is seconds of
 * work per second of song; the default 2 comes from the measured 1.85 on a 4-core CPU with no
 * GPU (processor/README.md, "Measured"), rounded up.
 */
export const DEFAULT_SEPARATION_SPEED = 2;

export function separationEstimate(songSeconds: number, elapsedSeconds: number, speed = DEFAULT_SEPARATION_SPEED) {
	const total = Math.max(1, songSeconds * speed);
	// Never claim done before the processor says so.
	const progress = Math.min(0.95, Math.max(0, elapsedSeconds / total));
	return { progress, secondsLeft: Math.max(0, Math.round(total - elapsedSeconds)) };
}

/** Learns this computer's speed: a running average that leans on the newest runs. */
export function updateSpeed(previous: number | null, songSeconds: number, secondsTaken: number): number {
	if (!(songSeconds > 0) || !(secondsTaken > 0)) return previous ?? DEFAULT_SEPARATION_SPEED;
	const speed = secondsTaken / songSeconds;
	return previous === null ? speed : previous * 0.6 + speed * 0.4;
}

/**
 * Holds the song on stage while its stems are not ready: playback is paused at the start and
 * marked `held`, so the stage shows "Getting this song ready" instead of playing silence. A song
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

/** Seconds of "get ready" countdown after a held song becomes playable. */
export const RELEASE_LEAD_SECONDS = 8;

/**
 * Lets a held song start once its stems are ready: a fresh countdown from now (or the original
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

/** A held song still more than this from ready is "taking a while". Our own threshold. */
export const SLOW_PREP_SECONDS = 60;

/**
 * The song on stage, when it is held waiting for its stems and not close to ready, so the room
 * server can say so ('prep-slow' in problems.ts). Null otherwise.
 */
export function slowSongOnStage(state: RoomState, prep: SongPrep | undefined): QueueEntry | null {
	const entry = state.nowPlaying;
	if (!entry || !state.playback?.held || !prep || prep.playable || prep.step === 'failed') return null;
	return prep.secondsLeft === null || prep.secondsLeft > SLOW_PREP_SECONDS ? entry : null;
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

/**
 * Turns YouTube search results into candidates for the matcher (audio-match.ts). An upload on
 * "<Artist> - Topic" is YouTube Music's official audio; a title saying "official video", or a
 * VEVO channel, is a music video; anything else is "other" and only wins when nothing official
 * fits. Uploads with no length are dropped, since the length check is what rules out edits.
 */
export function youtubeCandidates(found: readonly YouTubeFound[]): AudioCandidate[] {
	const candidates: AudioCandidate[] = [];
	for (const item of found) {
		if (!/^[A-Za-z0-9_-]{11}$/.test(item.id) || !(item.duration && item.duration > 0)) continue;
		const topic = /\s-\s*topic$/i.test(item.channel.trim());
		const kind: AudioCandidate['kind'] = topic
			? 'official-audio'
			: VIDEO_WORDS.test(item.title) || /vevo$/i.test(item.channel.trim())
				? 'music-video'
				: 'other';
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
	melody: boolean;
	lyrics: boolean;
	/** Measure each stem's loudness so the stage visuals move with the song (envelopes.json). */
	visuals: boolean;
	/** Find beats and bar starts so trims land on bar lines and count-ins follow the beat (beats.json). */
	beats: boolean;
}

export const DEFAULT_PREP_SETTINGS: PrepSettings = { separation: true, melody: true, lyrics: true, visuals: true, beats: true };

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
