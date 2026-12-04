/**
 * Separation on a rented GPU machine (optional, off by default; Trevor, 2026-12-04). This file
 * rents, watches and stops machines through whichever provider the host picked
 * (box/gpu-providers.ts), and tells song prep where each song is separated. The rules are in
 * src/lib/core/prep/rented-gpu.ts; the worker and its locked link are songbird-processor's
 * `gpu-worker` and `remote-keys` (processor/src/remote.rs). docs/rented-gpu.md has the whole story.
 *
 * Failsafes here (the machine has its own too, see workerTimers):
 * - `tick` stops the machine at the host's hour, idle and money limits, and gives up on a machine
 *   that does not start;
 * - `close` stops it when Songbird closes;
 * - `cleanUpLeftovers` stops any machine of this install still running when Songbird starts.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { GpuAccount, GpuOffer, GpuRental, RentedMachine, SecretStore } from '../src/lib/core/ports.ts';
import {
	ACCOUNT_CHECK_MS,
	cannotStart,
	DEFAULT_RENTED_GPU_SETTINGS,
	failsafe,
	hourlyCost,
	keepRecentRuns,
	keyLooksRight,
	machineLabel,
	offerFilter,
	parseRentedGpuSettings,
	pickOffer,
	separationPlace,
	songDataGb,
	spentTonight,
	WORKER_DISK_GB,
	WORKER_IMAGE,
	WORKER_PORT,
	workerArgs,
	workerAssetUrl,
	workerTimers,
	type MachineClock,
	type MachinePhase,
	type MachineRun,
	type GpuProblem,
	type RentedGpuSettings,
	type RentedGpuStatus,
	type SignInResult,
	type StopReason
} from '../src/lib/core/prep/rented-gpu.ts';
import { APP_VERSION } from '../src/lib/core/updates/version.ts';
import { errorText } from './config.ts';
import type { GpuProvider } from './gpu-providers.ts';
import { runProcessor, type RemoteSeparation } from './separator.ts';

/** Where song prep should separate one song. */
export type SeparationRoute = { place: 'local' } | { place: 'rented'; address: string; linkDir: string } | { place: 'none' };

export interface RentedGpuOptions {
	dataDir: string;
	processorBin: string;
	providers: GpuProvider[];
	secrets: SecretStore;
	/** GitHub repository the worker program is published in. */
	repo?: string;
	log?: (message: string, detail?: unknown) => void;
	now?: () => number;
	/** How long `route` sleeps between looks while a machine starts (tests make it short). */
	waitStepMs?: number;
	/** Runs songbird-processor; tests pass a stand-in. */
	run?: typeof runProcessor;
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
	linkDir: string;
	address?: string;
	songs: number;
}

/** The keychain entry holding a provider's API key (also hidden from reports, box/report-api.ts). */
export const gpuKeyName = (provider: string) => `${provider}-api-key`;
const keyName = gpuKeyName;
/** After a machine fails to start, songs stay on this computer this long before another try. */
const RETRY_AFTER_MS = 10 * 60_000;

export class RentedGpu implements RemoteSeparation {
	settings: RentedGpuSettings;
	readonly #o: RentedGpuOptions;
	readonly #file: string;
	readonly #installId: string;
	#runs: MachineRun[];
	#machine: Current | null = null;
	#phase: MachinePhase = 'none';
	#starting: Promise<void> | null = null;
	#lastStop?: RentedGpuStatus['lastStop'];
	#problem?: RentedGpuStatus['problem'];
	#keySaved = false;
	#account?: RentedGpuStatus['account'];
	/** When the saved key was last checked with the provider, answered or not. */
	#accountTriedAt = -Infinity;

	constructor(options: RentedGpuOptions) {
		this.#o = options;
		this.#file = join(options.dataDir, 'rented-gpu.json');
		const saved = load(this.#file);
		this.#installId = saved?.installId ?? randomBytes(6).toString('hex');
		this.settings = { ...DEFAULT_RENTED_GPU_SETTINGS, ...(saved?.settings ?? {}) };
		this.#runs = saved?.runs ?? [];
		this.#save();
		void this.#refreshKey().then(() => this.checkAccount());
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

	#spent(): number {
		return spentTonight(this.#runs, this.#now);
	}

	#fail(code: GpuProblem, detail?: unknown) {
		this.#problem = { code, detail: detail === undefined ? undefined : errorText(detail), at: this.#now };
		this.#o.log?.(`rented GPU: ${code}`, detail === undefined ? undefined : errorText(detail));
	}

	status(): RentedGpuStatus {
		const m = this.#machine;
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
		const offers = await provider.create(key).offers(offerFilter(this.settings));
		const best: GpuOffer[] = [];
		let rest = offers;
		for (let i = 0; i < 5; i++) {
			const next = pickOffer(rest, this.settings);
			if (!next) break;
			best.push(next);
			rest = rest.filter((o) => o !== next);
		}
		return best;
	}

	/** Rent a machine unless one is up or on its way. Never throws; problems land in status. */
	start(): Promise<void> {
		if (this.#machine) return Promise.resolve();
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
			const offer = pickOffer(await provider.offers(offerFilter(this.settings)), this.settings);
			if (!offer) {
				this.#phase = 'failed';
				return this.#fail('no-offer');
			}
			const worker = await this.#worker();
			if (!worker) {
				this.#phase = 'failed';
				return this.#fail('no-worker', `No worker program for version ${APP_VERSION}`);
			}
			const linkDir = join(this.#o.dataDir, 'rented-gpu', 'link');
			rmSync(linkDir, { recursive: true, force: true });
			const keys = await (this.#o.run ?? runProcessor)(this.#o.processorBin, ['remote-keys', '--link', linkDir]);
			const ca = readFileSync(join(linkDir, 'ca.pem'), 'utf8');
			const machine = await provider.start(offer, {
				label: machineLabel(this.#installId),
				image: WORKER_IMAGE,
				diskGb: WORKER_DISK_GB,
				port: WORKER_PORT,
				workerUrl: worker.url,
				workerSha256: worker.sha256,
				workerArgs: workerArgs(this.settings, '/tmp/songbird'),
				link: { ca, cert: String(keys.server_cert), key: String(keys.server_key) },
				hardStopSeconds: workerTimers(this.settings).hardStopSeconds
			});
			const now = this.#now;
			const run: MachineRun = { startedAt: now, dollarsPerHour: hourlyCost(offer) };
			this.#runs.push(run);
			this.#machine = { provider, id: machine.id, offer, clock: { startedAt: now, lastJobAt: now, busy: false }, run, linkDir, songs: 0 };
			this.#save();
			this.#o.log?.(`rented GPU: started ${offer.gpu} in ${offer.place} at $${run.dollarsPerHour.toFixed(3)}/h`, { id: machine.id });
		} catch (error) {
			this.#phase = 'failed';
			this.#fail('start-failed', error);
		}
	}

	/**
	 * The worker program for the GPU machine and its SHA-256: from SONGBIRD_GPU_WORKER_URL and
	 * SONGBIRD_GPU_WORKER_SHA256 when set (development builds), else the release matching this app,
	 * whose `.sha256` file is read here so the machine can check what it downloads.
	 */
	async #worker(): Promise<{ url: string; sha256: string } | null> {
		const url = process.env.SONGBIRD_GPU_WORKER_URL;
		const sha = process.env.SONGBIRD_GPU_WORKER_SHA256;
		if (url && sha && /^[0-9a-f]{64}$/i.test(sha)) return { url, sha256: sha.toLowerCase() };
		const release = workerAssetUrl(this.#o.repo ?? 'Phauks/Songbird', APP_VERSION);
		try {
			const response = await fetch(`${release}.sha256`, { signal: AbortSignal.timeout(20_000) });
			if (!response.ok) return null;
			const hash = (await response.text()).trim().split(/\s+/)[0];
			return /^[0-9a-f]{64}$/i.test(hash) ? { url: release, sha256: hash.toLowerCase() } : null;
		} catch {
			return null;
		}
	}

	/** Delete the machine. Never throws: a failure is logged, and the machine's own timers remain. */
	async stop(reason: StopReason): Promise<void> {
		await this.#starting;
		const m = this.#machine;
		this.#machine = null;
		this.#phase = reason === 'failed' || reason === 'start-timeout' ? 'failed' : 'none';
		if (!m) return;
		m.run.endedAt = this.#now;
		this.#lastStop = { reason, at: this.#now };
		this.#save();
		rmSync(m.linkDir, { recursive: true, force: true });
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
		const m = this.#machine;
		if (!m) return;
		const reason = failsafe(m.clock, this.settings, this.#spent(), this.#now);
		if (reason) return this.stop(reason);
		if (m.clock.readyAt !== undefined) return;
		let machine: RentedMachine;
		try {
			machine = await m.provider.status(m.id);
		} catch (error) {
			return this.#fail('provider', error);
		}
		if (machine.state === 'failed' || machine.state === 'stopped') {
			this.#fail('start-failed', machine.message ?? machine.state);
			return this.stop('failed');
		}
		if (machine.state !== 'running' || !machine.address) return;
		m.address = machine.address;
		try {
			await (this.#o.run ?? runProcessor)(this.#o.processorBin, ['remote-health', '--remote', machine.address, '--link', m.linkDir]);
		} catch {
			return; // Still fetching the worker or the model; the start timeout covers a hang.
		}
		m.clock.readyAt = this.#now;
		m.clock.lastJobAt = this.#now;
		this.#phase = 'ready';
		this.#o.log?.('rented GPU: ready', { address: machine.address });
	}

	/** Where to separate the next song. Starts a machine when one is wanted and waits for it. */
	async route(): Promise<SeparationRoute> {
		const since = this.#now;
		const step = this.#o.waitStepMs ?? 5000;
		if (!this.settings.on) return { place: 'local' };
		await this.#refreshKey();
		// A failed start is tried again after a while rather than never.
		if (this.#phase === 'failed' && (!this.#problem || this.#now - this.#problem.at > RETRY_AFTER_MS)) this.#phase = 'none';
		for (;;) {
			const reason = !this.#machine && !this.#starting ? cannotStart(this.settings, this.#spent(), this.#usableKey()) : null;
			if ((reason === 'no-key' || reason === 'budget') && this.#problem?.code !== reason && this.#problem?.code !== 'key-refused')
				this.#fail(reason);
			const blocked = !!reason;
			if (!blocked && this.settings.on && !this.#machine && this.#phase !== 'failed') void this.start();
			const place = separationPlace(this.settings, this.#phase, blocked, this.#now - since);
			const m = this.#machine;
			if (place === 'rented' && m?.address) return { place, address: m.address, linkDir: m.linkDir };
			if (place === 'local' || place === 'none') return { place };
			await new Promise((resolve) => setTimeout(resolve, step));
			await this.tick();
		}
	}

	/** The host's Start button: try now, even after a failure. */
	startNow(): Promise<void> {
		if (this.#phase === 'failed') this.#phase = 'none';
		return this.start();
	}

	fallbackToLocal(): boolean {
		return this.settings.fallbackToLocal;
	}

	jobStarted() {
		if (this.#machine) this.#machine.clock.busy = true;
	}

	/** A song came back (or failed); its data is added to tonight's cost. */
	jobFinished(seconds: number | null) {
		const m = this.#machine;
		if (!m) return;
		m.clock.busy = false;
		m.clock.lastJobAt = this.#now;
		if (seconds !== null) {
			m.songs++;
			const data = songDataGb(seconds);
			m.run.dataDollars = (m.run.dataDollars ?? 0) + data.up * m.offer.uploadDollarsPerGb + data.down * m.offer.downloadDollarsPerGb;
			this.#save();
		}
	}

	/** The machine could not do a song: stop it, so the next song starts fresh or stays local. */
	async jobFailed(error: unknown) {
		this.#fail('unreachable', error);
		await this.stop('failed');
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
				if (machine.id === this.#machine?.id) continue;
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
