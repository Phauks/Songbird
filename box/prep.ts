/**
 * Gets queued songs ready to sing, on the host computer, one job at a time:
 *
 *   find the recording (AudioSource) -> download it -> separate stems (StemSeparator)
 *   -> write the song's package pointer -> read the melody (MelodyExtractor) -> time the lyrics
 *   -> measure stem loudness for the stage visuals
 *
 * The song on stage comes first, then the queue in order, then favorites made ready ahead of
 * time. A song is playable once its stems exist; melody and lyrics failures are warnings only.
 * The rules (order, words, holding playback) are in src/lib/core/prep/prep.ts; this file does the work.
 *
 * Package pointer: DATA_DIR/songs/<songFolder(song id)>/package.json holds {sha256, model} and
 * the source, so the melody, lyrics and facts code can find a song's stems
 * (<stems cache>/<sha256>/<model>/).
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findOriginal, type MatchMode } from '../src/lib/core/songs/audio-match.ts';
import type { AudioSource, LoudnessMeter, MelodyExtractor, RawAudio } from '../src/lib/core/ports.ts';
import { classifyToolFailure, type ProblemCode } from '../src/lib/core/errors/problems.ts';
import { parseLoudness, type Loudness } from '../src/lib/core/sound/sound.ts';
import {
	nextToPrepare,
	noMatchProblem,
	noMatchReason,
	ORIGINAL_STEM,
	type PrepSettings,
	separationEstimate,
	type PrepWarning,
	updateSpeed,
	waiting,
	type SongPrep as PrepStatus
} from '../src/lib/core/prep/prep.ts';
import { songAudioFromPackage, stemPath, type StemPackage } from '../src/lib/core/prep/separation.ts';
import type { Song } from '../src/lib/core/songs/songs.ts';
import { songFolder } from './facts.ts';
import type { ProcessorSeparator } from './separator.ts';
import type { YouTubeSource } from './youtube-source.ts';

/** What DATA_DIR/songs/<folder>/package.json holds. */
export interface PackagePointer {
	/** The song this pointer belongs to (box/storage.ts reads it; older pointers lack it). */
	songId?: string;
	sha256: string;
	model: string;
	seconds: number;
	source?: PrepStatus['source'];
	/** The music video file, when the room showed video for this song. */
	videoPath?: string;
	preparedAt: number;
}

/** Times the words of a song against its vocal stem ("Sync lyrics word by word" thread). */
export type LyricsStep = (song: Song, packageDir: string) => Promise<unknown>;

export interface PrepOptions {
	dataDir: string;
	stemsDir: string;
	sources: AudioSource[];
	separator: ProcessorSeparator;
	melody?: MelodyExtractor;
	/** Measures each song for even volume. A failure only means the song plays at its own level. */
	loudness?: LoudnessMeter;
	lyrics?: LyricsStep;
	/** Measures each stem's loudness into envelopes.json for the stage visuals (box/stage-api.ts). */
	envelopes?: (packageDir: string) => Promise<unknown>;
	/** Finds beats and bar starts into beats.json, so trims land on bar lines (box/beats.ts). */
	beats?: (packageDir: string) => Promise<unknown>;
	/**
	 * Whether to delete the downloaded recording once its stems exist (the host's storage
	 * setting, src/lib/core/prep/storage.ts). Never asked when vocal removal is off.
	 */
	dropDownload?: () => boolean;
	/** Which processing steps run, read at the start of each job. */
	settings: () => PrepSettings;
	/** URL path the stage fetches a downloaded original from, for songs played unseparated. */
	downloadUrl: (path: string) => string | null;
	/** True when the stage shows music videos (Admin, TV display, video). */
	videoMode: () => boolean;
	/** Called whenever any song's status changes. */
	onChange: (songs: PrepStatus[]) => void;
	/**
	 * Called when a song cannot be made ready, with a problem code and the tool's own output, so
	 * the room server can report it in the shared error model (src/lib/core/errors/problems.ts).
	 */
	onFailed?: (song: Song, code: ProblemCode, detail: string) => void;
	/** Called once a song's stems exist, with its real length. */
	onPlayable?: (songId: string, seconds: number) => void;
	now?: () => number;
	log?: (message: string, detail?: unknown) => void;
	/** Jobs wait for this first: the desktop app fetching its helper programs (box/tools.ts). */
	ready?: Promise<unknown>;
}

type Job = { kind: 'stems' | 'extras'; song: Song };

export class SongPrep {
	readonly #o: PrepOptions;
	readonly #statuses = new Map<string, PrepStatus>();
	#tonight: Song[] = [];
	#background: Song[] = [];
	#busy = false;
	/** The song a job is working on now, so storage never clears its files mid-job. */
	#working: string | null = null;
	/** Songs whose melody and lyrics still need doing, after their stems. */
	readonly #extrasDue = new Set<string>();
	#speed: number | null;

	/** False until `options.ready` settles; a failure there still lets jobs run and fail clearly. */
	#ready: boolean;

	constructor(options: PrepOptions) {
		this.#o = options;
		this.#speed = this.#readSpeed();
		this.#ready = !options.ready;
		options.ready?.finally(() => {
			this.#ready = true;
			this.#pump();
		});
	}

	get #now() {
		return this.#o.now?.() ?? Date.now();
	}

	/** Every known status, for the screens. */
	all(): PrepStatus[] {
		return [...this.#statuses.values()];
	}

	status(songId: string): PrepStatus | undefined {
		return this.#statuses.get(songId);
	}

	isPlayable(songId: string): boolean {
		return this.#statuses.get(songId)?.playable ?? false;
	}

	/** Whether the song has a finished package on disk (for the favorites thread). */
	isPrepared(songId: string): boolean {
		return this.isPlayable(songId) || this.#loadPointer(songId) !== null;
	}

	/** The song being worked on now, or null. */
	get working(): string | null {
		return this.#working;
	}

	/**
	 * Forgets songs whose files storage just cleared, so they are prepared again if they come
	 * back. Tonight's songs are never cleared, so this never touches them.
	 */
	forget(songIds: Iterable<string>): void {
		let changed = false;
		for (const id of songIds) {
			if (id === this.#working) continue;
			changed = this.#statuses.delete(id) || changed;
			this.#extrasDue.delete(id);
		}
		if (changed) this.#changed();
	}

	/** Tonight's songs, in order. Call after every room change; cheap when nothing is new. */
	want(tonight: Song[]): void {
		this.#tonight = tonight;
		for (const song of tonight) this.#adopt(song);
		this.#pump();
	}

	/** Favorites to make ready while nothing for tonight is waiting. */
	prepareInBackground(songs: Song[]): void {
		this.#background = songs;
		for (const song of songs) this.#adopt(song);
		this.#pump();
	}

	/** The host's "Try again": forget the failure and queue the song again. */
	retry(songId: string): boolean {
		const prep = this.#statuses.get(songId);
		if (!prep || prep.step !== 'failed') return false;
		this.#set(waiting(songId, this.#now));
		this.#pump();
		return true;
	}

	/** First sight of a song: a finished package on disk makes it playable straight away. */
	#adopt(song: Song): void {
		if (this.#statuses.has(song.id)) return;
		const pointer = this.#loadPointer(song.id);
		if (pointer) {
			const prep = this.#fromPointer(song.id, pointer);
			if (prep) {
				this.#statuses.set(song.id, prep);
				if (prep.step !== 'ready') this.#extrasDue.add(song.id);
				this.#changed();
				this.#o.onPlayable?.(song.id, pointer.seconds);
				return;
			}
		}
		this.#statuses.set(song.id, waiting(song.id, this.#now));
		this.#changed();
	}

	/** The next job: stems in queue order, with each song's extras right after its stems. */
	#nextJob(): Job | null {
		for (const song of this.#tonight) {
			const step = this.#statuses.get(song.id)?.step;
			if (step === 'waiting') return { kind: 'stems', song };
			if (this.#extrasDue.has(song.id)) return { kind: 'extras', song };
		}
		const next = nextToPrepare(this.#tonight, this.#statuses, this.#background);
		if (next) return { kind: 'stems', song: next.song };
		for (const song of this.#background) if (this.#extrasDue.has(song.id)) return { kind: 'extras', song };
		return null;
	}

	#pump(): void {
		if (this.#busy || !this.#ready) return;
		const job = this.#nextJob();
		if (!job) return;
		this.#busy = true;
		this.#working = job.song.id;
		const run = job.kind === 'stems' ? this.#stems(job.song) : this.#extras(job.song);
		run
			.catch((error) => this.#o.log?.('prep job crashed', { song: job.song.id, error: String(error) }))
			.finally(() => {
				this.#busy = false;
				this.#working = null;
				this.#pump();
			});
	}

	async #stems(song: Song): Promise<void> {
		const id = song.id;
		const video = this.#o.videoMode();
		const mode: MatchMode = video ? 'video' : 'audio';
		this.#update(id, { step: 'finding', progress: null, secondsLeft: null });
		let found;
		try {
			found = await findOriginal(song, this.#o.sources, mode);
		} catch (error) {
			return this.#fail(song, classifyToolFailure('yt-dlp', 1, fullText(error)), `Search failed: ${message(error)}`);
		}
		if (!found.source) return this.#fail(song, noMatchProblem(found.rejected, found.errors), noMatchReason(found.rejected, found.errors));
		const { candidate } = found.match;
		const source = { sourceId: candidate.sourceId, ref: candidate.ref, title: candidate.title, kind: candidate.kind };
		this.#update(id, { step: 'downloading', progress: 0, source });

		let raw: RawAudio;
		try {
			const fetchVideo = video && candidate.kind === 'music-video';
			const yt = found.source as Partial<YouTubeSource>;
			raw = yt.fetchWithProgress
				? await yt.fetchWithProgress(candidate, { video: fetchVideo }, (progress) => this.#update(id, { progress }))
				: await found.source.fetch(candidate, { video: fetchVideo });
		} catch (error) {
			return this.#fail(song, classifyToolFailure('yt-dlp', 1, fullText(error)), `Download failed: ${message(error)}`);
		}

		if (!this.#o.settings().separation) {
			// Vocal removal is off: the stage plays the recording as it is, one track.
			const url = this.#o.downloadUrl(raw.path);
			if (!url) return this.#fail(song, 'unknown', `Vocal removal is off and the download cannot be served: ${raw.path}`);
			const loudness = await this.#measure(id, () => this.#o.loudness?.ofFile(raw.path));
			this.#update(id, {
				loudness,
				step: 'ready',
				progress: null,
				secondsLeft: null,
				playable: true,
				audio: { stems: { [ORIGINAL_STEM]: url } },
				seconds: candidate.duration,
				warnings: ['original-vocals']
			});
			this.#o.onPlayable?.(id, candidate.duration);
			return;
		}

		// Separation reports no percentage, so progress is estimated from this computer's speed.
		const started = this.#now;
		const tick = setInterval(() => {
			const estimate = separationEstimate(candidate.duration, (this.#now - started) / 1000, this.#speed ?? undefined);
			this.#update(id, estimate);
		}, 2000);
		this.#update(id, { step: 'separating', ...separationEstimate(candidate.duration, 0, this.#speed ?? undefined) });
		let pkg: StemPackage;
		try {
			pkg = await this.#o.separator.package(raw);
		} catch (error) {
			return this.#fail(song, classifyToolFailure('processor', 1, fullText(error)), `Separation failed: ${message(error)}`);
		} finally {
			clearInterval(tick);
		}
		// Only this computer's own runs teach it how fast it is; a rented GPU's would mislead.
		if (!pkg.backend.startsWith('remote:')) {
			this.#speed = updateSpeed(this.#speed, pkg.seconds, pkg.seconds_taken);
			this.#saveSpeed();
		}

		// The stems hold everything the song needs now; the download is only needed again for a
		// fresh split, which downloads it again (storage setting, on by default).
		if (this.#o.dropDownload?.()) {
			try {
				rmSync(raw.path, { force: true });
			} catch (error) {
				this.#o.log?.('could not delete the download after splitting', { path: raw.path, error: String(error) });
			}
		}

		const pointer: PackagePointer = {
			songId: id,
			sha256: pkg.input_sha256,
			model: pkg.model,
			seconds: pkg.seconds,
			source,
			videoPath: raw.videoPath,
			preparedAt: this.#now
		};
		this.#savePointer(id, pointer);
		// Measured before the song is playable, so it starts at its even level. Takes seconds.
		const loudness = await this.#measure(id, () => this.#o.loudness?.ofPackage(this.#packageDir(pointer)));
		this.#update(id, {
			loudness,
			step: 'melody',
			progress: null,
			secondsLeft: null,
			playable: true,
			audio: songAudioFromPackage(pkg, stemPath),
			seconds: pkg.seconds
		});
		this.#o.onPlayable?.(id, pkg.seconds);
		this.#extrasDue.add(id);
	}

	/** Beats, then melody, then lyrics, then stem loudness. Each may fail without stopping the song. */
	async #extras(song: Song): Promise<void> {
		const id = song.id;
		this.#extrasDue.delete(id);
		const pointer = this.#loadPointer(id);
		if (!pointer) return;
		const dir = this.#packageDir(pointer);
		const warnings: PrepWarning[] = [];
		const settings = this.#o.settings();
		if (this.#o.loudness && !this.#statuses.get(id)?.loudness) {
			const loudness = await this.#measure(id, () => this.#o.loudness?.ofPackage(dir));
			if (loudness) this.#update(id, { loudness });
		}
		// First, and quick (seconds), so skips on the song on stage land on bar lines soon.
		if (this.#o.beats && settings.beats && !existsSync(join(dir, 'beats.json'))) {
			try {
				await this.#o.beats(dir);
			} catch (error) {
				warnings.push('no-beats');
				this.#o.log?.('beats failed', { song: id, error: message(error) });
			}
		}
		if (this.#o.melody && settings.melody && !existsSync(join(dir, 'melody.json'))) {
			this.#update(id, { step: 'melody', progress: null, secondsLeft: null });
			try {
				await this.#o.melody.melodyFor(dir);
			} catch (error) {
				warnings.push('no-melody');
				this.#o.log?.('melody failed', { song: id, error: message(error) });
			}
		}
		// No file check here: lyricsFor reuses lyrics.json itself unless the aligner model changed.
		if (this.#o.lyrics && settings.lyrics) {
			this.#update(id, { step: 'lyrics', progress: null, secondsLeft: null });
			try {
				const lyrics = await this.#o.lyrics(song, dir);
				if (lyrics === null) warnings.push('no-lyrics');
			} catch (error) {
				warnings.push('no-timed-lyrics');
				this.#o.log?.('lyrics failed', { song: id, error: message(error) });
			}
		}
		// Quick (a second or two), so it has no step of its own on the status card.
		if (this.#o.envelopes && settings.visuals && !existsSync(join(dir, 'envelopes.json'))) {
			try {
				await this.#o.envelopes(dir);
			} catch (error) {
				warnings.push('no-visuals');
				this.#o.log?.('envelopes failed', { song: id, error: message(error) });
			}
		}
		this.#update(id, { step: 'ready', progress: null, secondsLeft: null, warnings: warnings.length ? warnings : undefined });
	}

	/** Runs a loudness measurement; a failure is logged and the song plays at its own level. */
	async #measure(songId: string, run: () => Promise<Loudness> | undefined): Promise<Loudness | undefined> {
		try {
			return (await run()) ?? undefined;
		} catch (error) {
			this.#o.log?.('loudness failed', { song: songId, error: message(error) });
			return undefined;
		}
	}

	#fail(song: Song, problem: ProblemCode, detail: string): void {
		this.#o.log?.('prep failed', { song: song.id, problem, detail });
		this.#update(song.id, { step: 'failed', progress: null, secondsLeft: null, playable: false, problem });
		this.#o.onFailed?.(song, problem, detail);
	}

	#update(songId: string, change: Partial<PrepStatus>): void {
		const current = this.#statuses.get(songId) ?? waiting(songId, this.#now);
		this.#set({ ...current, ...change, songId, updatedAt: this.#now });
	}

	#set(prep: PrepStatus): void {
		this.#statuses.set(prep.songId, prep);
		this.#changed();
	}

	#changed(): void {
		this.#o.onChange(this.all());
	}

	#pointerFile(songId: string): string {
		return join(this.#o.dataDir, 'songs', songFolder(songId), 'package.json');
	}

	#packageDir(pointer: Pick<PackagePointer, 'sha256' | 'model'>): string {
		return join(this.#o.stemsDir, pointer.sha256, pointer.model);
	}

	#loadPointer(songId: string): PackagePointer | null {
		try {
			const pointer = JSON.parse(readFileSync(this.#pointerFile(songId), 'utf8')) as PackagePointer;
			if (!/^[0-9a-f]{64}$/.test(pointer.sha256) || !/^[a-z0-9-]+$/.test(pointer.model)) return null;
			// A package whose stems storage cleared (box/storage.ts) is not ready: its small files
			// stay for when the song is prepared again.
			const dir = this.#packageDir(pointer);
			const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as StemPackage;
			return Object.values(pkg.stems).every((file) => existsSync(join(dir, file))) ? pointer : null;
		} catch {
			return null;
		}
	}

	#savePointer(songId: string, pointer: PackagePointer): void {
		const file = this.#pointerFile(songId);
		mkdirSync(join(file, '..'), { recursive: true });
		writeFileSync(file, JSON.stringify(pointer, null, '\t'));
	}

	/** A status for a song prepared on an earlier night, read from its package. */
	#fromPointer(songId: string, pointer: PackagePointer): PrepStatus | null {
		const dir = this.#packageDir(pointer);
		let pkg: StemPackage;
		try {
			pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as StemPackage;
		} catch {
			return null;
		}
		if (!Object.values(pkg.stems).every((file) => existsSync(join(dir, file)))) return null;
		const settings = this.#o.settings();
		const loudness = readLoudnessSync(dir);
		const done =
			(!this.#o.loudness || loudness !== undefined) &&
			(!this.#o.beats || !settings.beats || existsSync(join(dir, 'beats.json'))) &&
			(!this.#o.melody || !settings.melody || existsSync(join(dir, 'melody.json'))) &&
			(!this.#o.lyrics || !settings.lyrics || existsSync(join(dir, 'lyrics.json')));
		return {
			...waiting(songId, this.#now),
			step: done ? 'ready' : 'melody',
			playable: true,
			audio: songAudioFromPackage(pkg, stemPath),
			seconds: pkg.seconds,
			source: pointer.source,
			loudness
		};
	}

	/**
	 * A first guess at this computer's separation speed (seconds of work per second of song) from
	 * the Device check, used only until a real song has been separated here.
	 */
	seedSpeed(factor: number): void {
		if (this.#speed !== null || !(factor > 0) || !Number.isFinite(factor)) return;
		this.#speed = factor;
		this.#saveSpeed();
	}

	#speedFile(): string {
		return join(this.#o.dataDir, 'prep-speed.json');
	}

	#readSpeed(): number | null {
		try {
			const value = JSON.parse(readFileSync(this.#speedFile(), 'utf8')).separation;
			return typeof value === 'number' && value > 0 ? value : null;
		} catch {
			return null;
		}
	}

	#saveSpeed(): void {
		try {
			mkdirSync(this.#o.dataDir, { recursive: true });
			writeFileSync(this.#speedFile(), JSON.stringify({ separation: this.#speed }));
		} catch {
			// Only an estimate; losing it is harmless.
		}
	}
}

function message(error: unknown): string {
	const text = error instanceof Error ? error.message : String(error);
	// The host's log and diagnostics keep this; the first line of a tool's output, not a page of it.
	return text.split('\n')[0].slice(0, 300);
}

/** A package's stored loudness.json, or undefined when it has none or cannot be read. */
function readLoudnessSync(dir: string): Loudness | undefined {
	try {
		return parseLoudness(JSON.parse(readFileSync(join(dir, 'loudness.json'), 'utf8'))) ?? undefined;
	} catch {
		return undefined;
	}
}

/** All of an error's text, for telling which problem it is (classifyToolFailure reads the end). */
function fullText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
