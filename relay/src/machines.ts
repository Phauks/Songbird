/**
 * The night's rented GPU machine, run by the room (plan step 4,
 * https://claude.ai/artifact/2ERg9XPKdT5xdcpAhNU27r). Every song is prepared on one (Trevor,
 * 2026-12-04: "we have moved to total rental"). The room's Durable Object rents it;
 * the rules are in src/lib/core/prep/rented-gpu.ts, and the providers are
 * relay/src/gpu-providers.ts.
 *
 * - The machine connects out to the room (processor/src/tunnel.rs) with a one-off token made
 *   when it is rented; only the token's hash is kept. The room reaches the worker over that
 *   socket (src/machine-link.ts). Nothing listens on the machine.
 * - The key, the settings and what was learned about machines (gpu-history.ts) are the host's
 *   and live in the host's object (src/gpu.ts); the room asks for them when it needs them.
 * - What the machines are doing is kept in the room's storage after every change, so a room that
 *   wakes after the object was moved or restarted carries on with the same machines.
 * - `tick` runs from the room's alarm, every 30 s while a machine is up or starting.
 *
 * Failsafes: `tick` stops the machine at the host's hour, idle and money limits and
 * gives up on a machine that does not start; the room stops it when the night ends; and the
 * machine deletes itself at its own limits (workerTimers, the start script in relay/src/vast.ts).
 */
import type { GpuOffer, GpuRental, RentedMachine, WorkerLaunch } from '../../src/lib/core/ports.ts';
import {
	cannotStart,
	failsafe,
	machineChoice,
	runCost,
	isRateLimited,
	gpuTier,
	hourlyCost,
	machineLabel,
	offerSearches,
	widerSearch,
	pastStartDeadline,
	preferences,
	raceSize,
	rankOffers,
	separationPlace,
	songDataGb,
	spentTonight,
	WORKER_DISK_GB,
	workerArgs,
	workerReadiness,
	workerTimers,
	type GpuProblem,
	type MachineClock,
	type MachinePhase,
	type MachineRun,
	type RentedGpuSettings,
	type RentedGpuStatus,
	HELD_ROUTE,
	type StopReason
} from '../../src/lib/core/prep/rented-gpu.ts';
import { hostsToAvoid, quickMachines, recordFailure, recordReady, type GpuHistory } from '../../src/lib/core/prep/gpu-history.ts';
import { bundleUrls, WORKER_PROFILE, workerImage, type WorkerProfile } from '../../src/lib/core/prep/worker-profile.ts';
import { APP_VERSION } from '../../src/lib/core/updates/version.ts';
import { resolveBundle } from './worker-bundle.ts';
import type { GpuProvider } from './gpu-providers.ts';
import type { WorkerApi } from './machine-link.ts';
import { helloProblem, missedHello, parseMachineReport, type HelloProblem, type StartStep } from '../../src/lib/core/prep/machine-report.ts';
import {
	addEvent,
	CONSOLE_LINES,
	downloadLine,
	latestStart, newChecks, offerHardware, startStage, usualReadySeconds, type DropReason, type RentalEvent, type RentalStatus, type WorkActivity } from '../../src/lib/core/prep/rental-log.ts';

/** What the room keeps about its machines. */
export interface MachinesStored {
	phase: MachinePhase;
	/** The machine songs go to, once one is ready. */
	machine: MachineRecord | null;
	/** Machines rented at once while starting (worker/profile.json, machine.race). */
	candidates: MachineRecord[];
	/** Offers not yet tried for this start, best first. */
	offers: GpuOffer[];
	bundle: WorkerLaunch['bundle'] | null;
	startingSince: number;
	/** Every machine of the night, for tonight's spending. */
	runs: MachineRun[];
	/**
	 * Machines the room let go of whose delete did not go through (the provider did not answer,
	 * or the host's key could not be read). Each alarm tries them again until they are gone, so a
	 * machine nobody uses is not left running on its own timers alone.
	 */
	undeleted?: (Pick<MachineRecord, 'id' | 'provider'> & { since: number })[];
	lastStop?: RentedGpuStatus['lastStop'];
	/**
	 * Set by the stops in HOLDING_STOPS, such as the host's Stop now: no machine starts for the
	 * songs already waiting, only for the next song or when the host presses Start ("It starts
	 * again with the next song", gpu_next_song). Without it song prep started one within seconds.
	 */
	held?: boolean;
	problem?: RentedGpuStatus['problem'];
	/** What happened while starting and since, for the host's console (src/lib/core/prep/rental-log.ts). */
	events?: RentalEvent[];
	/** Pages of older lines ever archived for the exported console, each under `logPageKey`. */
	logPages?: number;
}

export interface MachineRecord {
	id: string;
	provider: string;
	offer: GpuOffer;
	clock: MachineClock;
	/** Its place in `runs`. */
	run: number;
	/** SHA-256 of the token the machine connects with. */
	tokenHash: string;
	songs: number;
	/** What the start script said first of all (src/lib/core/prep/machine-report.ts). */
	hello?: { at: number; gpu?: string; freeGb?: number; problem?: HelloProblem; error?: string };
	/** The start-up step it reported last. */
	step?: { name: StartStep; at: number; bytes?: number; total?: number };
	/** The start-up checks and downloads already in the console. */
	checksLogged?: string[];
}

/** The host's side, from the host's object (src/gpu.ts). */
export interface HostGpu {
	settings: RentedGpuSettings;
	/** The provider's key, or null when none is kept. */
	key: string | null;
	/** The provider refused the key at the last check. */
	refused: boolean;
}

export interface MachinesOptions {
	/** Where the room keeps `MachinesStored`; tests pass a map. */
	storage: { get<T>(key: string): Promise<T | undefined>; put<T>(key: string, value: T): Promise<void> };
	host: () => Promise<HostGpu>;
	/** The host's Separation model, which a machine installs at start (src/song-parts-settings.ts). */
	partsModel?: () => Promise<string>;
	history: () => Promise<GpuHistory>;
	saveHistory: (change: (history: GpuHistory) => GpuHistory) => Promise<void>;
	/** The worker of one machine, over its socket once it has connected. */
	worker: (machineId: string) => (WorkerApi & { readonly connected: boolean }) | null;
	/** `wss://…/_relay/machine/<CODE>`, where the machine connects to. */
	roomUrl: string;
	/** Names tonight's machines, so the room only ever deletes its own. */
	label: string;
	newToken: () => Promise<{ token: string; hash: string }>;
	providers: readonly GpuProvider[];
	now?: () => number;
	log?: (message: string, detail?: unknown) => void;
	profile?: WorkerProfile;
	resolveBundle?: (urls: readonly string[]) => Promise<WorkerLaunch['bundle']>;
	/** Development overrides (the Worker's GPU_BUNDLE_URL and GPU_IMAGE). */
	bundleUrl?: string;
	image?: string;
	/** How long `worker()` waits between looks while a machine starts (tests make it short). */
	waitStepMs?: number;
}

/** The worker for tonight's songs, or why there is none. */
export type WorkerRoute = { place: 'rented'; client: WorkerApi; machine: string } | { place: 'none'; why: string };

const STORE_KEY = 'machines';
/** Where an archived page of console lines is kept (rental-log.ts, addEvent); the room deletes them all when it ends. */
const logPageKey = (page: number) => `machines-log-${page}`;
/** After a machine fails to start, songs wait this long before another try. */
const RETRY_AFTER_MS = 10 * 60_000;

/** Stops after which no machine starts for the songs already waiting (MachinesStored.held): the host's Stop now, the hour limit, the room closing and a sign-out. */
const HOLDING_STOPS: ReadonlySet<StopReason> = new Set(['host', 'max-hours', 'closing', 'signed-out']);
export const emptyMachines = (): MachinesStored => ({ phase: 'none', machine: null, candidates: [], offers: [], bundle: null, startingSince: 0, runs: [] });

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class RoomMachines {
	#s: MachinesStored | null = null;
	#starting: Promise<void> | null = null;
	/** One tick at a time; a second waits for the first. */
	#ticking: Promise<void> | null = null;
	/** Console pages to archive with the next save. */
	#archive: { page: number; events: RentalEvent[] }[] = [];

	constructor(private readonly o: MachinesOptions) {}

	get #now() {
		return this.o.now?.() ?? Date.now();
	}

	get #profile(): WorkerProfile {
		return this.o.profile ?? WORKER_PROFILE;
	}

	async #load(): Promise<MachinesStored> {
		this.#s ??= { ...emptyMachines(), ...((await this.o.storage.get<MachinesStored>(STORE_KEY)) ?? {}) };
		return this.#s;
	}

	async #save(): Promise<void> {
		for (const page of this.#archive.splice(0)) await this.o.storage.put(logPageKey(page.page), page.events);
		if (this.#s) await this.o.storage.put(STORE_KEY, this.#s);
	}

	#provider(settings: RentedGpuSettings): GpuProvider | undefined {
		return this.o.providers.find((p) => p.id === settings.provider);
	}

	#rental(record: Pick<MachineRecord, 'provider'>, key: string): GpuRental | null {
		return this.o.providers.find((p) => p.id === record.provider)?.create(key) ?? null;
	}

	#spent(s: MachinesStored): number {
		return spentTonight(s.runs, this.#now);
	}

	#fail(s: MachinesStored, code: GpuProblem, detail?: unknown) {
		s.problem = { code, detail: detail === undefined ? undefined : errorText(detail), at: this.#now };
		this.o.log?.(`rented GPU: ${code}`, detail === undefined ? undefined : errorText(detail));
	}

	#log(s: MachinesStored, event: RentalEvent) {
		const added = addEvent(s.events ?? [], event);
		s.events = added.events;
		if (added.archived) {
			const page = s.logPages ?? 0;
			this.#archive.push({ page, events: added.archived });
			s.logPages = page + 1;
		}
	}

	/** Every console line kept, oldest first: the archive's pages, then the room's own (for the export). */
	async consoleLog(): Promise<RentalEvent[]> {
		const s = await this.#load();
		const numbers = Array.from({ length: s.logPages ?? 0 }, (_, page) => page);
		const pages = await Promise.all(
			numbers.map(async (page) => this.#archive.find((p) => p.page === page)?.events ?? (await this.o.storage.get<RentalEvent[]>(logPageKey(page))) ?? [])
		);
		return [...pages.flat(), ...(s.events ?? [])];
	}

	/** Whether a machine is up or starting, so the room keeps its alarm coming. */
	async active(): Promise<boolean> {
		const s = await this.#load();
		return !!s.machine || s.candidates.length > 0 || !!s.undeleted?.length;
	}

	/** Whether machines are racing to be ready, so the room follows them more often (room.ts). */
	async starting(): Promise<boolean> {
		const s = await this.#load();
		return s.candidates.length > 0;
	}

	/** The room's part of the Rented GPU card: what the machines are doing tonight. */
	async status(): Promise<Pick<RentedGpuStatus, 'phase' | 'machine' | 'spentTonight' | 'lastStop' | 'problem' | 'rental'>> {
		const s = await this.#load();
		const rental = await this.#rentalStatus(s);
		const m = s.machine ?? s.candidates[0];
		return {
			phase: s.phase,
			machine: m
				? {
						id: m.id,
						gpu: m.offer.gpu,
						hardware: offerHardware(m.offer),
						place: m.offer.place,
						dollarsPerHour: s.runs[m.run]?.dollarsPerHour ?? hourlyCost(m.offer),
						downloadDollarsPerGb: m.offer.downloadDollarsPerGb,
						uploadDollarsPerGb: m.offer.uploadDollarsPerGb,
						startedAt: m.clock.startedAt,
						readyAt: m.clock.readyAt,
						songs: m.songs
					}
				: undefined,
			spentTonight: this.#spent(s),
			lastStop: s.lastStop,
			problem: s.problem,
			...(rental ? { rental } : {})
		};
	}

	/** The start-up summary and console, while machines start and after a start that failed. */
	async #rentalStatus(s: MachinesStored): Promise<RentalStatus | null> {
		const events = latestStart(s.events ?? []).slice(-CONSOLE_LINES);
		if (!events.length) return null;
		const history = await this.o.history().catch(() => null);
		const now = this.#now;
		return {
			since: s.startingSince,
			now,
			machines: s.candidates.map((c) => ({
				id: c.id,
				gpu: c.offer.gpu,
				place: c.offer.place,
				dollarsPerHour: s.runs[c.run]?.dollarsPerHour ?? hourlyCost(c.offer),
				startedAt: c.clock.startedAt,
				hardware: offerHardware(c.offer),
				...startStage({ hello: c.hello, step: c.step })
			})),
			usualSeconds: history ? usualReadySeconds(Object.values(history.machines).map((m) => m.readySeconds)) : null,
			cost: s.runs.filter((run) => run.startedAt >= s.startingSince).reduce((sum, run) => sum + runCost(run, now), 0),
			events
		};
	}

	/** The machine a socket's token opens, if any: tonight's machine or one still starting. */
	async machineForToken(hash: string): Promise<string | null> {
		const s = await this.#load();
		return [s.machine, ...s.candidates].find((m) => m && m.tokenHash === hash)?.id ?? null;
	}

	/**
	 * A report from a starting machine's start script: its hello or a step. False when the token
	 * is not one of tonight's machines or the text is not a report. A hello that shows the machine
	 * will not do has it dropped on the next tick, which comes now.
	 */
	async report(hash: string, text: string): Promise<boolean> {
		const report = parseMachineReport(text);
		const s = await this.#load();
		const m = [s.machine, ...s.candidates].find((c) => c && c.tokenHash === hash);
		if (!report || !m) return false;
		if (report.kind === 'step') {
			const before = m.step;
			const beforePercent = before?.name === 'bundle' ? startStage({ step: before }).percent : undefined;
			const percent = report.step === 'bundle' ? startStage({ step: { name: 'bundle', bytes: report.bytes, total: report.total } }).percent : undefined;
			if (before?.name !== report.step || (report.step === 'bundle' && downloadLine(beforePercent, percent) && percent !== undefined))
				this.#log(s, { at: this.#now, code: 'step', machine: m.id, gpu: m.offer.gpu, step: report.step, ...(percent === undefined ? {} : { percent }) });
			m.step = { name: report.step, at: this.#now, ...(report.bytes === undefined ? {} : { bytes: report.bytes }), ...(report.total ? { total: report.total } : {}) };
			await this.#save();
			return true;
		}
		const host = await this.o.host();
		const problem = helloProblem(report, m.offer.gpu, gpuTier(host.settings).minVramGb) ?? undefined;
		const gpu = report.gpus[0];
		m.hello = {
			at: this.#now,
			...(gpu ? { gpu: gpu.name, freeGb: Math.max(0, gpu.totalGb - gpu.usedGb) } : {}),
			...(problem ? { problem } : {}),
			...(report.error ? { error: report.error } : {})
		};
		this.#log(s, {
			at: this.#now,
			code: 'hello',
			machine: m.id,
			gpu: m.offer.gpu,
			...(m.hello.freeGb === undefined ? {} : { freeGb: Math.round(m.hello.freeGb) }),
			...(report.gpus.length ? { gpus: report.gpus } : {}),
			...(report.system ? { system: report.system } : {})
		});
		await this.#save();
		this.o.log?.(`rented GPU: hello from ${m.offer.gpu}${problem ? ` (${problem})` : ''}`, { id: m.id, gpus: report.gpus, error: report.error });
		if (problem && s.candidates.includes(m)) void this.tick();
		return true;
	}

	/** Rent a machine unless one is up or on its way. Never throws; problems land in status. */
	start(): Promise<void> {
		this.#starting ??= this.#start().finally(() => {
			this.#starting = null;
		});
		return this.#starting;
	}

	/** The host's Start button: try now, even after a failure. */
	async startNow(): Promise<void> {
		const s = await this.#load();
		if (s.phase === 'failed') s.phase = 'none';
		delete s.held;
		return this.start();
	}

	/** A new song came: a machine the host stopped may start again for it (MachinesStored.held). */
	async release(): Promise<void> {
		const s = await this.#load();
		if (!s.held) return;
		delete s.held;
		await this.#save();
	}

	async #start(): Promise<void> {
		const s = await this.#load();
		if (s.machine || s.candidates.length) return;
		const host = await this.o.host();
		const provider = this.#provider(host.settings);
		const blocked = cannotStart(host.settings, this.#spent(s), !!host.key && !host.refused);
		if (blocked || !host.key || !provider) {
			if (blocked === 'no-key' || blocked === 'budget') this.#fail(s, host.refused ? 'key-refused' : blocked);
			await this.#save();
			return;
		}
		s.problem = undefined;
		s.phase = 'starting';
		s.startingSince = this.#now;
		this.#log(s, { at: this.#now, code: 'search', price: machineChoice(host.settings).maxDollarsPerHour, countries: host.settings.countries });
		await this.#save();
		const rental = provider.create(host.key);
		try {
			const history = await this.o.history();
			const prefs = preferences(host.settings, quickMachines(history, this.#now), hostsToAvoid(history, this.#now, this.#profile.machine.avoidHostDays));
			const [offers, bundle] = await Promise.all([this.#search(rental, host.settings, prefs), this.#bundle()]);
			this.#log(s, offers.length ? { at: this.#now, code: 'found', count: offers.length } : { at: this.#now, code: 'none-found' });
			if (!offers.length) {
				s.phase = 'failed';
				this.#fail(s, 'no-offer');
				return;
			}
			if (!bundle.ok) {
				s.phase = 'failed';
				this.#fail(s, 'no-worker', bundle.error);
				return;
			}
			s.offers = offers;
			s.bundle = bundle.bundle;
			const error = await this.#topUp(s, host, provider.id, rental);
			if (!s.candidates.length) {
				s.offers = [];
				s.phase = 'failed';
				this.#fail(s, 'start-failed', error);
			}
		} catch (error) {
			s.phase = 'failed';
			this.#fail(s, isRateLimited(error) ? 'search-limit' : 'start-failed', error);
		} finally {
			await this.#save();
		}
	}

	/** Every offer that fits, best first; only the general search must answer. */
	async #search(rental: GpuRental, settings: RentedGpuSettings, prefs: ReturnType<typeof preferences>): Promise<GpuOffer[]> {
		const searches = offerSearches(settings, prefs);
		const [general, ...preferred] = await Promise.allSettled(searches.map((filter) => rental.offers(filter)));
		if (general.status === 'rejected') throw general.reason;
		const wider = widerSearch(settings, searches[0]!, general.value.length);
		const more = wider ? await rental.offers(wider).catch(() => []) : [];
		const found = [...general.value, ...more, ...preferred.flatMap((result) => (result.status === 'fulfilled' ? result.value : []))];
		return rankOffers(found, settings, prefs);
	}

	async #bundle(): Promise<{ ok: true; bundle: WorkerLaunch['bundle'] } | { ok: false; error: unknown }> {
		const urls = bundleUrls(this.#profile, APP_VERSION, this.o.bundleUrl);
		if (!urls.length) return { ok: false, error: 'GPU_BUNDLE_URL is not an https address' };
		try {
			return { ok: true, bundle: await (this.o.resolveBundle ?? resolveBundle)(urls) };
		} catch (error) {
			return { ok: false, error };
		}
	}

	/** Rent from the offers until the race is full or they run out; the last error, if any. */
	async #topUp(s: MachinesStored, host: HostGpu, providerId: string, rental: GpuRental): Promise<unknown> {
		let lastError: unknown;
		const { race, raceExtraAfterSeconds } = this.#profile.machine;
		const size = raceSize(host.settings.raceMachines, race, raceExtraAfterSeconds, s.startingSince, this.#now);
		while (s.candidates.length < size && s.bundle) {
			const offer = s.offers.shift();
			if (!offer) break;
			try {
				s.candidates.push(await this.#rent(s, host, providerId, rental, offer, s.bundle));
				await this.#save();
			} catch (error) {
				lastError = error;
				this.#log(s, { at: this.#now, code: 'rent-failed', gpu: offer.gpu, place: offer.place });
				this.o.log?.(`rented GPU: could not rent ${offer.gpu} in ${offer.place}`, errorText(error));
			}
		}
		return lastError;
	}

	async #rent(s: MachinesStored, host: HostGpu, providerId: string, rental: GpuRental, offer: GpuOffer, bundle: WorkerLaunch['bundle']): Promise<MachineRecord> {
		const { token, hash } = await this.o.newToken();
		const partsModel = await this.o.partsModel?.().catch(() => undefined);
		const machine = await rental.start(offer, {
			label: this.o.label,
			image: workerImage(this.#profile, this.o.image),
			bundle,
			diskGb: WORKER_DISK_GB,
			workerArgs: workerArgs(host.settings, '/tmp/songbird'),
			...(partsModel ? { partsModel } : {}),
			link: { roomUrl: this.o.roomUrl, token },
			hardStopSeconds: workerTimers(host.settings).hardStopSeconds
		});
		const now = this.#now;
		s.runs.push({ startedAt: now, dollarsPerHour: hourlyCost(offer) });
		this.#log(s, { at: now, code: 'rented', machine: machine.id, gpu: offer.gpu, place: offer.place, price: hourlyCost(offer), hardware: offerHardware(offer), ...(offer.specs ? { specs: offer.specs } : {}) });
		this.o.log?.(`rented GPU: renting ${offer.gpu} in ${offer.place}`, { id: machine.id });
		return { id: machine.id, provider: providerId, offer, clock: { startedAt: now, lastJobAt: now, busy: false }, run: s.runs.length - 1, tokenHash: hash, songs: 0 };
	}

	#endRun(s: MachinesStored, m: MachineRecord) {
		const run = s.runs[m.run];
		if (run) run.endedAt ??= this.#now;
	}

	/** Delete a machine that is still starting. Never throws. With `blame`, its host is skipped a while. */
	async #drop(s: MachinesStored, key: string | null, m: MachineRecord, reason: DropReason, why: string, blame = false): Promise<void> {
		if (blame) await this.o.saveHistory((h) => recordFailure(h, m.offer.hostId, why, this.#now));
		s.candidates = s.candidates.filter((c) => c.id !== m.id);
		this.#endRun(s, m);
		const run = s.runs[m.run];
		this.#log(s, { at: this.#now, code: 'dropped', machine: m.id, gpu: m.offer.gpu, why: reason, cost: run ? runCost(run, this.#now) : 0 });
		await this.#save();
		if (await this.#delete(s, key, m)) this.o.log?.(`rented GPU: deleted a starting machine (${why})`, { id: m.id });
	}

	/**
	 * Asks the provider to delete a machine. Never throws. When it cannot be asked (no key) or the
	 * delete fails, the machine is kept in `undeleted` for the next alarm to try again. The caller saves.
	 */
	async #delete(s: MachinesStored, key: string | null, m: Pick<MachineRecord, 'id' | 'provider'>): Promise<boolean> {
		const rental = key ? this.#rental(m, key) : null;
		try {
			if (rental) {
				await rental.stop(m.id);
				s.undeleted = s.undeleted?.filter((u) => u.id !== m.id);
				return true;
			}
			this.o.log?.('rented GPU: no key to delete a machine with; trying again later', { id: m.id });
		} catch (error) {
			this.#fail(s, 'provider', error);
		}
		if (!s.undeleted?.some((u) => u.id === m.id)) s.undeleted = [...(s.undeleted ?? []), { id: m.id, provider: m.provider, since: this.#now }];
		return false;
	}

	/**
	 * Tries again to delete the machines whose delete failed. One the provider no longer has is
	 * forgotten, and so is one whose own idle timer has ended it by now: the worker deletes its
	 * machine after the host's idle limit plus five minutes with no song (`workerLimits` in
	 * src/lib/core/prep/rented-gpu.ts), and a machine the room let go of gets no more songs.
	 */
	async #retryDeletes(s: MachinesStored, host: HostGpu): Promise<void> {
		const ownTimerMs = (host.settings.idleMinutes * 60 + 600) * 1000;
		for (const u of [...(s.undeleted ?? [])]) {
			if (await this.#delete(s, host.key, u)) {
				this.o.log?.('rented GPU: deleted a machine on a later try', { id: u.id });
				continue;
			}
			let gone = this.#now - u.since > ownTimerMs;
			// The first delete may have worked though its answer was lost: ask whether it is gone.
			try {
				const rental = host.key ? this.#rental(u, host.key) : null;
				if (rental && (await rental.status(u.id)).state === 'stopped') gone = true;
			} catch {
				// Still unknown: try again on the next alarm.
			}
			if (gone) s.undeleted = s.undeleted?.filter((x) => x.id !== u.id);
		}
		await this.#save();
	}

	/** Follow the starting machines: keep the first whose worker is ready, delete the rest. */
	async #watchStarting(s: MachinesStored, host: HostGpu): Promise<void> {
		const { startDeadlineSeconds: deadline, helloSeconds } = this.#profile.machine;
		const key = host.key;
		for (const c of [...s.candidates]) {
			if (pastStartDeadline(c.clock, this.#now, deadline)) {
				await this.#drop(s, key, c, 'too-slow', `not ready after ${deadline} s`, true);
				continue;
			}
			// The hello check (Trevor, 2026-12-04: "check if they would stall from the get-go").
			if (c.hello?.problem) {
				await this.#drop(s, key, c, c.hello.problem, `hello: ${c.hello.problem}${c.hello.error ? ` (${c.hello.error})` : ''}`, true);
				continue;
			}
			if (missedHello({ startedAt: c.clock.startedAt, helloAt: c.hello?.at }, this.#now, helloSeconds)) {
				await this.#drop(s, key, c, 'no-hello', `no hello after ${helloSeconds} s`, true);
				continue;
			}
			const rental = key ? this.#rental(c, key) : null;
			if (!rental) continue;
			let machine: RentedMachine;
			try {
				machine = await rental.status(c.id);
			} catch (error) {
				this.#fail(s, 'provider', error);
				continue;
			}
			if (machine.state === 'failed' || machine.state === 'stopped') {
				await this.#drop(s, key, c, 'machine-failed', machine.message ?? machine.state, machine.state === 'failed');
				continue;
			}
			const worker = this.o.worker(c.id);
			if (!worker?.connected) continue; // Still fetching its programs; the deadline covers a hang.
			let health: unknown;
			try {
				health = await worker.health();
			} catch {
				continue;
			}
			for (const done of newChecks(health, c.checksLogged ?? [])) {
				c.checksLogged = [...(c.checksLogged ?? []), done.check];
				this.#log(s, { at: this.#now, code: 'check', machine: c.id, gpu: c.offer.gpu, ...done });
			}
			// Ready means models, engine warm-up and a YouTube check done (docs/vast-host-study.md).
			const readiness = workerReadiness(health);
			if (readiness === 'pending') continue;
			if (readiness === 'failed') {
				const checks = (health as { checks?: Record<string, string> }).checks ?? {};
				const failed = Object.entries(checks).filter(([, v]) => v !== 'ok' && v !== 'pending');
				await this.#drop(s, key, c, 'checks-failed', `start-up check failed: ${failed.map(([k, v]) => `${k} ${v}`).join('; ')}`, true);
				continue;
			}
			for (const other of [...s.candidates]) if (other.id !== c.id) await this.#drop(s, key, other, 'lost-race', 'another machine was ready first');
			s.candidates = [];
			s.offers = [];
			c.clock.readyAt = this.#now;
			c.clock.lastJobAt = this.#now;
			await this.o.saveHistory((h) => recordReady(h, c.offer.machineId, (this.#now - c.clock.startedAt) / 1000, this.#now));
			s.machine = c;
			s.phase = 'ready';
			this.#log(s, { at: this.#now, code: 'ready', machine: c.id, gpu: c.offer.gpu, seconds: Math.round((this.#now - c.clock.startedAt) / 1000) });
			await this.#save();
			this.o.log?.('rented GPU: ready', { id: c.id, seconds: Math.round((this.#now - s.startingSince) / 1000) });
			return;
		}
		await this.#refill(s, host);
	}

	/** Rent offers until the race is full again; with none left starting, the start has failed. */
	async #refill(s: MachinesStored, host: HostGpu): Promise<void> {
		const provider = this.#provider(host.settings);
		const error = host.key && provider ? await this.#topUp(s, host, provider.id, provider.create(host.key)) : undefined;
		if (!s.candidates.length) {
			s.offers = [];
			s.phase = 'failed';
			this.#fail(s, 'start-failed', error ?? 'No machine started in time');
		}
		await this.#save();
	}

	/** Delete every machine. Never throws: a failure is logged, and the machines' own timers remain. */
	async stop(reason: StopReason): Promise<void> {
		await this.#starting;
		const s = await this.#load();
		const host = await this.o.host().catch(() => null);
		const key = host?.key ?? null;
		const m = s.machine;
		s.machine = null;
		s.offers = [];
		for (const c of [...s.candidates]) await this.#drop(s, key, c, 'stopped', reason);
		s.phase = reason === 'failed' || reason === 'start-timeout' ? 'failed' : 'none';
		if (HOLDING_STOPS.has(reason)) s.held = true;
		if (m) {
			this.#endRun(s, m);
			const run = s.runs[m.run];
			this.#log(s, { at: this.#now, code: 'stopped', machine: m.id, gpu: m.offer.gpu, reason, cost: run ? runCost(run, this.#now) : 0 });
			s.lastStop = { reason, at: this.#now };
			if (await this.#delete(s, key, m)) this.o.log?.(`rented GPU: stopped (${reason})`, { id: m.id, songs: m.songs });
		}
		await this.#save();
	}

	/** From the room's alarm: the failsafes, and following machines as they start. */
	tick(): Promise<void> {
		this.#ticking ??= this.#tick().finally(() => {
			this.#ticking = null;
		});
		return this.#ticking;
	}

	async #tick(): Promise<void> {
		if (this.#starting) return; // Still renting the first offers.
		const s = await this.#load();
		if (!s.machine && !s.candidates.length && !s.undeleted?.length) return;
		const host = await this.o.host();
		if (s.undeleted?.length) await this.#retryDeletes(s, host);
		if (s.candidates.length) {
			const starting: MachineClock = { startedAt: s.startingSince, lastJobAt: s.startingSince, busy: false };
			const reason = failsafe(starting, host.settings, this.#spent(s), this.#now);
			if (reason) return this.stop(reason);
			return this.#watchStarting(s, host);
		}
		const m = s.machine;
		if (!m) return;
		const reason = failsafe(m.clock, host.settings, this.#spent(s), this.#now);
		if (reason) return this.stop(reason);
	}

	/** The running machine's worker if it is connected now; never starts one (song facts use it). */
	async current(): Promise<WorkerApi | null> {
		const s = await this.#load();
		const worker = s.machine ? this.o.worker(s.machine.id) : null;
		return worker?.connected ? worker : null;
	}

	/** The worker for tonight's songs. Starts a machine when none is running and waits for it. */
	async worker(): Promise<WorkerRoute> {
		const step = this.o.waitStepMs ?? 5000;
		const host = await this.o.host();
		const s = await this.#load();
		// A failed start is tried again after a while rather than never.
		if (s.phase === 'failed' && (!s.problem || this.#now - s.problem.at > RETRY_AFTER_MS)) s.phase = 'none';
		for (;;) {
			if (s.held && !s.machine && !s.candidates.length) return { place: 'none', why: HELD_ROUTE };
			const reason = !s.machine && !s.candidates.length && !this.#starting ? cannotStart(host.settings, this.#spent(s), !!host.key && !host.refused) : null;
			if ((reason === 'no-key' || reason === 'budget') && s.problem?.code !== reason) {
				this.#fail(s, host.refused && reason === 'no-key' ? 'key-refused' : reason);
				await this.#save();
			}
			if (!reason && !s.machine && s.phase !== 'failed') void this.start();
			const place = separationPlace(s.phase, !!reason);
			const m = s.machine;
			const worker = m ? this.o.worker(m.id) : null;
			if (place === 'rented' && m && worker) return { place, client: worker, machine: m.id };
			if (place === 'none') return { place, why: reason ?? s.problem?.code ?? s.phase };
			await new Promise((resolve) => setTimeout(resolve, step));
			await this.tick();
		}
	}

	/** A line for the host's console from song prep, naming the machine at work. */
	async activity(event: WorkActivity): Promise<void> {
		const s = await this.#load();
		const m = s.machine;
		this.#log(s, { ...event, at: this.#now, ...(m ? { machine: m.id, gpu: m.offer.gpu } : {}) });
		await this.#save();
	}

	/** Songs are on the machine, or none are left; the idle clock runs only when none are. */
	async busy(active: boolean): Promise<void> {
		const s = await this.#load();
		if (!s.machine) return;
		s.machine.clock.busy = active;
		s.machine.clock.lastJobAt = this.#now;
		await this.#save();
	}

	/** A song came back; its data is added to tonight's cost. */
	async songDone(seconds: number): Promise<void> {
		const s = await this.#load();
		const m = s.machine;
		if (!m) return;
		m.clock.lastJobAt = this.#now;
		m.songs++;
		const run = s.runs[m.run];
		if (run) {
			const data = songDataGb(seconds);
			run.dataDollars = (run.dataDollars ?? 0) + data.up * m.offer.uploadDollarsPerGb + data.down * m.offer.downloadDollarsPerGb;
		}
		await this.#save();
	}

	/**
	 * The machine stopped answering, or the host said a song is not loading: delete it, skip its
	 * host for a while, and let the next `worker()` rent a fresh one (Trevor, 2026-12-04:
	 * "basically force a gpu swap").
	 */
	async replace(machine: string, why: string): Promise<void> {
		const s = await this.#load();
		const m = s.machine;
		if (!m || m.id !== machine) return;
		await this.o.saveHistory((h) => recordFailure(h, m.offer.hostId, why, this.#now));
		this.#fail(s, 'unreachable', why);
		await this.stop('failed');
		s.phase = 'none';
		await this.#save();
	}

	/**
	 * The host let one machine go from the console (Trevor, 2026-12-12: "individually punt a gpu").
	 * A starting one is deleted and its host skipped a while, and the start rents the next offer
	 * on the following alarm, as after any other drop. The machine at work is deleted and a fresh
	 * one started; with songs on it, the room asks song prep to move them first (prep.swapMachine),
	 * which comes back here through `replace`. Answers which it was, or null for neither.
	 */
	async letGo(machine: string): Promise<'starting' | 'working' | null> {
		await this.#starting;
		const s = await this.#load();
		const host = await this.o.host();
		const candidate = s.candidates.find((c) => c.id === machine);
		if (candidate) {
			await this.#drop(s, host.key, candidate, 'host', 'the host let it go', true);
			await this.#refill(s, host);
			return 'starting';
		}
		const m = s.machine;
		if (!m || m.id !== machine) return null;
		await this.o.saveHistory((h) => recordFailure(h, m.offer.hostId, 'the host let it go', this.#now));
		await this.stop('host');
		await this.startNow();
		return 'working';
	}

	/** Whether a machine is starting, at work, or neither. */
	async role(machine: string): Promise<'starting' | 'working' | null> {
		const s = await this.#load();
		if (s.candidates.some((c) => c.id === machine)) return 'starting';
		return s.machine?.id === machine ? 'working' : null;
	}

	/** Deletes this night's machines the room lost track of (they carry its label). */
	async cleanUp(): Promise<number> {
		const host = await this.o.host();
		const provider = this.#provider(host.settings);
		if (!provider || !host.key) return 0;
		const s = await this.#load();
		const known = new Set([s.machine?.id, ...s.candidates.map((c) => c.id)]);
		let stopped = 0;
		try {
			const rental = provider.create(host.key);
			for (const machine of await rental.list(this.o.label)) {
				if (known.has(machine.id)) continue;
				await rental.stop(machine.id);
				s.undeleted = s.undeleted?.filter((u) => u.id !== machine.id);
				stopped++;
			}
		} catch (error) {
			this.#fail(s, 'provider', error);
			await this.#save();
		}
		return stopped;
	}
}

/** A night's machines are labelled with the host and the room code. */
export function roomMachineLabel(hostName: string, code: string): string {
	return `${machineLabel(hostName.slice(0, 12))}-${code}`;
}
