/**
 * Gets tonight's queued songs ready to sing on the rented GPU worker, from the night's room
 * (plan step 4, https://claude.ai/artifact/2ERg9XPKdT5xdcpAhNU27r). The steps, in the room's
 * Durable Object:
 *
 *   find the recording (the relay's YouTube search, then the worker's; chosen by audio-match.ts)
 *   -> send the song to the worker's /jobs (download, stems, Opus, loudness, words, beats, melody)
 *   -> keep each file in the room as it is ready (src/song-files.ts): stems and loudness first, so
 *      the song can play, then the rest -> tell the worker to forget the song.
 *
 * Several songs are on the worker at once, tonight's queue first (src/lib/core/prep/gpu-jobs.ts).
 * A machine that stops answering, stalls, or that YouTube refuses is swapped for a fresh one
 * (src/machines.ts `replace`), and its songs are sent again.
 *
 * Files last for the night only: the room deletes all of its storage when the night ends, so each
 * night prepares its songs afresh. Each song's status and what is known about it on the worker
 * are kept in the room's storage, so a room that wakes after its object was moved carries on.
 */
import { findOriginal } from '../../src/lib/core/songs/audio-match.ts';
import { MAX_OTHER_UPLOADS, otherRecordings, pickedCandidate, type Recording } from '../../src/lib/core/prep/recording.ts';
import type { AudioCandidate, AudioSource, UploadSearch } from '../../src/lib/core/ports.ts';
import { searchInOrder } from '../../src/lib/core/prep/youtube-search.ts';
import { MachineSearch } from './youtube-search.ts';
import type { ProblemCode } from '../../src/lib/core/errors/problems.ts';
import { parseLoudness, type Loudness } from '../../src/lib/core/sound/sound.ts';
import {
	noMatchProblem,
	noMatchReason,
	readyToSing,
	waiting,
	youtubeCandidates,
	type SongPrep as PrepStatus
} from '../../src/lib/core/prep/prep.ts';
import {
	BACKGROUND_PRIORITY,
	isServedFile,
	jobIdFor,
	jobMotion,
	jobProblem,
	jobSpecFor,
	jobWarnings,
	jobWorking,
	lyricsPending,
	STALL_MS,
	stepFromJob,
	type WorkerJob
} from '../../src/lib/core/prep/gpu-jobs.ts';
import { stepStarts } from '../../src/lib/core/prep/prep-track.ts';
import { songAudioFromPackage, stemPath, syncProblems, type StemPackage } from '../../src/lib/core/prep/separation.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { DEFAULT_STORAGE_SETTINGS, songsToClear, type StoredSong } from '../../src/lib/core/prep/storage.ts';
import { WorkerError, type WorkerApi } from './machine-link.ts';
import type { WorkerRoute } from './machines.ts';
import { HELD_ROUTE } from '../../src/lib/core/prep/rented-gpu.ts';
import type { SwapReason, WorkActivity } from '../../src/lib/core/prep/rental-log.ts';
import type { SeparationModel } from '../../src/lib/core/prep/separation-model.ts';
import { storedPathFor, type SongFiles } from './song-files.ts';

/** What song prep needs from tonight's machines (src/machines.ts), so it never sees a provider. */
export interface PrepMachines {
	worker(): Promise<WorkerRoute>;
	busy(active: boolean): Promise<void>;
	songDone(seconds: number): Promise<void>;
	replace(machine: string, why: string): Promise<void>;
	/** A new song came: a machine the host stopped may start again (machines.ts MachinesStored.held). */
	release?(): Promise<void>;
	/** A line for the host's console: what the machine does with the songs. */
	activity?(event: WorkActivity): Promise<void>;
}

export interface PrepOptions {
	storage: { get<T>(key: string): Promise<T | undefined>; put<T>(key: string, value: T): Promise<void> };
	files: SongFiles;
	machines: PrepMachines;
	/** True when the stage shows music videos (the room's display settings). */
	videoMode: () => boolean;
	/** The host's Separation model (src/lib/core/prep/separation-model.ts); the worker's default when left out. */
	separationModel?: () => SeparationModel;
	/** The recording the host picked for a song in an earlier room (src/host.ts), or null. */
	picked?: (song: Song) => Promise<Recording | null>;
	/**
	 * The relay's own YouTube search (src/youtube-search.ts), asked before the machine's. A song
	 * it finds no fitting upload for, or cannot search for, is searched on the machine as before.
	 */
	search?: UploadSearch;
	/** Called whenever any song's status changes. */
	onChange: (songs: PrepStatus[]) => void;
	/**
	 * A song cannot be made ready: a problem code, the worker's own words, and for
	 * `separator-missing` the rented GPU's reason (`GpuProblem`), which the host screen words.
	 */
	onFailed?: (song: Song, code: ProblemCode, detail: string, cause?: string) => void;
	/** A song can play, with its real length. */
	onPlayable?: (songId: string, seconds: number) => void;
	now?: () => number;
	log?: (message: string, detail?: unknown) => void;
	/** Seconds the worker may hold a status request open (tests make it short). */
	pollSeconds?: number;
	/** How long to wait after the link fails before trying again (tests make it short). */
	retryMs?: number;
}

/** One song while the worker has it. Kept in storage, so it outlives the object's sleep. */
interface Flight {
	song: Song;
	jobId: string;
	candidate?: AudioCandidate;
	source?: PrepStatus['source'];
	/** The machine the job was sent to; a different one means it is sent again. */
	machine?: string;
	priority?: number;
	/** Files kept here already. */
	saved: string[];
	/** Where its package's files are kept: stems/<sha256>/<model>. */
	dir?: string;
	/** For spotting a stuck machine. */
	motion?: string;
	movedAt: number;
	/** Machines swapped because YouTube refused this song; one swap, then it fails. */
	refusals: number;
	/** Machines swapped because this song made no progress; one swap, then it fails. */
	stalls?: number;
	/** The music video is asked for (video mode, and the match is a music video). */
	video?: boolean;
	/** The music video is being kept, on the side so other songs keep moving; then how it ended. */
	videoSave?: 'saving' | 'saved' | 'failed';
}

interface Stored {
	statuses: Record<string, PrepStatus>;
	flights: Record<string, Flight>;
	/** What else each song's search found that passed the checks, best first (recording.ts). */
	others?: Record<string, Recording[]>;
}

const STORE_KEY = 'prep';
/** A music video may take this long (our own choice: 60 MB at 2 Mbps is 4 minutes). */
const VIDEO_TIMEOUT_MS = 10 * 60_000;
/** Link failures in a row before the machine is swapped (our own choice). */
const LINK_FAILURES_TO_SWAP = 3;
/**
 * New songs searched in one pass before the board is read (second app review, finding 46). Our
 * own number: the worker prepares three songs at once (WorkerBoard.songsAtOnce), so two new ones a
 * pass keep it fed while the first songs' progress shows after seconds, not after every search.
 */
const SEARCHES_PER_PASS = 2;
/**
 * Machines swapped for YouTube refusals in one room, and over how long: each refused song may move
 * once, but ten refused songs must not stop and start ten machines (second app review, finding
 * 13). Our own numbers: a refusal is about the machine's address, so two fresh machines in half an
 * hour is enough to tell YouTube's refusal of a song from its refusal of a machine.
 */
const YOUTUBE_SWAPS = 2;
const YOUTUBE_SWAP_WINDOW_MS = 30 * 60_000;
/**
 * A machine that is not ready this soon is starting: songs waiting for it say so. Our own choice,
 * long enough that a ready machine never makes the words flash by.
 */
const GPU_STARTING_NOTE_MS = 1500;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{6,20}$/;

/**
 * The stored folders a prepared song's files are in: its stem package folder, and the download
 * and music video of its YouTube upload (`downloads/<id>.`).
 */
export function songFolders(status: PrepStatus): string[] {
	const folders = new Set<string>();
	const urls = [...Object.values(status.audio?.stems ?? {}), status.audio?.video].filter((url): url is string => !!url);
	for (const url of urls) {
		const path = storedPathFor(url);
		if (!path) continue;
		if (path.startsWith('stems/')) folders.add(path.slice(0, path.lastIndexOf('/') + 1));
		else folders.add(path.replace(/^(downloads\/[^.]+\.).*$/, '$1'));
	}
	if (status.source && YOUTUBE_ID.test(status.source.ref)) folders.add(`downloads/${status.source.ref}.`);
	return [...folders];
}

/** An upload search as an AudioSource, so the matching rules stay in audio-match.ts. */
class UploadSource implements AudioSource {
	readonly id: string;
	/** What the last search found, for the Change recording sheet. */
	found: AudioCandidate[] = [];
	/** What the last search threw, so a machine that did not answer is not taken for "not found". */
	error: unknown = null;
	constructor(
		private readonly uploads: UploadSearch,
		private readonly video: boolean
	) {
		this.id = uploads.id;
	}
	async find(song: Song): Promise<AudioCandidate[]> {
		this.error = null;
		try {
			this.found = youtubeCandidates(await this.uploads.search(song.title, song.artist, this.video), song);
		} catch (error) {
			this.error = error;
			throw error;
		}
		return this.found;
	}
}

/** The worker sent a package the room will not use. */
class BadPackage extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class RoomPrep {
	readonly #statuses = new Map<string, PrepStatus>();
	readonly #flights = new Map<string, Flight>();
	readonly #others = new Map<string, Recording[]>();
	/** Recordings the host picked in this room, by song id, until the song is sent. */
	readonly #chosen = new Map<string, Recording>();
	/** Jobs to take off the worker before anything is sent: their song changed recording. */
	readonly #dropping = new Set<string>();
	#tonight: Song[] = [];
	#background: Song[] = [];
	#running = false;
	/** The host stopped the machine: waiting songs start none until a new song or Start. */
	#held = false;
	/** When YouTube refusals last swapped the machine (YOUTUBE_SWAPS). */
	#youtubeSwaps: number[] = [];
	#version: number | undefined;
	#machine: string | null = null;
	#linkFailures = 0;
	/** Song titles by id, for the console's lines. */
	readonly #titles = new Map<string, string>();

	private constructor(private readonly o: PrepOptions) {}

	/** Song prep as the room left it. */
	static async open(options: PrepOptions): Promise<RoomPrep> {
		const prep = new RoomPrep(options);
		const stored = await options.storage.get<Stored>(STORE_KEY);
		for (const [id, status] of Object.entries(stored?.statuses ?? {})) prep.#statuses.set(id, status);
		for (const [id, others] of Object.entries(stored?.others ?? {})) prep.#others.set(id, others);
		for (const [id, flight] of Object.entries(stored?.flights ?? {})) prep.#flights.set(id, { ...flight, machine: undefined, motion: undefined, videoSave: flight.videoSave === 'saving' ? undefined : flight.videoSave });
		return prep;
	}

	get #now() {
		return this.o.now?.() ?? Date.now();
	}

	all(): PrepStatus[] {
		return [...this.#statuses.values()];
	}

	status(songId: string): PrepStatus | undefined {
		return this.#statuses.get(songId);
	}

	/** Stems and timed lyrics are here, so the song can start (src/lib/core/prep/prep.ts readyToSing). */
	isReadyToSing(songId: string): boolean {
		return readyToSing(this.#statuses.get(songId));
	}

	/** Whether songs are wanted or on the machine, so the room keeps its alarm coming. */
	get busy(): boolean {
		return this.#running || (!this.#held && this.#wanted().length > 0);
	}

	/** Tonight's songs, in order. Call after every room change; cheap when nothing is new. */
	want(tonight: Song[]): void {
		this.#tonight = tonight;
		let added = false;
		for (const song of tonight) added = this.#adopt(song) || added;
		// A song added after the host stopped the machine starts one again ("It starts again with the next song").
		if (added && this.o.machines.release) {
			this.#held = false;
			void this.o.machines.release().then(
				() => this.#pump(),
				(error) => this.o.log?.('a stopped machine was not released', { error: String(error) })
			);
			return;
		}
		this.#pump();
	}

	/** Favorites to make ready while nothing for tonight is waiting. */
	prepareInBackground(songs: Song[]): void {
		this.#background = songs;
		for (const song of songs) this.#adopt(song);
		this.#pump();
	}

	/** The host pressed Start: songs held by a stop go on (machines.ts MachinesStored.held). */
	resume(): void {
		this.#held = false;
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

	/** The host's "song isn't loading": send the machine's songs to a fresh one (Trevor, 2026-12-04). */
	async swapMachine(why = 'the host asked for another machine'): Promise<boolean> {
		const machine = this.#machine;
		if (!machine || !this.#flights.size) return false;
		await this.#swap(machine, 'host', why);
		return true;
	}

	/**
	 * The host's Change recording: prepare the song again from another upload. The worker drops
	 * the old job, the old files go, and the song waits its turn like a new one.
	 */
	useRecording(song: Song, pick: Recording): void {
		const jobId = jobIdFor(song.id);
		this.#chosen.set(song.id, pick);
		if (this.#flights.delete(jobId)) this.#dropping.add(jobId);
		const old = this.#statuses.get(song.id);
		if (old) {
			const used = new Set([...this.#statuses.values()].filter((status) => status.songId !== song.id).flatMap(songFolders));
			for (const folder of songFolders(old)) if (!used.has(folder)) this.o.files.removeUnder(folder);
		}
		this.#titles.set(song.id, song.title);
		this.#set(waiting(song.id, this.#now));
		this.#pump();
	}

	/**
	 * Uploads to offer instead of the one in use, best first. The song's own search when it had
	 * one, else a new search: the relay's own, then the machine already running (none is rented
	 * for this). Throws when a search was needed and none answered.
	 */
	async otherRecordings(song: Song, worker: WorkerApi | null): Promise<Recording[]> {
		const searches = [...(this.o.search ? [this.o.search] : []), ...(worker ? [new MachineSearch(async () => worker)] : [])];
		if (!this.#others.has(song.id) && searches.length) {
			const videoMode = this.o.videoMode();
			const mode = videoMode ? 'video' : 'audio';
			const found = await new UploadSource(searchInOrder(searches), videoMode).find(song);
			this.#others.set(song.id, otherRecordings(song, found, mode, undefined, MAX_OTHER_UPLOADS + 1));
			this.#changed();
		}
		return this.keptRecordings(song.id);
	}

	/** The other uploads the room already has for a song, best first; it never searches. */
	keptRecordings(songId: string): Recording[] {
		const inUse = this.#statuses.get(songId)?.source?.ref;
		return (this.#others.get(songId) ?? []).filter((recording) => recording.ref !== inUse).slice(0, MAX_OTHER_UPLOADS);
	}

	/** Whether the room has this song's search results (its own search, or one made for the sheet). */
	searched(songId: string): boolean {
		return this.#others.has(songId);
	}

	/** Whether the room is still working on this flight (the host may have changed the recording). */
	#current(flight: Flight): boolean {
		return this.#flights.get(flight.jobId) === flight;
	}

	/** True when the song is new to the room's song prep. */
	#adopt(song: Song): boolean {
		if (this.#statuses.has(song.id)) return false;
		this.#statuses.set(song.id, waiting(song.id, this.#now));
		this.#changed();
		return true;
	}

	/** Songs to send or follow, best first. */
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
		if (this.#running || this.#held || !this.#wanted().length) return;
		this.#running = true;
		void this.#run()
			.catch((error) => this.o.log?.('song prep stopped', { error: String(error) }))
			.finally(async () => {
				this.#running = false;
				await this.o.machines.busy(false).catch(() => undefined);
				if (this.#wanted().length && !this.#held) setTimeout(() => this.#pump(), this.o.retryMs ?? 5000);
			});
	}

	/** Follows the worker until no song is left to send or fetch. */
	async #run(): Promise<void> {
		for (;;) {
			const wanted = this.#wanted();
			if (!wanted.length) return;
			const route = await this.#route(wanted);
			// The host stopped the machine: the songs wait for the next song or the host's Start.
			if (route.place === 'none' && route.why === HELD_ROUTE) {
				this.#held = true;
				return;
			}
			if (route.place === 'none') {
				for (const { song } of wanted)
					this.#fail(song, 'separator-missing', `No rented GPU machine can be had (${route.why}); songs are only prepared on one.`, route.why);
				this.#flights.clear();
				this.#changed();
				return;
			}
			if (route.machine !== this.#machine) {
				this.#machine = route.machine;
				this.#version = undefined;
			}
			await this.o.machines.busy(true);
			try {
				const more = await this.#send(route.client, route.machine, wanted);
				// Songs still to search: read the board now rather than wait on it, then send the next ones.
				const board = await route.client.jobs(this.#version, more ? 0 : (this.o.pollSeconds ?? 20));
				this.#version = board.version;
				await this.#follow(route.client, route.machine, board.jobs);
				this.#linkFailures = 0;
			} catch (error) {
				// An answer from the worker is the song's problem; no answer is the machine's. Anything
				// else (the room's own storage, a fault here) is neither, and swaps no healthy machine.
				if (!(error instanceof WorkerError) || error.status !== null) {
					this.o.log?.(error instanceof WorkerError ? 'the worker refused a request' : 'song prep hit a fault in the room', { error: String(error) });
					await sleep(this.o.retryMs ?? 5000);
					continue;
				}
				this.#linkFailures++;
				this.o.log?.('the worker did not answer', { error: String(error), times: this.#linkFailures });
				this.#activity({ code: 'no-answer', times: this.#linkFailures });
				if (this.#linkFailures >= LINK_FAILURES_TO_SWAP) await this.#swap(route.machine, 'no-answer', `stopped answering: ${String(error).slice(0, 120)}`);
				else await sleep(this.o.retryMs ?? 5000);
			}
		}
	}

	/** The machine to use; songs not yet sent say they wait for one to start, when it takes a while. */
	async #route(wanted: { song: Song }[]): Promise<WorkerRoute> {
		const routing = this.o.machines.worker();
		let timer: ReturnType<typeof setTimeout> | undefined;
		const slow = await Promise.race([routing.then(() => false), new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(true), GPU_STARTING_NOTE_MS)))]);
		clearTimeout(timer);
		if (slow)
			for (const { song } of wanted) {
				const prep = this.#statuses.get(song.id);
				if (prep?.step === 'waiting' && !prep.detail?.gpuStarting) this.#update(song.id, { detail: { gpuStarting: true } });
			}
		return routing;
	}

	/**
	 * Find and send the wanted songs the worker does not have yet, a few searches a pass so the
	 * first songs are followed while the rest are found (SEARCHES_PER_PASS); update priorities.
	 * True when songs are left to search.
	 */
	async #send(client: WorkerApi, machine: string, wanted: { song: Song; priority: number }[]): Promise<boolean> {
		let searches = 0;
		let more = false;
		for (const jobId of [...this.#dropping]) {
			await client.remove(jobId).catch(() => undefined);
			this.#dropping.delete(jobId);
		}
		for (const { song, priority } of wanted) {
			const jobId = jobIdFor(song.id);
			let flight = this.#flights.get(jobId);
			this.#titles.set(song.id, song.title);
			if (!flight) {
				flight = { song, jobId, saved: [], movedAt: this.#now, refusals: 0 };
				this.#flights.set(jobId, flight);
			}
			if (!flight.candidate) {
				if (searches >= SEARCHES_PER_PASS) {
					more = true;
					continue;
				}
				searches++;
				this.#update(song.id, { step: 'finding', progress: null, secondsLeft: null });
				const videoMode = this.o.videoMode();
				const mode = videoMode ? 'video' : 'audio';
				const pick = this.#chosen.get(song.id) ?? (await this.o.picked?.(song).catch(() => null)) ?? null;
				let candidate: AudioCandidate;
				if (pick) candidate = pickedCandidate(song, pick);
				else {
					// The relay's search first; the machine's when that finds no fitting upload or fails.
					const searches = [...(this.o.search ? [this.o.search] : []), new MachineSearch(async () => client)].map((search) => new UploadSource(search, videoMode));
					const found = await findOriginal(song, searches, mode);
					const all = searches.flatMap((search) => search.found);
					this.#others.set(song.id, otherRecordings(song, all, mode, undefined, MAX_OTHER_UPLOADS + 1));
					if (!found.source) {
						// The machine did not answer: that is the machine's fault, for the prep loop to count
						// and swap, not a song that cannot be found (second app review, finding 12).
						const silent = searches.map((search) => search.error).find((error) => error instanceof WorkerError && error.status === null);
						if (silent) throw silent;
						this.#flights.delete(jobId);
						this.#fail(song, noMatchProblem(found.rejected, found.errors), noMatchReason(found.rejected, found.errors));
						continue;
					}
					candidate = found.match.candidate;
				}
				// The host may have changed the recording while the search ran.
				if (!this.#current(flight)) continue;
				this.#chosen.delete(song.id);
				if (!YOUTUBE_ID.test(candidate.ref)) {
					this.#flights.delete(jobId);
					this.#fail(song, 'unknown', `The worker found a video id the room will not use: ${JSON.stringify(candidate.ref)}`);
					continue;
				}
				flight.candidate = candidate;
				// The audio and the video come from one upload, so they share a timeline.
				flight.video = videoMode && candidate.kind === 'music-video';
				flight.source = {
					sourceId: candidate.sourceId,
					ref: candidate.ref,
					title: candidate.title,
					kind: candidate.kind,
					channel: candidate.artist,
					...(pick && !pick.duration ? {} : { duration: candidate.duration }),
					...(pick ? { picked: true } : {})
				};
				this.#update(song.id, { step: 'downloading', progress: 0, source: flight.source });
			}
			if (flight.machine === machine && flight.priority === priority) continue;
			const spec = jobSpecFor(song, flight.candidate.ref, priority, { video: flight.video, model: this.o.separationModel?.() });
			await client.submit(spec);
			if (flight.machine !== machine) flight.movedAt = this.#now;
			flight.machine = machine;
			flight.priority = priority;
			this.#changed();
		}
		return more;
	}

	/** Read the worker's board: update each song, keep its files, finish or fail it. */
	async #follow(client: WorkerApi, machine: string, jobs: WorkerJob[]): Promise<void> {
		const onBoard = new Set(jobs.map((j) => j.id));
		// A job the machine lost (it restarted) is sent again.
		for (const flight of this.#flights.values()) if (flight.machine === machine && !onBoard.has(flight.jobId)) flight.machine = undefined;
		for (const job of jobs) {
			const flight = this.#flights.get(job.id);
			if (!flight) {
				// Not ours any more (failed here, or left from before): free the machine.
				await client.remove(job.id).catch(() => undefined);
				continue;
			}
			const motion = jobMotion(job);
			if (motion !== flight.motion) {
				flight.motion = motion;
				flight.movedAt = this.#now;
			} else if (jobWorking(job) && this.#now - flight.movedAt > STALL_MS) {
				const minutes = Math.round(STALL_MS / 60_000);
				// A song that can be sung already only waits for extras (the music video): keep the
				// machine and let the extras go, rather than rent another for them.
				if (readyToSing(this.#statuses.get(flight.song.id))) {
					await this.#drop(client, flight, 'unknown', `stopped waiting for its extras: no progress for ${minutes} min`);
					continue;
				}
				// One swap for a song that stalls; on the second machine it fails, so one song that
				// always stalls cannot rent machine after machine.
				if ((flight.stalls ?? 0) >= 1) {
					await this.#drop(client, flight, 'separation-failed', `made no progress for ${minutes} min on two machines`);
					continue;
				}
				flight.stalls = (flight.stalls ?? 0) + 1;
				return this.#swap(machine, 'stalled', `a song made no progress for ${minutes} min`);
			}
			if (job.phase === 'failed') {
				await client.remove(job.id).catch(() => undefined);
				const problem = jobProblem(job);
				if (problem === 'youtube-blocked' && flight.refusals === 0 && this.#youtubeSwapAllowed()) {
					// YouTube refuses some machines' addresses; another machine usually gets the song.
					flight.refusals++;
					this.#youtubeSwaps.push(this.#now);
					return this.#swap(machine, 'youtube', 'YouTube refused a song');
				}
				this.#flights.delete(job.id);
				this.#fail(flight.song, problem, job.error ?? 'The worker could not prepare the song');
				continue;
			}
			const id = flight.song.id;
			if (!this.#statuses.get(id)?.playable && !job.playable) this.#update(id, stepFromJob(job, jobs));
			if (job.playable && !this.#statuses.get(id)?.playable) await this.#makePlayable(client, flight, job);
			if (flight.dir) await this.#saveExtras(client, flight, job);
			if (job.files['video.mp4'] !== undefined && this.#statuses.get(id)?.playable && !flight.videoSave) {
				flight.videoSave = 'saving';
				void this.#saveVideo(client, flight, job).then(
					() => (flight.videoSave = 'saved'),
					(error) => {
						flight.videoSave = 'failed';
						this.o.log?.('the music video could not be kept', { song: id, error: String(error) });
					}
				);
			}
			// The worker keeps the song until its video is here.
			if (job.phase === 'done' && flight.videoSave !== 'saving') await this.#finish(client, flight, job);
			else if (this.#statuses.get(id)?.playable) this.#update(id, stepFromJob(job, jobs));
		}
	}

	/** Keep one of a job's files. */
	async #keep(client: WorkerApi, job: WorkerJob, name: string, path: string, timeoutMs?: number): Promise<void> {
		const answer = await client.file(job.id, name, timeoutMs);
		await this.o.files.save(path, answer.body, Number(answer.headers['content-length']));
	}

	/** Keep the stems and loudness; the song can play from here. */
	async #makePlayable(client: WorkerApi, flight: Flight, job: WorkerJob): Promise<void> {
		const id = flight.song.id;
		let pkg: StemPackage;
		try {
			pkg = await this.#package(client, job);
		} catch (error) {
			if (!(error instanceof BadPackage)) throw error;
			// A package the room will not use is the song's problem; another machine sends the same.
			return this.#drop(client, flight, 'separation-failed', error.message);
		}
		const problems = syncProblems(pkg);
		if (problems.length) return this.#drop(client, flight, 'separation-failed', `stems would drift: ${problems.join('; ')}`);
		const dir = `stems/${pkg.input_sha256}/${pkg.model}`;
		await Promise.all(
			Object.values(pkg.stems).map(async (file) => {
				await this.#keep(client, job, file, `${dir}/${file}`);
				flight.saved.push(file);
			})
		);
		const text = JSON.stringify(pkg);
		await this.o.files.save(`${dir}/package.json`, new Response(text).body!, new TextEncoder().encode(text).length);
		flight.dir = dir;
		const loudness = job.files['loudness.json'] !== undefined ? await this.#loudness(client, job, `${dir}/loudness.json`) : undefined;
		flight.saved.push('loudness.json');
		if (!this.#current(flight)) return this.#freeStale(`${dir}/`);
		this.#update(id, { loudness, playable: true, lyricsPending: lyricsPending(job), audio: songAudioFromPackage(pkg, stemPath), seconds: pkg.seconds });
		this.o.onPlayable?.(id, pkg.seconds);
	}

	async #package(client: WorkerApi, job: WorkerJob): Promise<StemPackage> {
		const answer = await client.file(job.id, 'package.json');
		let pkg: StemPackage;
		try {
			pkg = JSON.parse(await new Response(answer.body).text()) as StemPackage;
		} catch {
			throw new BadPackage('the worker sent a package that is not JSON');
		}
		if (!/^[0-9a-f]{64}$/.test(pkg?.input_sha256) || !/^[a-z0-9-]+$/.test(pkg?.model) || typeof pkg.stems !== 'object' || !pkg.stems)
			throw new BadPackage('the worker sent a package with a bad hash, model or stem list');
		for (const file of Object.values(pkg.stems)) if (!isServedFile(file)) throw new BadPackage(`the worker named a stem file ${JSON.stringify(file)}`);
		return pkg;
	}

	async #loudness(client: WorkerApi, job: WorkerJob, path: string): Promise<Loudness | undefined> {
		try {
			await this.#keep(client, job, 'loudness.json', path);
			return parseLoudness(JSON.parse(this.o.files.text(path) ?? 'null')) ?? undefined;
		} catch (error) {
			this.o.log?.('loudness could not be read', { job: job.id, error: String(error) });
			return undefined;
		}
	}

	/** Keep the words, beats, melody and visuals as they are ready. */
	async #saveExtras(client: WorkerApi, flight: Flight, job: WorkerJob): Promise<void> {
		for (const name of Object.keys(job.files)) {
			if (flight.saved.includes(name) || !isServedFile(name) || name === 'package.json' || name === 'video.mp4') continue;
			if (!this.#current(flight)) return this.#freeStale(`${flight.dir}/`);
			await this.#keep(client, job, name, `${flight.dir}/${name}`);
			flight.saved.push(name);
			this.#changed();
		}
	}

	/** Keep the music video and let the stage play it. */
	async #saveVideo(client: WorkerApi, flight: Flight, job: WorkerJob): Promise<void> {
		if (!YOUTUBE_ID.test(job.youtube)) throw new Error(`bad video id ${JSON.stringify(job.youtube)}`);
		const path = `downloads/${job.youtube}.video.mp4`;
		await this.#keep(client, job, 'video.mp4', path, VIDEO_TIMEOUT_MS);
		flight.saved.push('video.mp4');
		const id = flight.song.id;
		if (!this.#current(flight)) return this.#freeStale(`downloads/${job.youtube}.`);
		const audio = this.#statuses.get(id)?.audio;
		if (audio) this.#update(id, { audio: { ...audio, video: `/api/${path}` } });
	}

	/**
	 * Files kept for a recording the host replaced while they arrived: free them unless a song in
	 * the room uses them, so they neither stay for good nor escape the room's size limit (second
	 * app review, finding 18).
	 */
	#freeStale(folder: string): void {
		const used = new Set([...this.#statuses.values()].flatMap(songFolders));
		for (const flight of this.#flights.values()) if (flight.dir) used.add(`${flight.dir}/`);
		if (!used.has(folder)) this.o.files.removeUnder(folder);
	}

	async #finish(client: WorkerApi, flight: Flight, job: WorkerJob): Promise<void> {
		if (!this.#current(flight)) return;
		const id = flight.song.id;
		this.#flights.delete(job.id);
		await client.remove(job.id).catch((error) => this.o.log?.('the worker kept a finished song', { error: String(error) }));
		const warnings = jobWarnings(job);
		if (flight.videoSave === 'failed' && !warnings.includes('no-video')) warnings.push('no-video');
		this.#update(id, { step: 'ready', progress: null, secondsLeft: null, lyricsPending: false, warnings: warnings.length ? warnings : undefined }, { timings: job.timings, seconds: job.seconds });
		for (const [task, why] of Object.entries(job.failed)) this.o.log?.(`${task} failed on the worker`, { song: id, why });
		await this.o.machines.songDone(job.seconds ?? flight.song.duration);
	}

	/** Whether a YouTube refusal may still swap the machine, counted for the whole room (YOUTUBE_SWAPS). */
	#youtubeSwapAllowed(): boolean {
		this.#youtubeSwaps = this.#youtubeSwaps.filter((at) => this.#now - at < YOUTUBE_SWAP_WINDOW_MS);
		return this.#youtubeSwaps.length < YOUTUBE_SWAPS;
	}

	/** Swap the machine; every song it had is sent to the next one. */
	async #swap(machine: string, reason: SwapReason, why: string): Promise<void> {
		this.o.log?.('swapping the GPU machine', { why });
		this.#activity({ code: 'swap', why: reason });
		this.#linkFailures = 0;
		for (const flight of this.#flights.values()) {
			flight.machine = undefined;
			flight.motion = undefined;
			if (flight.videoSave === 'failed') flight.videoSave = undefined;
			if (!this.#statuses.get(flight.song.id)?.playable) {
				flight.saved = [];
				this.#update(flight.song.id, { step: 'downloading', progress: 0, secondsLeft: null, detail: { gpuStarting: true } });
			}
		}
		this.#machine = null;
		this.#version = undefined;
		await this.o.machines.replace(machine, why);
	}

	/** Give up on a song the worker has: free the machine and report why. */
	async #drop(client: WorkerApi, flight: Flight, problem: ProblemCode, detail: string): Promise<void> {
		this.#flights.delete(flight.jobId);
		await client.remove(flight.jobId).catch(() => undefined);
		this.#fail(flight.song, problem, detail);
	}

	#fail(song: Song, problem: ProblemCode, detail: string, cause?: string): void {
		this.o.log?.('prep failed', { song: song.id, problem, detail });
		this.#titles.set(song.id, song.title);
		// A song that is ready to sing stays ready: its stems and words are in the room, and only a
		// later step (the music video, the visuals) was lost. Marked failed, the room would stop it
		// on stage and hold it at the start (prep.ts holdForPrep), in the middle of someone's song.
		if (readyToSing(this.#statuses.get(song.id))) {
			this.#update(song.id, { step: 'ready', progress: null, secondsLeft: null });
			return;
		}
		this.#update(song.id, { step: 'failed', progress: null, secondsLeft: null, playable: false, lyricsPending: false, problem });
		this.o.onFailed?.(song, problem, detail, cause);
	}

	/** `done` is the worker's timings for a song that is ready, for the console's line (and its export). */
	#update(songId: string, change: Partial<PrepStatus>, done?: { timings?: Record<string, number>; seconds?: number | null }): void {
		const current = this.#statuses.get(songId) ?? waiting(songId, this.#now);
		const next: PrepStatus = { ...current, ...change, songId, updatedAt: this.#now };
		// A new step starts its clock, and the last step's detail goes unless the change brings its own.
		if (next.step !== current.step) {
			next.stepSince = this.#now;
			if (!('detail' in change)) delete next.detail;
			if (next.step === 'failed') next.stoppedAt = current.step === 'waiting' ? 'finding' : current.step;
		} else if (stepStarts(current, next)) {
			// A song in the machine's line is already on the step it waits for: its seconds start
			// when the step really starts, not while it waits (Trevor, 2026-12-12, "28 s").
			next.stepSince = this.#now;
		}
		if (next.detail === undefined) delete next.detail;
		// The console gets a line when a song moves to another step, not for each percent.
		const title = this.#titles.get(songId);
		if (title !== undefined && next.step !== current.step && next.step !== 'waiting')
			this.#activity({
				code: 'song',
				title,
				step: next.step,
				...(next.step === 'failed' && next.problem ? { problem: next.problem } : {}),
				...(done?.timings && Object.keys(done.timings).length ? { timings: done.timings } : {}),
				...(typeof done?.seconds === 'number' ? { seconds: done.seconds } : {})
			});
		this.#set(next);
	}

	/** Console lines never hold up song prep; one that cannot be kept is skipped. */
	#activity(event: WorkActivity): void {
		void this.o.machines.activity?.(event).catch(() => undefined);
	}

	#set(prep: PrepStatus): void {
		this.#statuses.set(prep.songId, prep);
		this.#changed();
	}

	/**
	 * Frees room storage when song files pass `limitBytes`: the songs prepared longest ago that
	 * are not in `keep` (on stage or queued) and not in work lose their files and their status, so
	 * they are prepared again if someone queues them. Returns the song ids freed.
	 */
	free(keep: ReadonlySet<string>, limitBytes: number): string[] {
		if (this.o.files.bytesUnder('') <= limitBytes) return [];
		const tonight = new Set(keep);
		for (const flight of this.#flights.values()) tonight.add(flight.song.id);
		const folders = new Map<string, string[]>();
		for (const status of this.#statuses.values()) folders.set(status.songId, songFolders(status));
		const stored: StoredSong[] = [...this.#statuses.values()]
			.filter((status) => folders.get(status.songId)!.length)
			.map((status) => ({
				key: status.songId,
				songIds: [status.songId],
				bytes: folders.get(status.songId)!.reduce((sum, folder) => sum + this.o.files.bytesUnder(folder), 0),
				lastUsed: status.updatedAt
			}));
		const settings = { ...DEFAULT_STORAGE_SETTINGS, keepUntil: 'limit' as const, limitGB: limitBytes / 1e9 };
		const freed = songsToClear(stored, settings, { tonight, favorites: new Set() }, { kind: 'check' });
		if (!freed.length) return [];
		const gone = new Set(freed);
		// Two songs can share one recording; its files stay while a kept song uses them.
		const used = new Set([...folders].filter(([songId]) => !gone.has(songId)).flatMap(([, list]) => list));
		for (const songId of freed) {
			for (const folder of folders.get(songId)!) if (!used.has(folder)) this.o.files.removeUnder(folder);
			this.#statuses.delete(songId);
			this.#others.delete(songId);
		}
		this.#changed();
		return freed;
	}

	/** Tell the screens, and keep where things stand (storage writes are coalesced by the object). */
	#changed(): void {
		const stored: Stored = { statuses: Object.fromEntries(this.#statuses), flights: Object.fromEntries(this.#flights), others: Object.fromEntries(this.#others) };
		void this.o.storage.put(STORE_KEY, stored);
		this.o.onChange(this.all());
	}
}
