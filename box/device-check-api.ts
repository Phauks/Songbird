/**
 * Device check (src/lib/core/checks/): runs the checks on this computer one at a time, keeps the
 * latest result of each in <data>/device-check.json, and answers the Device check screen. All
 * routes are host only.
 *
 *   GET  /api/device-check          the checks this computer can run, saved results, what runs now
 *   POST /api/device-check/run      {upTo: 'quick' | 'long', only?: [ids]}: start a run (409 if one runs)
 *   POST /api/device-check/stop     stop the run; the check in progress ends as `stopped`
 *   POST /api/device-check/screen   {results}: results of the checks the screen runs itself
 *   GET  /api/device-check/export   everything above as a file the host can save
 */
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checksFor, measuredSpeedFactor, parseResults, runChecks, type CheckCost, type CheckResult, type DeviceCheck, type DeviceCheckStatus, type Platform } from '../src/lib/core/checks/device-check.ts';
import { SCREEN_CHECK_IDS } from '../src/lib/core/checks/index.ts';
import type { DeviceProbe } from '../src/lib/core/ports.ts';
import { APP_VERSION } from '../src/lib/core/updates/version.ts';
import { errorText, hostOnly, type Handler } from './config.ts';

export interface DeviceCheckApiOptions {
	dataDir: string;
	platform: Platform;
	probe: DeviceProbe;
	checks: readonly DeviceCheck[];
	isHost: (request: Request) => boolean;
	/** Hears this computer's measured separation speed after a run (song prep's first guess). */
	onSpeed?: (secondsPerSecond: number) => void;
	log?: (message: string, detail?: string) => void;
}

export class DeviceCheckApi {
	readonly #o: DeviceCheckApiOptions;
	#results: CheckResult[];
	#running: { upTo: CheckCost; current: string | null; stop: AbortController } | null = null;

	constructor(options: DeviceCheckApiOptions) {
		this.#o = options;
		this.#results = this.#read();
	}

	status(): DeviceCheckStatus {
		const r = this.#running;
		return {
			platform: this.#o.platform,
			checks: checksFor(this.#o.platform, this.#o.checks).map(({ id, area, cost }) => ({ id, area, cost })),
			results: this.#results,
			running: r ? { upTo: r.upTo, current: r.current } : null
		};
	}

	/** Starts a run in the background; false when one is already running. */
	start(upTo: CheckCost, only?: readonly string[]): boolean {
		if (this.#running) return false;
		const stop = new AbortController();
		const run = { upTo, current: null as string | null, stop };
		this.#running = run;
		const checks = checksFor(this.#o.platform, this.#o.checks).filter((c) => !only || only.includes(c.id));
		const order = checks.map((c) => c.id);
		run.current = order[0] ?? null;
		void runChecks(checks, { platform: this.#o.platform, probe: this.#o.probe, signal: stop.signal }, {
			upTo,
			onResult: (result) => {
				this.#keep([result]);
				const next = order.indexOf(result.id) + 1;
				run.current = order.slice(next).find((id) => checks.find((c) => c.id === id)?.cost !== 'long' || upTo === 'long') ?? null;
			}
		})
			.catch((error) => this.#o.log?.('device check stopped early', errorText(error)))
			.finally(() => {
				this.#running = null;
				void this.#save();
				const speed = measuredSpeedFactor(this.#results);
				if (speed !== undefined) this.#o.onSpeed?.(speed);
			});
		return true;
	}

	stop(): void {
		this.#running?.stop.abort();
	}

	readonly handle: Handler = async (request, url) => {
		if (url.pathname !== '/api/device-check' && !url.pathname.startsWith('/api/device-check/')) return null;
		if (!this.#o.isHost(request)) return hostOnly();
		switch (`${request.method} ${url.pathname}`) {
			case 'GET /api/device-check':
				return Response.json(this.status());
			case 'POST /api/device-check/run': {
				const body = (await request.json().catch(() => ({}))) as { upTo?: unknown; only?: unknown };
				const upTo: CheckCost = body.upTo === 'long' ? 'long' : 'quick';
				const only = Array.isArray(body.only) ? body.only.filter((id): id is string => typeof id === 'string') : undefined;
				if (!this.start(upTo, only)) return Response.json({ ...this.status(), reason: 'already-running' }, { status: 409 });
				return Response.json(this.status());
			}
			case 'POST /api/device-check/stop':
				this.stop();
				return Response.json(this.status());
			case 'POST /api/device-check/screen': {
				const body = (await request.json().catch(() => ({}))) as { results?: unknown };
				const results = parseResults(body.results).filter((r) => SCREEN_CHECK_IDS.includes(r.id));
				this.#keep(results);
				await this.#save();
				return Response.json(this.status());
			}
			case 'GET /api/device-check/export': {
				const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
				const hardware = await this.#o.probe.hardware().catch(() => null);
				return Response.json(
					{ app: APP_VERSION, platform: this.#o.platform, madeAt: new Date().toISOString(), hardware, results: this.#results },
					{ headers: { 'content-disposition': `attachment; filename="songbird-device-check-${stamp}.json"` } }
				);
			}
			default:
				return new Response('Not found', { status: 404 });
		}
	};

	/** The newest result of each check replaces the older one. */
	#keep(results: readonly CheckResult[]): void {
		const ids = new Set(results.map((r) => r.id));
		this.#results = [...this.#results.filter((r) => !ids.has(r.id)), ...results];
	}

	#file(): string {
		return join(this.#o.dataDir, 'device-check.json');
	}

	#read(): CheckResult[] {
		try {
			return parseResults(JSON.parse(readFileSync(this.#file(), 'utf8')));
		} catch {
			return [];
		}
	}

	async #save(): Promise<void> {
		try {
			await mkdir(this.#o.dataDir, { recursive: true });
			await writeFile(this.#file(), JSON.stringify(this.#results));
		} catch (error) {
			this.#o.log?.('could not save device check results', errorText(error));
		}
	}
}
