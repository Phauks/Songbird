/**
 * Gets queued songs ready to sing on the rented GPU worker (Trevor, 2026-12-04: "we have moved to
 * total rental"; nothing is prepared on this computer):
 *
 *   find the recording (the worker's YouTube search, chosen by audio-match.ts)
 *   -> send the song to the worker's /jobs (download, stems, Opus, loudness, words, beats, melody)
 *   -> save each file here as it is ready: stems and loudness first, so the song can play, then
 *      the rest -> tell the worker to forget the song.
 *
 * Several songs are on the worker at once, tonight's queue first (src/lib/core/prep/gpu-jobs.ts).
 * A machine that stops answering, stalls, or that YouTube refuses is swapped for a fresh one
 * (box/rented-gpu.ts `replace`), and its songs are sent again.
 *
 * Package pointer: DATA_DIR/songs/<songFolder(song id)>/package.json holds {sha256, model} and
 * the source, so the melody, lyrics and facts code can find a song's files
 * (<stems cache>/<sha256>/<model>/). In video mode the music video is saved last, as
 * DOWNLOADS/<video id>.video.mp4, and the pointer names it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findOriginal } from '../src/lib/core/songs/audio-match.ts';
import type { AudioCandidate, AudioSource } from '../src/lib/core/ports.ts';
import type { ProblemCode } from '../src/lib/core/errors/problems.ts';
import { parseLoudness, type Loudness } from '../src/lib/core/sound/sound.ts';
import {
	noMatchProblem,
	noMatchReason,
	ORIGINAL_STEM,
	type PrepSettings,
	waiting,
	youtubeCandidates,
	type SongPrep as PrepStatus,
	type YouTubeFound
} from '../src/lib/core/prep/prep.ts';
import {
	BACKGROUND_PRIORITY,
	isServedFile,
	jobIdFor,
	jobMotion,
	jobProblem,
	jobSpecFor,
	jobWarnings,
	jobWorking,
	STALL_MS,
	stepFromJob,
	type WorkerJob
} from '../src/lib/core/prep/gpu-jobs.ts';
import { songAudioFromPackage, stemPath, syncProblems, type StemPackage } from '../src/lib/core/prep/separation.ts';
import type { Song } from '../src/lib/core/songs/songs.ts';
import { songFolder } from './song-packages.ts';
import { WorkerError, type WorkerClient } from './gpu-link.ts';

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

/** The worker to use for tonight's songs, or why there is none. */
export type WorkerRoute = { place: 'rented'; client: WorkerClient; machine: string } | { place: 'none'; why: string };

/** What song prep needs from the rented GPU (box/rented-gpu.ts), so it never sees a provider. */
export interface GpuWorkers {
	/** The worker for tonight's songs. Starts a machine when none is running and waits for it. */
	worker(): Promise<WorkerRoute>;
	/** Songs are on the machine, or none are left (the machine's idle clock). */
	busy(active: boolean): void;
	/** A song came back; its data counts toward tonight's cost. */
	songDone(seconds: number): void;
	/** Delete this machine and skip its host for a while; the next `worker()` rents another. */
	replace(machine: string, why: string): Promise<void>;
}

export interface PrepOptions {
	dataDir: string;
	stemsDir: string;
	/** Where originals are kept for songs played with vocal removal off: <downloadsDir>/<video id>.m4a. */
	downloadsDir: string;
	gpu: GpuWorkers;
	/** Which processing steps run, read when each song is sent. */
	settings: () => PrepSettings;
	/** True when the stage shows music videos (the room's display settings), read when each song is found. */
	videoMode?: () => boolean;
	/** Stem bitrate in kbps (64, 96, 128 or 160); default 128. */
	kbps?: () => number;
	/** URL path the stage fetches a downloaded original from, for songs played unseparated. */
	downloadUrl: (path: string) => string | null;
	/** Called whenever any song's status changes. */
	onChange: (songs: PrepStatus[]) => void;
	/**
	 * Called when a song cannot be made ready, with a problem code and the worker's own words, so
	 * the room server can report it in the shared error model (src/lib/core/errors/problems.ts).
	 */
	onFailed?: (song: Song, code: ProblemCode, detail: string) => void;
	/** Called once a song can play, with its real length. */
	onPlayable?: (songId: string, seconds: number) => void;
	now?: () => number;
	log?: (message: string, detail?: unknown) => void;
	/** Seconds the worker may hold a status request open (tests make it short). */
	pollSeconds?: number;
	/** How long to wait after the link fails before trying again (tests make it short). */
	retryMs?: number;
}

/** One song while the worker has it. */
interface Flight {
	song: Song;
	jobId: string;
	candidate?: AudioCandidate;
	source?: PrepStatus['source'];
	/** The machine the job was sent to; a different one means it is sent again. */
	machine?: string;
	priority?: number;
	/** Files saved here already. */
	saved: Set<string>;
	pkg?: StemPackage;
	dir?: string;
	/** For spotting a stuck machine. */
	motion?: string;
	movedAt: number;
	/** Machines swapped because YouTube refused this song; one swap, then it fails. */
	refusals: number;
	/** The music video is asked for (video mode, and the match is a music video). */
	video?: boolean;
	/** The music video is being saved, on the side so other songs keep moving; then how it ended. */
	videoSave?: 'saving' | 'saved' | 'failed';
}

/** A music video download may take this long (our own choice: 60 MB at 2 Mbps is 4 minutes). */
const VIDEO_TIMEOUT_MS = 10 * 60_000;

/** Link failures in a row before the machine is swapped (our own choice). */
const LINK_FAILURES_TO_SWAP = 3;

/** A worker search as an AudioSource, so the matching rules stay in audio-match.ts. */
class WorkerSearch implements AudioSource {
	readonly id = 'youtube';
	constructor(
		private readonly client: WorkerClient,
		private readonly video: boolean
	) {}
	async find(song: Song): Promise<AudioCandidate[]> {
		const { found } = await this.client.search(song.title, song.artist, this.video);
		return youtubeCandidates(found as YouTubeFound[]);
	}
	fetch(): never {
		throw new Error('the worker downloads songs itself');
	}
}

export class SongPrep {
	readonly #o: PrepOptions;
	readonly #statuses = new Map<string, PrepStatus>();
	#tonight: Song[] = [];
	#background: Song[] = [];
	/** Songs the worker has, by job id. */
	readonly #flights = new Map<string, Flight>();
	#running = false;
	#version: number | undefined;
	#machine: string | null = null;
	#linkFailures = 0;

	constructor(options: PrepOptions) {
		this.#o = options;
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

	/** Songs being worked on now, so storage never clears their files mid-job. */
	get working(): string[] {
		return [...this.#flights.values()].map((f) => f.song.id);
	}

	/**
	 * Forgets songs whose files storage just cleared, so they are prepared again if they come
	 * back. Tonight's songs are never cleared, so this never touches them.
	 */
	forget(songIds: Iterable<string>): void {
		let changed = false;
		const working = new Set(this.working);
		for (const id of songIds) {
			if (working.has(id)) continue;
			changed = this.#statuses.delete(id) || changed;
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

	/**
	 * The host's "song isn't loading": give up on the current machine and send its songs to a
	 * fresh one (Trevor, 2026-12-04). Answers false when no machine has songs.
	 */
	async swapMachine(why = 'the host asked for another machine'): Promise<boolean> {
		const machine = this.#machine;
		if (!machine || !this.#flights.size) return false;
		await this.#swap(machine, why);
		return true;
	}

	/** First sight of a song: a finished package on disk makes it playable straight away. */
	#adopt(song: Song): void {
		if (this.#statuses.has(song.id)) return;
		const pointer = this.#loadPointer(song.id);
		const prep = pointer ? this.#fromPointer(song.id, pointer) : null;
		if (pointer && prep) {
			this.#statuses.set(song.id, prep);
			this.#changed();
			this.#o.onPlayable?.(song.id, pointer.seconds);
			return;
		}
		this.#statuses.set(song.id, waiting(song.id, this.#now));
		this.#changed();
	}

	/**
	 * Songs to send or follow, best first: tonight's queue, then favorites made ready ahead (only
	 * while nothing for tonight is still getting ready), then songs already on the machine that left
	 * the queue, which are finished anyway so they are ready if they come back.
	 */
	#wanted(): { song: Song; priority: number }[] {
		const out: { song: Song; priority: number }[] = [];
		const seen = new Set<string>();
		const add = (song: Song, priority: number) => {
			if (seen.has(song.id)) return;
			const step = this.#statuses.get(song.id)?.step;
			if (step !== 'waiting' && !this.#flights.has(jobIdFor(song.id))) return;
			seen.add(song.id);
			out.push({ song, priority });
		};
		this.#tonight.forEach((song, i) => add(song, i));
		const tonightBusy = this.#tonight.some((song) => {
			const prep = this.#statuses.get(song.id);
			return !prep || (!prep.playable && prep.step !== 'failed');
		});
		this.#background.forEach((song, i) => {
			if (!tonightBusy || this.#flights.has(jobIdFor(song.id))) add(song, BACKGROUND_PRIORITY + i);
		});
		for (const flight of this.#flights.values()) add(flight.song, 2 * BACKGROUND_PRIORITY);
		return out;
	}

	#pump(): void {
		if (this.#running || !this.#wanted().length) return;
		this.#running = true;
		void this.#run()
			.catch((error) => this.#o.log?.('song prep stopped', { error: String(error) }))
			.finally(() => {
				this.#running = false;
				this.#o.gpu.busy(false);
				if (this.#wanted().length) setTimeout(() => this.#pump(), this.#o.retryMs ?? 5000);
			});
	}

	/** Follows the worker until no song is left to send or fetch. */
	async #run(): Promise<void> {
		for (;;) {
			const wanted = this.#wanted();
			if (!wanted.length) return;
			const route = await this.#o.gpu.worker();
			if (route.place === 'none') {
				for (const { song } of wanted)
					this.#fail(song, 'separator-missing', `No rented GPU machine can be had (${route.why}); songs are only prepared on one.`);
				this.#flights.clear();
				return;
			}
			if (route.machine !== this.#machine) {
				this.#machine = route.machine;
				this.#version = undefined;
			}
			this.#o.gpu.busy(true);
			try {
				await this.#send(route.client, route.machine, wanted);
				const board = await route.client.jobs(this.#version, this.#o.pollSeconds ?? 5);
				this.#version = board.version;
				await this.#follow(route.client, route.machine, board.jobs);
				this.#linkFailures = 0;
			} catch (error) {
				// An answer from the worker is the song's problem; no answer is the machine's.
				if (error instanceof WorkerError && error.status !== null) {
					this.#o.log?.('the worker refused a request', { error: error.message });
					await sleep(this.#o.retryMs ?? 5000);
					continue;
				}
				this.#linkFailures++;
				this.#o.log?.('the worker did not answer', { error: String(error), times: this.#linkFailures });
				if (this.#linkFailures >= LINK_FAILURES_TO_SWAP) await this.#swap(route.machine, `stopped answering: ${String(error).slice(0, 120)}`);
				else await sleep(this.#o.retryMs ?? 5000);
			}
		}
	}

	/** Find and send every wanted song the worker does not have yet; update priorities. */
	async #send(client: WorkerClient, machine: string, wanted: { song: Song; priority: number }[]): Promise<void> {
		for (const { song, priority } of wanted) {
			const jobId = jobIdFor(song.id);
			let flight = this.#flights.get(jobId);
			if (!flight) {
				flight = { song, jobId, saved: new Set(), movedAt: this.#now, refusals: 0 };
				this.#flights.set(jobId, flight);
			}
			if (!flight.candidate) {
				this.#update(song.id, { step: 'finding', progress: null, secondsLeft: null });
				const videoMode = this.#o.videoMode?.() ?? false;
				const found = await findOriginal(song, [new WorkerSearch(client, videoMode)], videoMode ? 'video' : 'audio');
				if (!found.source) {
					this.#flights.delete(jobId);
					this.#fail(song, noMatchProblem(found.rejected, found.errors), noMatchReason(found.rejected, found.errors));
					continue;
				}
				const { candidate } = found.match;
				flight.candidate = candidate;
				// The audio and the video come from one upload, so they share a timeline.
				flight.video = videoMode && candidate.kind === 'music-video';
				flight.source = { sourceId: candidate.sourceId, ref: candidate.ref, title: candidate.title, kind: candidate.kind };
				this.#update(song.id, { step: 'downloading', progress: 0, source: flight.source });
			}
			if (flight.machine === machine && flight.priority === priority) continue;
			const spec = jobSpecFor(song, flight.candidate.ref, priority, this.#o.settings(), { kbps: this.#o.kbps?.(), video: flight.video });
			await client.submit(spec);
			if (flight.machine !== machine) flight.movedAt = this.#now;
			flight.machine = machine;
			flight.priority = priority;
		}
	}

	/** Read the worker's board: update each song, save its files, finish or fail it. */
	async #follow(client: WorkerClient, machine: string, jobs: WorkerJob[]): Promise<void> {
		const onBoard = new Set(jobs.map((j) => j.id));
		// A job the machine lost (it restarted) is sent again.
		for (const flight of this.#flights.values()) if (flight.machine === machine && !onBoard.has(flight.jobId)) flight.machine = undefined;
		for (const job of jobs) {
			const flight = this.#flights.get(job.id);
			if (!flight) {
				// Not ours any more (failed here, or left from before a restart): free the machine.
				await client.remove(job.id).catch(() => undefined);
				continue;
			}
			const motion = jobMotion(job);
			if (motion !== flight.motion) {
				flight.motion = motion;
				flight.movedAt = this.#now;
			} else if (jobWorking(job) && this.#now - flight.movedAt > STALL_MS) {
				return this.#swap(machine, `a song made no progress for ${Math.round(STALL_MS / 60_000)} min`);
			}
			if (job.phase === 'failed') {
				await client.remove(job.id).catch(() => undefined);
				const problem = jobProblem(job);
				if (problem === 'youtube-blocked' && flight.refusals === 0) {
					// YouTube refuses some machines' addresses; another machine usually gets the song.
					flight.refusals++;
					return this.#swap(machine, 'YouTube refused a song');
				}
				this.#flights.delete(job.id);
				this.#fail(flight.song, problem, job.error ?? 'The worker could not prepare the song');
				continue;
			}
			const id = flight.song.id;
			if (!this.#statuses.get(id)?.playable && !job.playable) this.#update(id, stepFromJob(job));
			if (job.playable && !this.#statuses.get(id)?.playable) await this.#makePlayable(client, flight, job);
			if (flight.dir) await this.#saveExtras(client, flight, job);
			if (job.files['video.mp4'] !== undefined && this.#statuses.get(id)?.playable && !flight.videoSave) {
				flight.videoSave = 'saving';
				void this.#saveVideo(client, flight, job).then(
					() => (flight.videoSave = 'saved'),
					(error) => {
						flight.videoSave = 'failed';
						this.#o.log?.('the music video could not be saved', { song: id, error: String(error) });
					}
				);
			}
			// The worker keeps the song until its video is saved here.
			if (job.phase === 'done' && flight.videoSave !== 'saving') await this.#finish(client, flight, job);
			else if (this.#statuses.get(id)?.playable) this.#update(id, stepFromJob(job));
		}
	}

	/** Save the stems (or the original) and loudness; the song can play from here. */
	async #makePlayable(client: WorkerClient, flight: Flight, job: WorkerJob): Promise<void> {
		const id = flight.song.id;
		const seconds = job.seconds ?? flight.candidate?.duration ?? flight.song.duration;
		if (job.files['original.m4a'] !== undefined) {
			// Vocal removal is off: the stage plays the recording as it is, one track.
			const path = join(this.#o.downloadsDir, `${job.youtube}.m4a`);
			mkdirSync(this.#o.downloadsDir, { recursive: true });
			await client.download(job.id, 'original.m4a', path);
			flight.saved.add('original.m4a');
			const url = this.#o.downloadUrl(path);
			if (!url) return this.#drop(client, flight, 'unknown', `The original cannot be served: ${path}`);
			const loudness = job.files['loudness.json'] !== undefined ? await this.#fetchLoudness(client, job, `${path}.loudness.json`) : undefined;
			this.#update(id, { loudness, playable: true, audio: { stems: { [ORIGINAL_STEM]: url } }, seconds, warnings: ['original-vocals'] });
			this.#o.onPlayable?.(id, seconds);
			return;
		}
		let pkg: StemPackage;
		try {
			pkg = await this.#fetchPackage(client, job);
		} catch (error) {
			if (!(error instanceof BadPackage)) throw error;
			// A package this computer will not use is the song's problem; another machine sends the same.
			return this.#drop(client, flight, 'separation-failed', error.message);
		}
		const problems = syncProblems(pkg);
		if (problems.length) return this.#drop(client, flight, 'separation-failed', `stems would drift: ${problems.join('; ')}`);
		const dir = join(this.#o.stemsDir, pkg.input_sha256, pkg.model);
		mkdirSync(dir, { recursive: true });
		await Promise.all(
			Object.values(pkg.stems).map(async (file) => {
				await client.download(job.id, file, join(dir, file));
				flight.saved.add(file);
			})
		);
		writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, '\t'));
		flight.pkg = pkg;
		flight.dir = dir;
		const loudness = job.files['loudness.json'] !== undefined ? await this.#fetchLoudness(client, job, join(dir, 'loudness.json')) : undefined;
		flight.saved.add('loudness.json');
		this.#savePointer(id, { songId: id, sha256: pkg.input_sha256, model: pkg.model, seconds: pkg.seconds, source: flight.source, preparedAt: this.#now });
		this.#update(id, { loudness, playable: true, audio: songAudioFromPackage(pkg, stemPath), seconds: pkg.seconds });
		this.#o.onPlayable?.(id, pkg.seconds);
	}

	async #fetchPackage(client: WorkerClient, job: WorkerJob): Promise<StemPackage> {
		const tmp = join(this.#o.stemsDir, `.${job.id}.package.json`);
		mkdirSync(this.#o.stemsDir, { recursive: true });
		await client.download(job.id, 'package.json', tmp);
		let pkg: StemPackage;
		try {
			pkg = JSON.parse(await readFile(tmp, 'utf8')) as StemPackage;
		} catch {
			throw new BadPackage('the worker sent a package that is not JSON');
		}
		if (!/^[0-9a-f]{64}$/.test(pkg?.input_sha256) || !/^[a-z0-9-]+$/.test(pkg?.model) || typeof pkg.stems !== 'object' || !pkg.stems)
			throw new BadPackage('the worker sent a package with a bad hash, model or stem list');
		for (const file of Object.values(pkg.stems)) if (!isServedFile(file)) throw new BadPackage(`the worker named a stem file ${JSON.stringify(file)}`);
		return pkg;
	}

	async #fetchLoudness(client: WorkerClient, job: WorkerJob, out: string): Promise<Loudness | undefined> {
		try {
			await client.download(job.id, 'loudness.json', out);
			return parseLoudness(JSON.parse(await readFile(out, 'utf8'))) ?? undefined;
		} catch (error) {
			this.#o.log?.('loudness could not be read', { job: job.id, error: String(error) });
			return undefined;
		}
	}

	/** Save the words, beats, melody and visuals as they are ready. */
	async #saveExtras(client: WorkerClient, flight: Flight, job: WorkerJob): Promise<void> {
		for (const name of Object.keys(job.files)) {
			if (flight.saved.has(name) || !isServedFile(name) || name === 'package.json' || name === 'original.m4a' || name === 'video.mp4') continue;
			await client.download(job.id, name, join(flight.dir!, name));
			flight.saved.add(name);
		}
	}

	/** Save the music video next to the downloads and let the stage play it. */
	async #saveVideo(client: WorkerClient, flight: Flight, job: WorkerJob): Promise<void> {
		const path = join(this.#o.downloadsDir, `${job.youtube}.video.mp4`);
		mkdirSync(this.#o.downloadsDir, { recursive: true });
		await client.download(job.id, 'video.mp4', path, VIDEO_TIMEOUT_MS);
		flight.saved.add('video.mp4');
		const url = this.#o.downloadUrl(path);
		if (!url) return;
		const id = flight.song.id;
		const audio = this.#statuses.get(id)?.audio;
		if (audio) this.#update(id, { audio: { ...audio, video: url } });
		const pointer = this.#readPointer(id);
		if (pointer) this.#savePointer(id, { ...pointer, videoPath: path });
	}

	async #finish(client: WorkerClient, flight: Flight, job: WorkerJob): Promise<void> {
		const id = flight.song.id;
		this.#flights.delete(job.id);
		await client.remove(job.id).catch((error) => this.#o.log?.('the worker kept a finished song', { error: String(error) }));
		const warnings = jobWarnings(job);
		if (flight.videoSave === 'failed' && !warnings.includes('no-video')) warnings.push('no-video');
		if (this.#statuses.get(id)?.warnings?.includes('original-vocals')) warnings.unshift('original-vocals');
		this.#update(id, { step: 'ready', progress: null, secondsLeft: null, warnings: warnings.length ? warnings : undefined });
		for (const [task, why] of Object.entries(job.failed)) this.#o.log?.(`${task} failed on the worker`, { song: id, why });
		this.#o.gpu.songDone(job.seconds ?? flight.song.duration);
	}

	/** Swap the machine; every song it had is sent to the next one. */
	async #swap(machine: string, why: string): Promise<void> {
		this.#o.log?.('swapping the GPU machine', { why });
		this.#linkFailures = 0;
		for (const flight of this.#flights.values()) {
			flight.machine = undefined;
			flight.motion = undefined;
			if (flight.videoSave === 'failed') flight.videoSave = undefined;
			if (!this.#statuses.get(flight.song.id)?.playable) {
				flight.saved.clear();
				this.#update(flight.song.id, { step: 'downloading', progress: 0, secondsLeft: null });
			}
		}
		this.#machine = null;
		this.#version = undefined;
		await this.#o.gpu.replace(machine, why);
	}

	/** Give up on a song the worker has: free the machine and report why. */
	async #drop(client: WorkerClient, flight: Flight, problem: ProblemCode, detail: string): Promise<void> {
		this.#flights.delete(flight.jobId);
		await client.remove(flight.jobId).catch(() => undefined);
		this.#fail(flight.song, problem, detail);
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

	/** The pointer as saved, whether or not its stems are still there. */
	#readPointer(songId: string): PackagePointer | null {
		try {
			return JSON.parse(readFileSync(this.#pointerFile(songId), 'utf8')) as PackagePointer;
		} catch {
			return null;
		}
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
		const audio = songAudioFromPackage(pkg, stemPath);
		// The music video, when one was saved and storage has not cleared it.
		const video = pointer.videoPath && existsSync(pointer.videoPath) ? this.#o.downloadUrl(pointer.videoPath) : null;
		if (video) audio.video = video;
		return {
			...waiting(songId, this.#now),
			step: 'ready',
			playable: true,
			audio,
			seconds: pkg.seconds,
			source: pointer.source,
			loudness: readLoudnessSync(dir)
		};
	}
}

/** The worker sent a package this computer will not use. */
class BadPackage extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A package's stored loudness.json, or undefined when it has none or cannot be read. */
function readLoudnessSync(dir: string): Loudness | undefined {
	try {
		return parseLoudness(JSON.parse(readFileSync(join(dir, 'loudness.json'), 'utf8'))) ?? undefined;
	} catch {
		return undefined;
	}
}
