/**
 * Songs prepared whole on the rented GPU worker (processor/src/jobs.rs): what the room server
 * sends for each song, and how it reads the worker's answers. Pure rules; the room's
 * relay/src/prep.ts does the talking and relay/src/machine-link.ts the link.
 */
import { classifyToolFailure, type ProblemCode } from '../errors/problems.ts';
import type { Song } from '../songs/songs.ts';
import { PREP_WARNINGS, type PrepWarning, type SongPrep } from './prep.ts';
import type { PrepDetail } from './prep-track.ts';
import { DEFAULT_WORD_TIMING, type WordTiming } from '../lyrics/word-timing.ts';

/** One song for the worker (processor/src/jobs.rs JobSpec). */
export interface JobSpec {
	id: string;
	youtube: string;
	priority?: number;
	model?: string;
	kbps?: number;
	steps?: Partial<Record<'separation' | 'backing' | 'loudness' | 'lyrics' | 'roman' | 'beats' | 'melody' | 'envelopes', boolean>>;
	lyrics?: { title: string; artist: string; album?: string; seconds?: number } | { lines: unknown[]; language?: string };
	beats?: 'full' | 'small';
	/** Also fetch the music video, at most this many lines tall (video mode). */
	video?: number;
	/** The host's Word timing choice (word-timing.ts); absent for the default. */
	word_timing?: WordTiming;
}

export type JobPhase = 'queued' | 'downloading' | 'downloaded' | 'separating' | 'finishing' | 'done' | 'failed';

/** One job as the worker reports it (processor/src/jobs.rs Job::status). */
export interface WorkerJob {
	id: string;
	youtube: string;
	priority: number;
	phase: JobPhase;
	progress: number | null;
	/** While separating: the model pass running now (from 1) and how many there are. */
	part?: { at: number; of: number } | null;
	/** Stems (or the original) and loudness are there: the song can play. */
	playable: boolean;
	/** Served name to size in bytes. */
	files: Record<string, number>;
	/** Every finishing task by key (`stem:vocals`, `loudness`, `lyrics`, ...), settled or not. */
	tasks?: string[];
	pending: string[];
	warnings: string[];
	failed: Record<string, string>;
	error: string | null;
	seconds: number | null;
	source: Record<string, unknown> | null;
	timings: Record<string, number>;
}

export interface WorkerBoard {
	version: number;
	songsAtOnce: number;
	downloadsAtOnce: number;
	jobs: WorkerJob[];
}

/** Stem bitrate when the host has not picked one (Trevor, 2026-12-04: "aim for 128kb"). */
export const DEFAULT_KBPS = 128;

/**
 * Tallest music video fetched for video mode (Trevor, 2026-12-04: video comes from the rented GPU,
 * capped at 720p). Our own estimate: 30 to 60 MB for a 4-minute song.
 */
export const VIDEO_HEIGHT = 720;

/**
 * Tonight's songs go first, in queue order, then favorites made ready ahead. The worker runs
 * lower numbers first.
 */
export const BACKGROUND_PRIORITY = 1000;

/**
 * A song on the machine that stops moving for this long (no new progress, phase or file while
 * downloading, separating or finishing) means the machine is stuck, and it is swapped. Our own
 * choice: a whole song measured 4 to 15 s to separate and 1.4 to 10 s to download
 * (vast-study/REPORT.md), so 4 minutes is far past any healthy song.
 */
export const STALL_MS = 4 * 60_000;

/**
 * A job id the worker accepts (letters, digits, `-` and `_`, at most 64) that always names the
 * same song: `s` and a 64-bit hash of the song id, in hex.
 */
export function jobIdFor(songId: string): string {
	// Two 32-bit FNV-1a hashes with different seeds, so ids stay short and collisions need 2^32 songs.
	let a = 0x811c9dc5;
	let b = 0x01000193 ^ songId.length;
	for (let i = 0; i < songId.length; i++) {
		const c = songId.charCodeAt(i);
		a = Math.imul(a ^ c, 0x01000193) >>> 0;
		b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
	}
	return `s${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`;
}

/**
 * What to ask the worker for one song: every step, always (Trevor, 2026-12-05, "Remove 13, keep 5":
 * no step of song prep has a realistic reason to be switched off).
 */
export function jobSpecFor(
	song: Song,
	youtube: string,
	priority: number,
	options: { kbps?: number; beats?: 'full' | 'small'; video?: boolean; wordTiming?: WordTiming } = {}
): JobSpec {
	const spec: JobSpec = {
		id: jobIdFor(song.id),
		youtube,
		priority,
		kbps: options.kbps ?? DEFAULT_KBPS,
		steps: { separation: true, backing: true, loudness: true, lyrics: true, roman: true, beats: true, melody: true, envelopes: true },
		beats: options.beats ?? 'full'
	};
	if (options.video) spec.video = VIDEO_HEIGHT;
	// Only a choice other than the default is sent, so a worker from before the setting still
	// takes the job (processor/src/jobs.rs refuses fields it does not know).
	if (options.wordTiming && options.wordTiming !== DEFAULT_WORD_TIMING) spec.word_timing = options.wordTiming;
	spec.lyrics = { title: song.title, artist: song.artist };
	if (song.album) spec.lyrics.album = song.album;
	// A guessed length (a video no catalogue knows, youtube-link.ts) would only mislead LRCLIB.
	if (song.duration > 0 && !song.guessedLength) spec.lyrics.seconds = Math.round(song.duration);
	return spec;
}

/** Only plain names are saved from the worker, so no answer can write outside a song's folder. */
export function isServedFile(name: string): boolean {
	return /^[A-Za-z0-9_-]{1,64}\.(opus|json|m4a|mp4)$/.test(name) && name !== 'package.served.json';
}

/** A job's place among those waiting in the same phase, from 1 (the board comes in the order the worker runs them). */
function placeIn(job: WorkerJob, jobs: readonly WorkerJob[]): number {
	const waiting = jobs.filter((other) => other.phase === job.phase);
	return Math.max(1, waiting.findIndex((other) => other.id === job.id) + 1);
}

/** What the finishing tasks say: song files made of all, and word timing apart. */
function finishing(job: WorkerJob): Pick<PrepDetail, 'files' | 'lyrics' | 'plain'> {
	const tasks = job.tasks ?? [];
	if (!tasks.length) return {};
	const files = tasks.filter((task) => task !== 'lyrics');
	const done = files.filter((task) => !job.pending.includes(task)).length;
	return {
		files: { done, of: files.length },
		lyrics: !tasks.includes('lyrics') ? 'off' : job.pending.includes('lyrics') ? 'working' : 'done',
		...(tasks.includes('original') ? { plain: true } : {})
	};
}

/**
 * What a song's status says while the worker has it, with the live detail its bar moves on
 * (prep-track.ts): its place in line, the separation pass, the files made. `jobs` is the whole
 * board, for the place in line.
 */
export function stepFromJob(job: WorkerJob, jobs: readonly WorkerJob[] = [job]): Pick<SongPrep, 'step' | 'progress' | 'secondsLeft' | 'detail' | 'lyricsPending'> {
	return { ...stepOnly(job, jobs), lyricsPending: lyricsPending(job) };
}

/**
 * Whether the worker is still finding or timing the song's lyrics. A song waits for them before
 * it plays (prep.ts readyToSing); a lyrics task that failed is no longer pending.
 */
export function lyricsPending(job: Pick<WorkerJob, 'phase' | 'pending'>): boolean {
	return job.phase !== 'done' && job.phase !== 'failed' && job.pending.includes('lyrics');
}

function stepOnly(job: WorkerJob, jobs: readonly WorkerJob[]): Pick<SongPrep, 'step' | 'progress' | 'secondsLeft' | 'detail'> {
	switch (job.phase) {
		case 'queued':
			return { step: 'downloading', progress: null, secondsLeft: null, detail: { inLine: placeIn(job, jobs) } };
		case 'downloading':
			return { step: 'downloading', progress: job.progress, secondsLeft: null, detail: {} };
		case 'downloaded':
			return { step: 'separating', progress: null, secondsLeft: null, detail: { inLine: placeIn(job, jobs) } };
		case 'separating':
			return { step: 'separating', progress: null, secondsLeft: null, detail: job.part ? { part: job.part } : {} };
		case 'finishing': {
			const detail = finishing(job);
			const filesLeft = detail.files ? detail.files.done < detail.files.of : true;
			const step = job.playable && !filesLeft && detail.lyrics === 'working' ? 'lyrics' : 'files';
			return { step, progress: null, secondsLeft: null, detail };
		}
		case 'done':
			return { step: 'ready', progress: null, secondsLeft: null, detail: undefined };
		case 'failed':
			return { step: 'failed', progress: null, secondsLeft: null };
	}
}

/** The warnings the worker reported that the screens know how to word. */
export function jobWarnings(job: WorkerJob): PrepWarning[] {
	return job.warnings.filter((w): w is PrepWarning => (PREP_WARNINGS as readonly string[]).includes(w));
}

/** Why a job failed, in the shared error model. */
export function jobProblem(job: Pick<WorkerJob, 'error'>): ProblemCode {
	const text = job.error ?? '';
	if (/^Download failed/i.test(text)) return classifyToolFailure('yt-dlp', 1, text);
	return classifyToolFailure('processor', 1, text);
}

/** Something that changes whenever a job moves, for spotting a stuck machine. */
export function jobMotion(job: WorkerJob): string {
	return `${job.phase}|${job.progress ?? ''}|${job.part?.at ?? ''}|${Object.keys(job.files).length}|${job.pending.length}`;
}

/** Whether a job is doing work (as opposed to waiting its turn, or finished). */
export function jobWorking(job: Pick<WorkerJob, 'phase'>): boolean {
	return job.phase === 'downloading' || job.phase === 'separating' || job.phase === 'finishing';
}
