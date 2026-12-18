/**
 * Song prep in the night's room against a stand-in worker: songs are found, sent, kept in the
 * room's storage and finished; a refused machine is swapped; and prep carries on after the
 * object wakes again.
 */
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { SongPrep } from '../../src/lib/core/prep/prep.ts';
import { jobIdFor, type JobSpec, type WorkerBoard, type WorkerJob } from '../../src/lib/core/prep/gpu-jobs.ts';
import type { StemPackage } from '../../src/lib/core/prep/separation.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { WorkerError, type WorkerAnswer, type WorkerApi } from '../src/machine-link.ts';
import type { WorkerRoute } from '../src/machines.ts';
import { RoomPrep, type PrepMachines, type PrepOptions } from '../src/prep.ts';
import type { WorkActivity } from '../../src/lib/core/prep/rental-log.ts';
import { SongFiles } from '../src/song-files.ts';
import { handleRecording } from '../src/recordings.ts';
import type { Recording } from '../../src/lib/core/prep/recording.ts';
import type { UploadSearch } from '../../src/lib/core/ports.ts';
import type { YouTubeFound } from '../../src/lib/core/prep/prep.ts';

const song: Song = { id: 'deezer:1', title: 'Dancing Queen', artist: 'ABBA', duration: 231, colors: ['#000000', '#ffffff'] };
const VIDEO = 'abcdefghijk';

const pkg: StemPackage = {
	input_sha256: 'a'.repeat(64),
	model: 'htdemucs',
	model_tag: 'htdemucs',
	input_rate: 44100,
	input_frames: 441000,
	rate: 44100,
	frames: 441000,
	seconds: 10,
	start_offset_seconds: 0,
	stems: { vocals: 'vocals.opus', other: 'other.opus' },
	length_fix_frames: {},
	backend: 'vulkan',
	seconds_taken: 5
};

const FILES: Record<string, string> = {
	'package.json': JSON.stringify(pkg),
	'vocals.opus': 'OPUS vocals',
	'other.opus': 'OPUS other',
	'lyrics.json': '{"lines":[]}',
	'loudness.json': '{"stems":{}}',
	'video.mp4': 'MP4 video'
};

type Script = (n: number) => Partial<WorkerJob>;

const pick = (...names: string[]) => Object.fromEntries(names.map((name) => [name, FILES[name].length]));

const finishes: Script = (n) =>
	n < 1
		? { phase: 'downloading', progress: 0.5 }
		: n < 2
			? { phase: 'finishing', playable: true, files: pick('package.json', 'vocals.opus', 'other.opus'), pending: ['lyrics'] }
			: { phase: 'done', playable: true, files: pick('package.json', 'vocals.opus', 'other.opus', 'lyrics.json', 'video.mp4'), warnings: ['no-beats'], seconds: 10 };

class FakeWorker implements WorkerApi {
	readonly submitted: JobSpec[] = [];
	readonly removed: string[] = [];
	searches = 0;
	readonly #jobs = new Map<string, { spec: JobSpec; polls: number }>();
	#version = 0;
	constructor(
		readonly name: string,
		readonly script: Script
	) {}
	async health() {
		return { ready: 'ready' };
	}
	async search(title: string, artist: string, video = false) {
		this.searches++;
		if (video) return { found: [{ id: VIDEO, title: `${artist} - ${title} (Official Music Video)`, channel: artist, duration: 240 }] };
		return { found: [{ id: VIDEO, title, channel: `${artist} - Topic`, duration: 231 }] };
	}
	async submit(spec: JobSpec) {
		this.submitted.push(spec);
		if (!this.#jobs.has(spec.id)) this.#jobs.set(spec.id, { spec, polls: 0 });
		return { id: spec.id };
	}
	async jobs(): Promise<WorkerBoard> {
		await new Promise((resolve) => setTimeout(resolve, 2));
		const jobs: WorkerJob[] = [];
		for (const [id, entry] of this.#jobs) {
			jobs.push({
				id,
				youtube: entry.spec.youtube,
				priority: entry.spec.priority ?? 0,
				phase: 'queued',
				progress: null,
				playable: false,
				files: {},
				pending: [],
				warnings: [],
				failed: {},
				error: null,
				seconds: null,
				source: null,
				timings: {},
				...this.script(entry.polls)
			});
			entry.polls++;
		}
		return { version: ++this.#version, songsAtOnce: 3, downloadsAtOnce: 2, jobs };
	}
	async remove(id: string) {
		this.removed.push(id);
		this.#jobs.delete(id);
		return {};
	}
	async facts() {
		return { content: '{"facts":[]}', model: 'test', seconds: 1 };
	}
	async file(_id: string, name: string): Promise<WorkerAnswer> {
		const body = new TextEncoder().encode(FILES[name]);
		return { status: 200, headers: { 'content-length': String(body.length) }, body: new Response(body).body! };
	}
}

class FakeMachines implements PrepMachines {
	readonly replaced: string[] = [];
	readonly done: number[] = [];
	readonly lines: WorkActivity[] = [];
	current: FakeWorker;
	#next = 2;
	/** How long the first machine takes to be ready. */
	startMs = 0;
	constructor(
		readonly scripts: Script[],
		readonly none = false
	) {
		this.current = new FakeWorker('m1', scripts[0]);
	}
	async worker(): Promise<WorkerRoute> {
		if (this.startMs) await new Promise((resolve) => setTimeout(resolve, this.startMs));
		this.startMs = 0;
		if (this.none) return { place: 'none', why: 'no-key' };
		return { place: 'rented', client: this.current, machine: this.current.name };
	}
	async busy() {}
	async activity(event: WorkActivity) {
		this.lines.push(event);
	}
	async songDone(seconds: number) {
		this.done.push(seconds);
	}
	async replace(machine: string) {
		this.replaced.push(machine);
		this.current = new FakeWorker(`m${this.#next}`, this.scripts[Math.min(this.#next++ - 1, this.scripts.length - 1)]);
	}
}

async function until(check: () => boolean, what: string, ms = 3000): Promise<void> {
	const end = Date.now() + ms;
	while (!check()) {
		if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
}

/** Runs with a fresh room object's storage. */
function inRoom<T>(run: (storage: DurableObjectStorage) => Promise<T>): Promise<T> {
	return runInDurableObject(env.ROOMS.get(env.ROOMS.newUniqueId()), (_instance, state) => run(state.storage));
}

function options(storage: DurableObjectStorage, machines: PrepMachines, videoMode = false) {
	const failed: string[] = [];
	const playable: string[] = [];
	const o: PrepOptions = {
		storage,
		files: new SongFiles(storage.sql),
		machines,
		videoMode: () => videoMode,
		onChange: () => undefined,
		onFailed: (_song, code) => void failed.push(code),
		onPlayable: (id) => void playable.push(id),
		pollSeconds: 0,
		retryMs: 5
	};
	return { o, failed, playable };
}

describe("song prep in the night's room", () => {
	it('finds the song, sends it, keeps its files in the room and makes it ready', async () => {
		const result = await inRoom(async (storage) => {
			const machines = new FakeMachines([finishes]);
			const { o, playable } = options(storage, machines, true);
			// When the stems arrive the lyrics are still being timed, so the song is not ready to sing yet.
			const readyWhenPlayable: boolean[] = [];
			o.onPlayable = (id) => {
				playable.push(id);
				readyWhenPlayable.push(prep.isReadyToSing(id));
			};
			const prep = await RoomPrep.open(o);
			prep.want([song]);
			// Ready shows as soon as the worker is done; the song is finished once its video is kept too.
			await until(() => machines.done.length > 0, 'the song to be finished');
			const status = prep.status(song.id)!;
			const stage = (url: string) => o.files.serve(url.replace(/^\/api\//, ''), new Request('https://relay.test/'));
			// Another wake reads the same statuses back.
			const again = await RoomPrep.open(o);
			return {
				status,
				playable,
				readyWhenPlayable,
				submitted: machines.current.submitted,
				removed: machines.current.removed,
				done: machines.done,
				lines: machines.lines,
				vocals: new TextDecoder().decode(await stage(status.audio!.stems.vocals).arrayBuffer()),
				video: new TextDecoder().decode(await stage(status.audio!.video!).arrayBuffer()),
				lyrics: o.files.text(`stems/${pkg.input_sha256}/htdemucs/lyrics.json`),
				readyAgain: again.isReadyToSing(song.id)
			};
		});
		expect(result.submitted[0]).toMatchObject({ id: jobIdFor(song.id), youtube: VIDEO, priority: 0, kbps: 160, video: 720 });
		expect(result.removed).toEqual([jobIdFor(song.id)]);
		expect(result.status).toMatchObject({ step: 'ready', playable: true, warnings: ['no-beats'] });
		expect(result.status.audio!.stems.vocals).toBe(`/api/stems/${pkg.input_sha256}/htdemucs/vocals.opus`);
		expect(result.status.audio!.video).toBe(`/api/downloads/${VIDEO}.video.mp4`);
		expect(result.vocals).toBe('OPUS vocals');
		expect(result.video).toBe('MP4 video');
		expect(result.lyrics).toBe('{"lines":[]}');
		expect(result.playable).toEqual([song.id]);
		expect(result.readyWhenPlayable).toEqual([false]);
		expect(result.done).toEqual([10]);
		expect(result.readyAgain).toBe(true);
		// The console gets a line for each step the song moves to.
		const steps = result.lines.map((line) => (line.code === 'song' ? `${line.title} ${line.step}` : line.code));
		expect(steps[0]).toBe(`${song.title} finding`);
		expect(steps).toContain(`${song.title} downloading`);
		expect(steps.at(-1)).toBe(`${song.title} ready`);
		expect(new Set(steps).size).toBe(steps.length);
	});

	it('tells the screens what the GPU reports: waiting for it to start, the vocal step, the files made, and when each step began', async () => {
		const script: Script = (n) =>
			n < 1
				? { phase: 'separating', part: { at: 2, of: 2 } }
				: n < 2
					? { phase: 'finishing', playable: false, tasks: ['stem:vocals', 'stem:other', 'loudness', 'lyrics'], pending: ['stem:other', 'loudness', 'lyrics'] }
					: { phase: 'done', playable: true, files: pick('package.json', 'vocals.opus', 'other.opus', 'loudness.json', 'lyrics.json'), seconds: 10 };
		const seen = await inRoom(async (storage) => {
			const machines = new FakeMachines([script]);
			machines.startMs = 1700;
			const { o } = options(storage, machines);
			const statuses: SongPrep[] = [];
			o.onChange = (songs) => void statuses.push(...songs.map((s) => structuredClone(s)));
			const prep = await RoomPrep.open(o);
			prep.want([song]);
			await until(() => machines.done.length > 0, 'the song to be finished', 6000);
			return statuses.filter((s) => s.songId === song.id);
		});
		expect(seen.some((s) => s.step === 'waiting' && s.detail?.gpuStarting)).toBe(true);
		expect(seen.some((s) => s.step === 'splitting')).toBe(true);
		expect(seen.find((s) => s.step === 'files')).toMatchObject({ detail: { files: { done: 1, of: 3 }, lyrics: 'working' } });
		// Each step starts its own clock, and its detail does not carry into the next step.
		const finding = seen.find((s) => s.step === 'finding')!;
		expect(finding.detail).toBeUndefined();
		expect(finding.stepSince).toBeTypeOf('number');
		expect(seen.at(-1)).toMatchObject({ step: 'ready' });
		expect(seen.at(-1)!.detail).toBeUndefined();
	});

	it('frees room storage from songs no longer wanted, never from queued ones', async () => {
		const result = await inRoom(async (storage) => {
			const machines = new FakeMachines([finishes]);
			const { o } = options(storage, machines, true);
			const prep = await RoomPrep.open(o);
			prep.want([song]);
			await until(() => machines.done.length > 0, 'the song to be finished');
			const used = o.files.bytesUnder('');
			const kept = prep.free(new Set([song.id]), 1);
			const roomy = prep.free(new Set(), used);
			const freed = prep.free(new Set(), 1);
			return { used, kept, roomy, freed, left: o.files.bytesUnder(''), status: prep.status(song.id) };
		});
		expect(result.used).toBeGreaterThan(0);
		expect(result.kept).toEqual([]);
		expect(result.roomy).toEqual([]);
		expect(result.freed).toEqual([song.id]);
		expect(result.left).toBe(0);
		expect(result.status).toBeUndefined();
	});

	it('fails every song when no machine can be had', async () => {
		const result = await inRoom(async (storage) => {
			const { o, failed } = options(storage, new FakeMachines([finishes], true));
			const prep = await RoomPrep.open(o);
			prep.want([song]);
			await until(() => prep.status(song.id)?.step === 'failed', 'the song to fail');
			return { problem: prep.status(song.id)?.problem, failed };
		});
		expect(result.problem).toBe('separator-missing');
		expect(result.failed).toEqual(['separator-missing']);
	});

	it('keeps a song that is ready to sing ready when a later step fails on the worker', async () => {
		// Stems and words are kept; then the worker gives up on what is left (the music video, say).
		const failsLate: Script = (n) =>
			n < 1
				? { phase: 'finishing', playable: true, files: pick('package.json', 'vocals.opus', 'other.opus', 'lyrics.json'), seconds: 10 }
				: { phase: 'failed', playable: true, files: pick('package.json', 'vocals.opus', 'other.opus', 'lyrics.json'), error: 'the video could not be made' };
		const result = await inRoom(async (storage) => {
			const machines = new FakeMachines([failsLate]);
			const { o, failed } = options(storage, machines);
			const prep = await RoomPrep.open(o);
			prep.want([song]);
			await until(() => machines.current.removed.length > 0, 'the worker to give up on the song');
			return { status: prep.status(song.id)!, ready: prep.isReadyToSing(song.id), failed, busy: prep.busy };
		});
		expect(result.status).toMatchObject({ step: 'ready', playable: true });
		expect(result.status.problem).toBeUndefined();
		expect(result.ready).toBe(true);
		expect(result.failed).toEqual([]);
	});

	it('sends the song to a fresh machine when YouTube refused the first', async () => {
		const refused: Script = () => ({ phase: 'failed', error: 'Download failed: HTTP Error 429: Too Many Requests' });
		const replaced = await inRoom(async (storage) => {
			const machines = new FakeMachines([refused, finishes]);
			const prep = await RoomPrep.open(options(storage, machines).o);
			prep.want([song]);
			await until(() => prep.status(song.id)?.step === 'ready', 'the song to be ready');
			return { replaced: machines.replaced, lines: machines.lines };
		});
		expect(replaced.replaced).toEqual(['m1']);
		expect(replaced.lines).toContainEqual({ code: 'swap', why: 'youtube' });
	});

	it('reads the board after a few searches, so the first songs show progress while the rest are found', async () => {
		const songs: Song[] = [1, 2, 3, 4, 5].map((n) => ({ ...song, id: `deezer:${n}`, title: `Song ${n}` }));
		const result = await inRoom(async (storage) => {
			const machines = new FakeMachines([finishes]);
			const events: string[] = [];
			const worker = machines.current;
			const search = worker.search.bind(worker);
			const jobs = worker.jobs.bind(worker);
			worker.search = async (...args) => (events.push('search'), search(...args));
			worker.jobs = async (...args) => (events.push('board'), jobs(...args));
			const prep = await RoomPrep.open(options(storage, machines).o);
			prep.want(songs);
			await until(() => songs.every((s) => prep.status(s.id)?.step === 'ready'), 'every song to be ready', 6000);
			return events;
		});
		expect(result.slice(0, 3)).toEqual(['search', 'search', 'board']);
		expect(result.filter((event) => event === 'search')).toHaveLength(5);
	});

	it('swaps the machine for YouTube refusals at most twice in half an hour for the whole room', async () => {
		const refused: Script = () => ({ phase: 'failed', error: 'Download failed: HTTP Error 429: Too Many Requests' });
		const songs: Song[] = [1, 2, 3].map((n) => ({ ...song, id: `deezer:${n}`, title: `Song ${n}` }));
		const result = await inRoom(async (storage) => {
			const machines = new FakeMachines([refused]);
			const prep = await RoomPrep.open(options(storage, machines).o);
			prep.want(songs);
			await until(() => songs.every((s) => prep.status(s.id)?.step === 'failed'), 'every song to fail', 6000);
			return { replaced: machines.replaced, problems: songs.map((s) => prep.status(s.id)?.problem) };
		});
		expect(result.replaced).toHaveLength(2);
		expect(result.problems).toEqual(['youtube-blocked', 'youtube-blocked', 'youtube-blocked']);
	});

	it('swaps the machine once for a song that makes no progress, then fails it', async () => {
		let now = 0;
		const stuck: Script = () => ({ phase: 'separating', progress: 0.2 });
		const result = await inRoom(async (storage) => {
			const machines = new FakeMachines([stuck]);
			const { o, failed } = options(storage, machines);
			o.now = () => (now += 60_000);
			const prep = await RoomPrep.open(o);
			prep.want([song]);
			await until(() => prep.status(song.id)?.step === 'failed', 'the song to fail', 6000);
			return { replaced: machines.replaced, failed };
		});
		expect(result.replaced).toEqual(['m1']);
		expect(result.failed).toEqual(['separation-failed']);
	});

	it('swaps a machine that does not answer its search, rather than fail the song as not found', async () => {
		const result = await inRoom(async (storage) => {
			const machines = new FakeMachines([finishes]);
			const { o, failed } = options(storage, machines);
			machines.current.search = async () => {
				throw new WorkerError('no answer', null);
			};
			const prep = await RoomPrep.open(o);
			prep.want([song]);
			await until(() => prep.status(song.id)?.step === 'ready', 'the song to be ready', 6000);
			return { replaced: machines.replaced, failed };
		});
		expect(result.replaced).toEqual(['m1']);
		expect(result.failed).toEqual([]);
	});

	it('keeps the machine when a fault in the room, not the machine, stops song prep', async () => {
		const result = await inRoom(async (storage) => {
			const machines = new FakeMachines([finishes]);
			const { o } = options(storage, machines);
			let faults = 4;
			const jobs = machines.current.jobs.bind(machines.current);
			machines.current.jobs = async () => {
				if (faults-- > 0) throw new TypeError('the room broke');
				return jobs();
			};
			const prep = await RoomPrep.open(o);
			prep.want([song]);
			await until(() => prep.status(song.id)?.step === 'ready', 'the song to be ready', 6000);
			return machines.replaced;
		});
		expect(result).toEqual([]);
	});

	it("frees the old recording's files that arrive after the host changed the recording", async () => {
		let changed = false;
		const script: Script = (n) => (changed ? { phase: 'downloading', progress: 0.1 } : finishes(n));
		const result = await inRoom(async (storage) => {
			const machines = new FakeMachines([script]);
			const { o } = options(storage, machines);
			const prep = await RoomPrep.open(o);
			const file = machines.current.file.bind(machines.current);
			machines.current.file = async (id, name) => {
				const answer = await file(id, name);
				if (name === 'vocals.opus' && !changed) {
					changed = true;
					prep.useRecording(song, { ref: 'zyxwvutsrqp', title: song.title, channel: song.artist, duration: 231, kind: 'official-audio' });
				}
				return answer;
			};
			prep.want([song]);
			await until(() => changed && machines.current.submitted.some((spec) => spec.youtube === 'zyxwvutsrqp'), 'the new recording to be sent');
			await new Promise((resolve) => setTimeout(resolve, 50));
			return { kept: o.files.bytesUnder('stems/'), status: prep.status(song.id) };
		});
		expect(result.kept).toBe(0);
		expect(result.status?.playable).toBeFalsy();
	});

	it("prepares the song again from the host's pick: the old job and files go, and the pick is kept", async () => {
		const PICK = 'zyxwvutsrqp';
		const result = await inRoom(async (storage) => {
			const machines = new FakeMachines([finishes]);
			const { o } = options(storage, machines);
			const steps: string[] = [];
			const prep = await RoomPrep.open({ ...o, onChange: (songs) => void steps.push(songs.map((s) => `${s.step}${s.playable ? ' playable' : ''}`).join()) });
			prep.want([song]);
			await until(() => prep.status(song.id)?.step === 'ready', 'the song to be ready');
			const before = steps.length;
			const saved: Recording[] = [];
			const changed: string[] = [];
			const desk = {
				prep: async () => prep,
				song: async (id: string) => (id === song.id ? song : null),
				worker: async () => machines.current,
				save: async (_id: string, pick: Recording) => void saved.push(pick),
				saved: async () => saved.at(-1) ?? null,
				changed: async (s: Song) => void changed.push(s.id),
				oembed: async (video: string) =>
					video === PICK ? { status: 200, body: { title: 'Dancing Queen (Official Audio)', author_name: 'ABBA' } } : { status: 404, body: null }
			};
			const ask = (body: unknown) => handleRecording(new Request('https://relay.test/api/prep/recording', { method: 'POST', body: JSON.stringify(body) }), new URL('https://relay.test/api/prep/recording'), desk);
			const missing = (await ask({ songId: song.id, video: 'aaaaaaaaaaa' })).status;
			const okay = (await ask({ songId: song.id, video: PICK })).status;
			// The song starts over at once: waiting, and not playable from the old files.
			const waitingRightAway = steps.slice(before).find((step) => step !== 'ready playable');
			await until(() => prep.status(song.id)?.step === 'ready', 'the song to be ready again');
			const list = await handleRecording(
				new Request('https://relay.test/api/prep/recording/choices', { method: 'POST', body: JSON.stringify({ song }) }),
				new URL('https://relay.test/api/prep/recording/choices'),
				desk
			);
			const choices = (await list.json()) as { inUse: Recording; others: Recording[]; searched: boolean };
			return {
				missing,
				okay,
				waitingRightAway,
				saved,
				changed,
				source: prep.status(song.id)?.source,
				youtube: machines.current.submitted.map((spec) => spec.youtube),
				removed: machines.current.removed,
				inUse: choices.inUse.ref,
				others: choices.others.map((r) => r.ref),
				searched: choices.searched,
				searches: machines.current.searches
			};
		});
		expect(result.missing).toBe(404);
		expect(result.okay).toBe(200);
		expect(result.waitingRightAway).toBe('waiting');
		expect(result.saved).toEqual([{ ref: PICK, title: 'Dancing Queen (Official Audio)', channel: 'ABBA', duration: null, kind: 'other' }]);
		expect(result.changed).toEqual([song.id]);
		expect(result.youtube).toEqual([VIDEO, PICK]);
		expect(result.source).toMatchObject({ ref: PICK, picked: true, channel: 'ABBA' });
		expect(result.source?.duration).toBeUndefined();
		// The first upload is offered back, from the song's own search; nothing was searched again.
		expect(result.inUse).toBe(PICK);
		expect(result.others).toEqual([VIDEO]);
		expect(result.searched).toBe(true);
		expect(result.searches).toBe(1);
	});

	it("finds the recording with the relay's own search, and asks the machine only when that finds nothing fitting or fails", async () => {
		const RELAY = 'relayAAAAAA';
		const relay = (answer: () => Promise<YouTubeFound[]>): UploadSearch & { asked: number } => {
			const search = { id: 'youtube-search', asked: 0, search: () => (search.asked++, answer()) };
			return search;
		};
		const run = (search: UploadSearch) =>
			inRoom(async (storage) => {
				const machines = new FakeMachines([finishes]);
				const prep = await RoomPrep.open({ ...options(storage, machines).o, search });
				prep.want([song]);
				await until(() => prep.status(song.id)?.step === 'ready', 'the song to be ready');
				return { youtube: machines.current.submitted[0].youtube, machineSearches: machines.current.searches, others: prep.keptRecordings(song.id).map((r) => r.ref) };
			});
		const fits = relay(async () => [{ id: RELAY, title: song.title, channel: `${song.artist} - Topic`, duration: 231 }]);
		expect(await run(fits)).toEqual({ youtube: RELAY, machineSearches: 0, others: [] });
		expect(fits.asked).toBe(1);
		// A cover of the wrong length is no match: the machine's search is asked too, and the sheet
		// can offer what either found.
		const wrong = relay(async () => [{ id: RELAY, title: `${song.title} (Live)`, channel: 'Somebody', duration: 600 }]);
		expect(await run(wrong)).toMatchObject({ youtube: VIDEO, machineSearches: 1 });
		const refused = relay(() => Promise.reject(new Error('YouTube search from the relay answered 403')));
		expect(await run(refused)).toMatchObject({ youtube: VIDEO, machineSearches: 1 });
	});

	it("offers other recordings from the relay's search when no machine is running", async () => {
		const other: Song = { ...song, id: 'deezer:2', title: 'Waterloo' };
		const result = await inRoom(async (storage) => {
			const machines = new FakeMachines([finishes]);
			let fails = false;
			const search = {
				id: 'youtube-search',
				asked: 0,
				search: async (title: string, artist: string) => {
					search.asked++;
					if (fails) throw new Error('YouTube search from the relay answered 403');
					return [
						{ id: 'topicAAAAAA', title, channel: `${artist} - Topic`, duration: 231 },
						{ id: 'videoBBBBBB', title: `${artist} - ${title} (Official Music Video)`, channel: artist, duration: 233 }
					];
				}
			};
			const prep = await RoomPrep.open({ ...options(storage, machines).o, search });
			const saved = new Map<string, Recording>();
			const logged: string[] = [];
			const desk = {
				prep: async () => prep,
				song: async () => null,
				worker: async () => null,
				save: async (id: string, pick: Recording) => void saved.set(id, pick),
				saved: async (id: string) => saved.get(id) ?? null,
				changed: async () => undefined,
				linked: { id: 'test', find: async () => ['ueLKoC0wFJo'] },
				oembed: async () => ({ status: 200, body: { title: 'ABBA - Waterloo (Official Music Video)', author_name: 'ABBA' } }),
				log: (message: string) => void logged.push(message)
			};
			const post = (path: string, body: unknown) => handleRecording(new Request(`https://relay.test${path}`, { method: 'POST', body: JSON.stringify(body) }), new URL(`https://relay.test${path}`), desk);
			type Choices = { others: Recording[]; searched: boolean };
			const first = (await (await post('/api/prep/recording/choices', { song: other })).json()) as Choices;
			const again = (await (await post('/api/prep/recording/choices', { song: other })).json()) as Choices;
			const askedForList = search.asked;
			// Picking one of the list, or a pasted link, searches nothing.
			const ok = (await post('/api/prep/recording', { songId: other.id, video: 'videoBBBBBB', song: other })).status;
			const pasted = (await post('/api/prep/recording', { songId: other.id, video: 'zyxwvutsrqp', song: other })).status;
			const askedAfterPicks = search.asked;
			// A song the relay cannot search for: MusicBrainz's links stand in.
			fails = true;
			const third: Song = { ...song, id: 'deezer:3', title: 'Fernando' };
			const failed = (await (await post('/api/prep/recording/choices', { song: third })).json()) as Choices;
			return { first, again, askedForList, ok, pasted, askedAfterPicks, failed, logged, submitted: machines.current.submitted.length, machineSearches: machines.current.searches };
		});
		expect(result.first.searched).toBe(true);
		expect(result.first.others.map((r) => r.ref)).toEqual(['topicAAAAAA', 'videoBBBBBB']);
		expect(result.again).toEqual(result.first);
		expect(result.askedForList).toBe(1);
		expect(result.ok).toBe(200);
		expect(result.pasted).toBe(200);
		expect(result.askedAfterPicks).toBe(1);
		expect(result.failed.searched).toBe(false);
		expect(result.failed.others.map((r) => r.ref)).toEqual(['ueLKoC0wFJo']);
		expect(result.logged.some((line) => line.includes('answered 403'))).toBe(true);
		// Nothing was rented or sent for any of it.
		expect(result.submitted).toBe(0);
		expect(result.machineSearches).toBe(0);
	});

	it('uses the pick the host made in an earlier room, with no search', async () => {
		const PICK = 'zyxwvutsrqp';
		const result = await inRoom(async (storage) => {
			const machines = new FakeMachines([finishes]);
			const { o } = options(storage, machines);
			const prep = await RoomPrep.open({ ...o, picked: async () => ({ ref: PICK, title: 'Dancing Queen', channel: 'ABBA', duration: 230, kind: 'official-audio' }) });
			prep.want([song]);
			await until(() => prep.status(song.id)?.step === 'ready', 'the song to be ready');
			return { youtube: machines.current.submitted[0].youtube, searches: machines.current.searches, source: prep.status(song.id)?.source };
		});
		expect(result.youtube).toBe(PICK);
		expect(result.searches).toBe(0);
		expect(result.source).toMatchObject({ ref: PICK, picked: true, duration: 230 });
	});

	it('keeps the pick for a song from its song page that the room has not prepared, and offers it as in use', async () => {
		const PICK = 'zyxwvutsrqp';
		const other: Song = { ...song, id: 'deezer:2', title: 'Waterloo' };
		const result = await inRoom(async (storage) => {
			const machines = new FakeMachines([finishes]);
			const prep = await RoomPrep.open(options(storage, machines).o);
			const saved = new Map<string, Recording>();
			const desk = {
				prep: async () => prep,
				song: async () => null,
				worker: async () => null,
				save: async (id: string, pick: Recording) => void saved.set(id, pick),
				saved: async (id: string) => saved.get(id) ?? null,
				changed: async () => undefined,
				// MusicBrainz links two videos to the song; YouTube no longer has the second.
				linked: { id: 'test', find: async () => ['ueLKoC0wFJo', 'gone0000000'] },
				oembed: async (video: string) =>
					video === 'gone0000000'
						? { status: 404, body: null }
						: { status: 200, body: { title: video === PICK ? 'ABBA - Waterloo' : 'ABBA - Waterloo (Official Music Video)', author_name: 'ABBA' } }
			};
			const post = (path: string, body: unknown) => handleRecording(new Request(`https://relay.test${path}`, { method: 'POST', body: JSON.stringify(body) }), new URL(`https://relay.test${path}`), desk);
			const before = (await (await post('/api/prep/recording/choices', { song: other })).json()) as { inUse: Recording | null; others: Recording[]; searched: boolean };
			const ok = (await post('/api/prep/recording', { songId: other.id, video: PICK, song: other })).status;
			const after = (await (await post('/api/prep/recording/choices', { song: other })).json()) as { inUse: Recording | null };
			const mismatch = (await post('/api/prep/recording', { songId: 'deezer:9', video: PICK, song: other })).status;
			return { before, ok, after, mismatch, status: prep.status(other.id), submitted: machines.current.submitted.length };
		});
		// No machine is running and this room has no search of its own, so YouTube was not searched:
		// the sheet offers what MusicBrainz links to the song, says search is not available, and
		// offers the link box.
		expect(result.before.inUse).toBeNull();
		expect(result.before.searched).toBe(false);
		expect(result.before.others).toEqual([{ ref: 'ueLKoC0wFJo', title: 'ABBA - Waterloo (Official Music Video)', channel: 'ABBA', duration: null, kind: 'music-video' }]);
		expect(result.ok).toBe(200);
		expect(result.after.inUse).toMatchObject({ ref: PICK, title: 'ABBA - Waterloo' });
		expect(result.mismatch).toBe(400);
		// Not prepared in this room: nothing is sent until the song is queued.
		expect(result.status).toBeUndefined();
		expect(result.submitted).toBe(0);
	});
});
