/**
 * Song prep on a rented GPU machine: every song is prepared there (Trevor, 2026-12-04: "we have
 * moved to total rental"). This file rents, watches and stops machines through whichever provider
 * the host picked (box/gpu-providers.ts), and hands song prep (box/prep.ts) the worker to use. The
 * rules are in src/lib/core/prep/rented-gpu.ts; the worker is songbird-processor's `gpu-worker`
 * (processor/src/remote.rs) and its locked link is box/gpu-link.ts. docs/rented-gpu.md has the
 * whole story.
 *
 * Failsafes here (the machine has its own too, see workerTimers):
 * - `tick` stops the machine at the host's hour, idle and money limits, and gives up on a machine
 *   that does not start;
 * - `close` stops it when Songbird closes;
 * - `cleanUpLeftovers` stops any machine of this install still running when Songbird starts.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { GpuAccount, GpuOffer, GpuRental, RentedMachine, SecretStore, WorkerLaunch } from '../src/lib/core/ports.ts';
import {
	ACCOUNT_CHECK_MS,
	cannotStart,
	DEFAULT_RENTED_GPU_SETTINGS,
	failsafe,
	hourlyCost,
	keepRecentRuns,
	keyLooksRight,
	machineLabel,
	offerSearches,
	parseRentedGpuSettings,
	pastStartDeadline,
	preferences,
	raceSize,
	rankOffers,
	separationPlace,
	songDataGb,
	spentTonight,
	WORKER_DISK_GB,
	WORKER_PORT,
	workerArgs,
	workerReadiness,
	workerTimers,
	type MachineClock,
	type MachinePreferences,
	type MachinePhase,
	type MachineRun,
	type GpuProblem,
	type RentedGpuSettings,
	type RentedGpuStatus,
	type SignInResult,
	type StopReason
} from '../src/lib/core/prep/rented-gpu.ts';
import { emptyHistory, hostsToAvoid, parseGpuHistory, quickMachines, recordFailure, recordReady, type GpuHistory } from '../src/lib/core/prep/gpu-history.ts';
import { bundleUrls, WORKER_PROFILE, workerImage, type WorkerProfile } from '../src/lib/core/prep/worker-profile.ts';
import { APP_VERSION } from '../src/lib/core/updates/version.ts';
import { errorText } from './config.ts';
import { makeLinkKeys, WorkerClient, type LinkEnd, type LinkKeys } from './gpu-link.ts';
import type { GpuProvider } from './gpu-providers.ts';
import type { GpuWorkers, WorkerRoute } from './prep.ts';
import { resolveBundle } from './worker-bundle.ts';

export interface RentedGpuOptions {
	dataDir: string;
	providers: GpuProvider[];
	secrets: SecretStore;
	log?: (message: string, detail?: unknown) => void;
	now?: () => number;
	/** How long `route` sleeps between looks while a machine starts (tests make it short). */
	waitStepMs?: number;
	/** worker/profile.json unless a test passes its own. */
	profile?: WorkerProfile;
	/** Finds the bundle and its SHA-256 (box/worker-bundle.ts); tests pass a stand-in. */
	resolveBundle?: (urls: readonly string[]) => Promise<WorkerLaunch['bundle']>;
	/** Makes each machine's link keys (box/gpu-link.ts); tests pass a quick stand-in. */
	makeKeys?: () => Promise<LinkKeys>;
	/** Talks to a worker over its link; tests pass a stand-in. */
	connect?: (link: LinkEnd) => WorkerClient;
}

interface Saved {
	installId: string;
	settings: RentedGpuSettings;
	runs: MachineRun[];
}

interface Current {
	provider: GpuRental;
	id: string;
	offer: GpuOffer;
	clock: MachineClock;
	run: MachineRun;
	/** This computer's end of the machine's link; the authority's key was never kept. */
	link: Omit<LinkEnd, 'address'>;
	address?: string;
	songs: number;
}

/** The keychain entry holding a provider's API key (also hidden from reports, box/report-api.ts). */
export const gpuKeyName = (provider: string) => `${provider}-api-key`;
const keyName = gpuKeyName;
/** After a machine fails to start, songs wait this long before another try. */
const RETRY_AFTER_MS = 10 * 60_000;

export class RentedGpu implements GpuWorkers {
	settings: RentedGpuSettings;
	readonly #o: RentedGpuOptions;
	readonly #file: string;
	readonly #installId: string;
	#runs: MachineRun[];
	/** The machine songs go to, once one is ready. */
	#machine: Current | null = null;
	/**
	 * Machines rented at once while starting (worker/profile.json, machine.race): the first ready
	 * is kept and the rest deleted, since a host's image download time varies widely.
	 */
	#candidates: Current[] = [];
	/** Offers not yet tried for this start, best first. */
	#queue: { provider: GpuRental; offers: GpuOffer[]; bundle: WorkerLaunch['bundle'] } | null = null;
	/** When this start began, for the overall start timeout. */
	#startingSince = 0;
	#phase: MachinePhase = 'none';
	#starting: Promise<void> | null = null;
	#lastStop?: RentedGpuStatus['lastStop'];
	#problem?: RentedGpuStatus['problem'];
	#keySaved = false;
	#account?: RentedGpuStatus['account'];
	/** What this computer learned from its rentals (src/lib/core/prep/gpu-history.ts). */
	#history: GpuHistory;
	readonly #historyFile: string;
	/** When the saved key was last checked with the provider, answered or not. */
	#accountTriedAt = -Infinity;

	constructor(options: RentedGpuOptions) {
		this.#o = options;
		this.#file = join(options.dataDir, 'rented-gpu.json');
		const saved = load(this.#file);
		this.#installId = saved?.installId ?? randomBytes(6).toString('hex');
		this.settings = { ...DEFAULT_RENTED_GPU_SETTINGS, ...(saved?.settings ?? {}) };
		this.#runs = saved?.runs ?? [];
		this.#historyFile = join(options.dataDir, 'gpu-history.json');
		this.#history = loadHistory(this.#historyFile);
		this.#save();
		void this.#refreshKey().then(() => this.checkAccount());
	}

	get #profile(): WorkerProfile {
		return this.#o.profile ?? WORKER_PROFILE;
	}

	get #now() {
		return this.#o.now?.() ?? Date.now();
	}

	#provider(): GpuProvider | undefined {
		return this.#o.providers.find((p) => p.id === this.settings.provider);
	}

	async #key(): Promise<string | null> {
		const provider = this.#provider();
		return provider ? this.#o.secrets.get(keyName(provider.id)) : null;
	}

	/** A key is kept and the provider has not refused it. */
	#usableKey(): boolean {
		return this.#keySaved && this.#problem?.code !== 'key-refused';
	}

	async #refreshKey() {
		this.#keySaved = !!(await this.#key().catch(() => null));
	}

	#save() {
		this.#runs = keepRecentRuns(this.#runs, this.#now);
		const saved: Saved = { installId: this.#installId, settings: this.settings, runs: this.#runs };
		mkdirSync(dirname(this.#file), { recursive: true });
		writeFileSync(`${this.#file}.tmp`, JSON.stringify(saved));
		renameSync(`${this.#file}.tmp`, this.#file);
	}

	#saveHistory(change: (h: GpuHistory) => GpuHistory) {
		this.#history = change(this.#history);
		try {
			writeFileSync(`${this.#historyFile}.tmp`, JSON.stringify(this.#history));
			renameSync(`${this.#historyFile}.tmp`, this.#historyFile);
		} catch (error) {
			this.#o.log?.('rented GPU: could not save what was learned', errorText(error));
		}
	}

	/** The tier's preferred machines and hosts, plus what this computer learned. */
	#prefs(): MachinePreferences {
		return preferences(
			this.settings,
			quickMachines(this.#history, this.#now),
			hostsToAvoid(this.#history, this.#now, this.#profile.machine.avoidHostDays)
		);
	}

	/**
	 * Every offer that fits, best first: one search for everything, and one each for the preferred
	 * machines and hosts, which may cost more for data. Only the first must answer.
	 */
	async #search(provider: GpuRental): Promise<GpuOffer[]> {
		const prefs = this.#prefs();
		const [general, ...preferred] = await Promise.allSettled(offerSearches(this.settings, prefs).map((filter) => provider.offers(filter)));
		if (general.status === 'rejected') throw general.reason;
		const found = [...general.value];
		for (const result of preferred) {
			if (result.status === 'fulfilled') found.push(...result.value);
			else this.#o.log?.('rented GPU: preferred machines search failed', errorText(result.reason));
		}
		return rankOffers(found, this.settings, prefs);
	}

	#spent(): number {
		return spentTonight(this.#runs, this.#now);
	}

	#fail(code: GpuProblem, detail?: unknown) {
		this.#problem = { code, detail: detail === undefined ? undefined : errorText(detail), at: this.#now };
		this.#o.log?.(`rented GPU: ${code}`, detail === undefined ? undefined : errorText(detail));
	}

	status(): RentedGpuStatus {
		const m = this.#machine ?? this.#candidates[0];
		return {
			settings: this.settings,
			providers: this.#o.providers.map(({ id, name, keyPage }) => ({ id, name, keyPage })),
			keySaved: this.#keySaved,
			account: this.#keySaved ? this.#account : undefined,
			phase: this.#phase,
			machine: m
				? {
						gpu: m.offer.gpu,
						place: m.offer.place,
						dollarsPerHour: m.run.dollarsPerHour,
						downloadDollarsPerGb: m.offer.downloadDollarsPerGb,
						uploadDollarsPerGb: m.offer.uploadDollarsPerGb,
						startedAt: m.clock.startedAt,
						readyAt: m.clock.readyAt,
						songs: m.songs
					}
				: undefined,
			spentTonight: this.#spent(),
			lastStop: this.#lastStop,
			problem: this.#problem
		};
	}

	/** Host changes; turning it off stops the machine at once. */
	async update(input: unknown): Promise<RentedGpuStatus | null> {
		const change = parseRentedGpuSettings(input);
		if (!change) return null;
		if (change.provider && !this.#o.providers.some((p) => p.id === change.provider)) return null;
		const providerChanged = change.provider !== undefined && change.provider !== this.settings.provider;
		this.settings = { ...this.settings, ...change };
		this.#save();
		if (providerChanged) {
			this.#account = undefined;
			await this.#refreshKey();
			await this.checkAccount();
		}
		if (!this.settings.on || providerChanged) await this.stop(this.settings.on ? 'host' : 'turned-off');
		return this.status();
	}

	async saveKey(key: string): Promise<boolean> {
		const provider = this.#provider();
		if (!provider) return false;
		try {
			await this.#o.secrets.set(keyName(provider.id), key);
		} catch (error) {
			this.#fail('keychain', error);
			return false;
		}
		this.#keySaved = true;
		if (this.#problem?.code === 'no-key' || this.#problem?.code === 'keychain') this.#problem = undefined;
		return true;
	}

	async forgetKey(): Promise<void> {
		const provider = this.#provider();
		if (provider) await this.#o.secrets.delete(keyName(provider.id));
		this.#account = undefined;
		if (this.#problem?.code === 'key-refused') this.#problem = undefined;
		await this.#refreshKey();
	}

	/**
	 * Sign in with a key the host made on the provider's site: ask the provider whose account it
	 * opens, and keep it only if the provider takes it.
	 */
	async signIn(key: string): Promise<SignInResult> {
		const provider = this.#provider();
		if (!provider || !keyLooksRight(key)) return 'format';
		this.#accountTriedAt = this.#now;
		let account: GpuAccount | null;
		try {
			account = await provider.create(key.trim()).account();
		} catch (error) {
			this.#o.log?.('rented GPU: sign-in check failed', errorText(error));
			return 'unreachable';
		}
		if (!account) return 'refused';
		if (!(await this.saveKey(key.trim()))) return 'keychain';
		this.#account = { ...account, checkedAt: this.#now };
		if (this.#problem?.code === 'key-refused') this.#problem = undefined;
		this.#o.log?.('rented GPU: signed in', { provider: provider.id });
		return 'ok';
	}

	/**
	 * Sign out: stop any machine, optionally delete the key at the provider so no copy of it
	 * works again, then forget it here. Forgets it even when the provider would not delete it.
	 */
	async signOut(deleteKey: boolean): Promise<{ deleted: boolean }> {
		await this.stop('signed-out');
		let deleted = false;
		const provider = this.#provider();
		const key = await this.#key().catch(() => null);
		if (deleteKey && provider && key) {
			try {
				await provider.create(key).deleteKey();
				deleted = true;
			} catch (error) {
				this.#o.log?.('rented GPU: could not delete the key at the provider', errorText(error));
			}
		}
		await this.forgetKey();
		this.#o.log?.('rented GPU: signed out', { deleted });
		return { deleted };
	}

	/** Ask the provider again whose account the saved key opens. Never throws. */
	async checkAccount(): Promise<void> {
		const provider = this.#provider();
		const key = await this.#key().catch(() => null);
		this.#accountTriedAt = this.#now;
		if (!provider || !key) {
			this.#account = undefined;
			return;
		}
		try {
			const account = await provider.create(key).account();
			if (account) {
				this.#account = { ...account, checkedAt: this.#now };
				if (this.#problem?.code === 'key-refused') this.#problem = undefined;
			} else {
				this.#account = undefined;
				this.#fail('key-refused');
			}
		} catch {
			// Offline or the provider is down: keep what was known; the next check tries again.
		}
	}

	/** A few machines for rent now that fit the host's limits, cheapest night first. */
	async preview(): Promise<GpuOffer[]> {
		const provider = this.#provider();
		const key = await this.#key();
		if (!provider || !key) return [];
		return (await this.#search(provider.create(key))).slice(0, 5);
	}

	/** Rent a machine unless one is up or on its way. Never throws; problems land in status. */
	start(): Promise<void> {
		if (this.#machine || this.#candidates.length) return Promise.resolve();
		this.#starting ??= this.#start().finally(() => {
			this.#starting = null;
		});
		return this.#starting;
	}

	async #start(): Promise<void> {
		const key = await this.#key().catch(() => null);
		this.#keySaved = !!key;
		const blocked = cannotStart(this.settings, this.#spent(), this.#usableKey());
		const providerInfo = this.#provider();
		if (blocked || !key || !providerInfo) {
			if ((blocked === 'no-key' || blocked === 'budget') && this.#problem?.code !== 'key-refused') this.#fail(blocked);
			return;
		}
		this.#problem = undefined;
		this.#phase = 'starting';
		const provider = providerInfo.create(key);
		try {
			const [offers, bundle] = await Promise.all([this.#search(provider), this.#bundle()]);
			if (!offers.length) {
				this.#phase = 'failed';
				return this.#fail('no-offer');
			}
			if (!bundle.ok) {
				this.#phase = 'failed';
				return this.#fail('no-worker', bundle.error);
			}
			this.#queue = { provider, offers, bundle: bundle.bundle };
			this.#startingSince = this.#now;
			const error = await this.#topUp();
			if (!this.#candidates.length) {
				this.#queue = null;
				this.#phase = 'failed';
				this.#fail('start-failed', error);
			}
		} catch (error) {
			this.#phase = 'failed';
			this.#fail('start-failed', error);
		}
	}

	/** The image to rent: the profile's, or SONGBIRD_GPU_IMAGE for a development image. */
	#image(): string {
		return workerImage(this.#profile, process.env.SONGBIRD_GPU_IMAGE);
	}

	/**
	 * Songbird's programs for the machine: the bundle on this version's release (else the
	 * development prerelease, or SONGBIRD_GPU_BUNDLE_URL for development), with its SHA-256.
	 */
	async #bundle(): Promise<{ ok: true; bundle: WorkerLaunch['bundle'] } | { ok: false; error: unknown }> {
		const urls = bundleUrls(this.#profile, APP_VERSION, process.env.SONGBIRD_GPU_BUNDLE_URL);
		if (!urls.length) return { ok: false, error: 'SONGBIRD_GPU_BUNDLE_URL is not an https address' };
		try {
			return { ok: true, bundle: await (this.#o.resolveBundle ?? resolveBundle)(urls) };
		} catch (error) {
			return { ok: false, error };
		}
	}

	/**
	 * Rent from the queue until the race is full or the offers run out. Returns the last error, if
	 * a rental failed, for the problem shown when none could be rented.
	 */
	async #topUp(): Promise<unknown> {
		let lastError: unknown;
		const { race, raceExtraAfterSeconds } = this.#profile.machine;
		const size = raceSize(race, raceExtraAfterSeconds, this.#startingSince, this.#now);
		while (this.#queue && this.#candidates.length < size) {
			const offer = this.#queue.offers.shift();
			if (!offer) break;
			try {
				this.#candidates.push(await this.#rent(this.#queue.provider, offer, this.#queue.bundle));
			} catch (error) {
				lastError = error;
				this.#o.log?.(`rented GPU: could not rent ${offer.gpu} in ${offer.place}`, errorText(error));
			}
		}
		return lastError;
	}

	/** Rent one machine, with its own locked link. */
	async #rent(provider: GpuRental, offer: GpuOffer, bundle: WorkerLaunch['bundle']): Promise<Current> {
		const keys = await (this.#o.makeKeys ?? makeLinkKeys)();
		const machine = await provider.start(offer, {
			label: machineLabel(this.#installId),
			image: this.#image(),
			bundle,
			diskGb: WORKER_DISK_GB,
			port: WORKER_PORT,
			workerArgs: workerArgs(this.settings, '/tmp/songbird'),
			link: { ca: keys.ca, cert: keys.serverCert, key: keys.serverKey },
			hardStopSeconds: workerTimers(this.settings).hardStopSeconds
		});
		const now = this.#now;
		const run: MachineRun = { startedAt: now, dollarsPerHour: hourlyCost(offer) };
		this.#runs.push(run);
		this.#save();
		this.#o.log?.(`rented GPU: renting ${offer.gpu} in ${offer.place} at $${run.dollarsPerHour.toFixed(3)}/h`, { id: machine.id });
		const link = { ca: keys.ca, clientCert: keys.clientCert, clientKey: keys.clientKey };
		return { provider, id: machine.id, offer, clock: { startedAt: now, lastJobAt: now, busy: false }, run, link, songs: 0 };
	}

	/**
	 * Delete a machine that is still starting. Never throws. With `blame`, its host is skipped for
	 * a while (machine.avoidHostDays): it failed, was too slow, or YouTube refused it.
	 */
	async #drop(c: Current, why: string, blame = false): Promise<void> {
		if (blame) this.#saveHistory((h) => recordFailure(h, c.offer.hostId, why, this.#now));
		this.#candidates = this.#candidates.filter((x) => x !== c);
		c.run.endedAt = this.#now;
		this.#save();
		try {
			await c.provider.stop(c.id);
			this.#o.log?.(`rented GPU: deleted a starting machine (${why})`, { id: c.id });
		} catch (error) {
			this.#fail('provider', error);
		}
	}

	/**
	 * Follow the starting machines: keep the first whose worker answers and delete the rest; drop
	 * one that failed or is past the start deadline and rent the next offer in its place.
	 */
	async #watchStarting(): Promise<void> {
		const deadline = this.#profile.machine.startDeadlineSeconds;
		for (const c of [...this.#candidates]) {
			if (pastStartDeadline(c.clock, this.#now, deadline)) {
				await this.#drop(c, `not ready after ${deadline} s`, true);
				continue;
			}
			let machine: RentedMachine;
			try {
				machine = await c.provider.status(c.id);
			} catch (error) {
				this.#fail('provider', error);
				continue;
			}
			if (machine.state === 'failed' || machine.state === 'stopped') {
				await this.#drop(c, machine.message ?? machine.state, machine.state === 'failed');
				continue;
			}
			if (machine.state !== 'running' || !machine.address) continue;
			c.address = machine.address;
			let health: unknown;
			try {
				health = await this.#client(c).health();
			} catch {
				continue; // Still fetching its programs; the start deadline covers a hang.
			}
			// Ready means models, engine warm-up and a YouTube check done (vast-study/REPORT.md).
			const readiness = workerReadiness(health);
			if (readiness === 'pending') continue;
			if (readiness === 'failed') {
				const checks = (health as { checks?: Record<string, string> }).checks ?? {};
				const failed = Object.entries(checks).filter(([, v]) => v !== 'ok' && v !== 'pending');
				await this.#drop(c, `start-up check failed: ${failed.map(([k, v]) => `${k} ${v}`).join('; ')}`, true);
				continue;
			}
			for (const other of this.#candidates) if (other !== c) await this.#drop(other, 'another machine was ready first');
			this.#candidates = [];
			this.#queue = null;
			c.clock.readyAt = this.#now;
			c.clock.lastJobAt = this.#now;
			this.#saveHistory((h) => recordReady(h, c.offer.machineId, (this.#now - c.clock.startedAt) / 1000, this.#now));
			this.#machine = c;
			this.#phase = 'ready';
			this.#o.log?.('rented GPU: ready', { address: machine.address, seconds: Math.round((this.#now - this.#startingSince) / 1000) });
			return;
		}
		const error = await this.#topUp();
		if (!this.#candidates.length) {
			this.#queue = null;
			this.#phase = 'failed';
			this.#fail('start-failed', error ?? 'No machine started in time');
		}
	}

	/** Delete the machine. Never throws: a failure is logged, and the machine's own timers remain. */
	async stop(reason: StopReason): Promise<void> {
		await this.#starting;
		const m = this.#machine;
		this.#machine = null;
		this.#queue = null;
		for (const c of [...this.#candidates]) await this.#drop(c, reason);
		this.#phase = reason === 'failed' || reason === 'start-timeout' ? 'failed' : 'none';
		if (!m) return;
		m.run.endedAt = this.#now;
		this.#lastStop = { reason, at: this.#now };
		this.#save();
		try {
			await m.provider.stop(m.id);
			this.#o.log?.(`rented GPU: stopped (${reason})`, { id: m.id, songs: m.songs });
		} catch (error) {
			this.#fail('provider', error);
		}
	}

	/** Every 30 s or so: this computer's failsafe, and following a machine as it starts. */
	async tick(): Promise<void> {
		if (this.#keySaved && this.#now - this.#accountTriedAt >= ACCOUNT_CHECK_MS) void this.checkAccount();
		if (this.#candidates.length) {
			if (this.#starting) return; // Still renting the first offers.
			const starting: MachineClock = { startedAt: this.#startingSince, lastJobAt: this.#startingSince, busy: false };
			const reason = failsafe(starting, this.settings, this.#spent(), this.#now);
			if (reason) return this.stop(reason);
			return this.#watchStarting();
		}
		const m = this.#machine;
		if (!m) return;
		const reason = failsafe(m.clock, this.settings, this.#spent(), this.#now);
		if (reason) return this.stop(reason);
	}

	/** The client for one machine's worker. */
	#client(c: Current): WorkerClient {
		const link = { address: c.address ?? '', ...c.link };
		return (this.#o.connect ?? ((l: LinkEnd) => new WorkerClient(l)))(link);
	}

	/** The worker for tonight's songs. Starts a machine when none is running and waits for it. */
	async worker(): Promise<WorkerRoute> {
		const step = this.#o.waitStepMs ?? 5000;
		if (!this.settings.on) return { place: 'none', why: 'off' };
		await this.#refreshKey();
		// A failed start is tried again after a while rather than never.
		if (this.#phase === 'failed' && (!this.#problem || this.#now - this.#problem.at > RETRY_AFTER_MS)) this.#phase = 'none';
		for (;;) {
			const reason = !this.#machine && !this.#candidates.length && !this.#starting ? cannotStart(this.settings, this.#spent(), this.#usableKey()) : null;
			if ((reason === 'no-key' || reason === 'budget') && this.#problem?.code !== reason && this.#problem?.code !== 'key-refused')
				this.#fail(reason);
			const blocked = !!reason;
			if (!blocked && this.settings.on && !this.#machine && this.#phase !== 'failed') void this.start();
			const place = separationPlace(this.settings, this.#phase, blocked);
			const m = this.#machine;
			if (place === 'rented' && m?.address) return { place, client: this.#client(m), machine: m.id };
			if (place === 'none') return { place, why: reason ?? this.#problem?.code ?? this.#phase };
			await new Promise((resolve) => setTimeout(resolve, step));
			await this.tick();
		}
	}

	/** The host's Start button: try now, even after a failure. */
	startNow(): Promise<void> {
		if (this.#phase === 'failed') this.#phase = 'none';
		return this.start();
	}

	/** Songs are on the machine, or none are left; the idle clock runs only when none are. */
	busy(active: boolean) {
		const m = this.#machine;
		if (!m) return;
		m.clock.busy = active;
		m.clock.lastJobAt = this.#now;
	}

	/** A song came back; its data is added to tonight's cost. */
	songDone(seconds: number) {
		const m = this.#machine;
		if (!m) return;
		m.clock.lastJobAt = this.#now;
		m.songs++;
		const data = songDataGb(seconds);
		m.run.dataDollars = (m.run.dataDollars ?? 0) + data.up * m.offer.uploadDollarsPerGb + data.down * m.offer.downloadDollarsPerGb;
		this.#save();
	}

	/**
	 * The machine stopped answering, or the host said a song is not loading: delete it, skip its
	 * host for a while, and let the next `worker()` rent a fresh one at once (Trevor, 2026-12-04:
	 * "basically force a gpu swap").
	 */
	async replace(machine: string, why: string): Promise<void> {
		const m = this.#machine;
		if (!m || m.id !== machine) return;
		this.#saveHistory((h) => recordFailure(h, m.offer.hostId, why, this.#now));
		this.#fail('unreachable', why);
		await this.stop('failed');
		this.#phase = 'none';
	}

	/** At start: delete this install's machines left from a crash or a closed laptop. */
	async cleanUpLeftovers(): Promise<number> {
		const provider = this.#provider();
		const key = await this.#key().catch(() => null);
		if (!provider || !key) return 0;
		const rental = provider.create(key);
		let stopped = 0;
		try {
			for (const machine of await rental.list(machineLabel(this.#installId))) {
				if (machine.id === this.#machine?.id || this.#candidates.some((c) => c.id === machine.id)) continue;
				await rental.stop(machine.id);
				stopped++;
			}
		} catch (error) {
			this.#fail('provider', error);
		}
		for (const run of this.#runs) run.endedAt ??= this.#now;
		if (stopped) {
			this.#lastStop = { reason: 'leftover', at: this.#now };
			this.#o.log?.(`rented GPU: deleted ${stopped} machine(s) left from before`);
		}
		this.#save();
		return stopped;
	}

	/** When Songbird closes. */
	async close(): Promise<void> {
		await Promise.race([this.stop('closing'), new Promise((resolve) => setTimeout(resolve, 8000))]);
	}
}

function loadHistory(file: string): GpuHistory {
	try {
		return parseGpuHistory(JSON.parse(readFileSync(file, 'utf8')));
	} catch {
		return emptyHistory();
	}
}

function load(file: string): Saved | null {
	try {
		const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<Saved>;
		const settings = parseRentedGpuSettings(raw.settings) ?? {};
		const runs = Array.isArray(raw.runs)
			? raw.runs.filter((r): r is MachineRun => !!r && typeof r.startedAt === 'number' && typeof r.dollarsPerHour === 'number')
			: [];
		const installId = typeof raw.installId === 'string' && /^[0-9a-f]{12}$/.test(raw.installId) ? raw.installId : undefined;
		return installId ? { installId, settings: { ...DEFAULT_RENTED_GPU_SETTINGS, ...settings }, runs } : null;
	} catch {
		return null;
	}
}
