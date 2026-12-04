/**
 * The DeviceProbe port (src/lib/core/ports.ts) on a laptop or Songbird Box: the hardware from the
 * system, and the rented GPU's account, offers and worker program, which all song prep runs on
 * (Trevor, 2026-12-04: "total rental"). It never rents a machine. Besides asking the GPU provider
 * for offers, it only asks the Songbird relay whether it answers and GitHub whether the worker
 * program is published.
 */
import { statfsSync } from 'node:fs';
import { cpus, freemem, platform, release, totalmem, version } from 'node:os';
import type { DeviceProbe, GpuOffer, HardwareInfo, SetupInfo } from '../src/lib/core/ports.ts';
import { hourlyCost, workerAssetUrl, type RentedGpuStatus } from '../src/lib/core/prep/rented-gpu.ts';
import { APP_VERSION } from '../src/lib/core/updates/version.ts';

/** What the probe needs from box/rented-gpu.ts. */
export interface RentalView {
	status(): RentedGpuStatus;
	/** A few machines for rent now within the limits, cheapest first. */
	preview(): Promise<GpuOffer[]>;
}

export interface BoxProbeOptions {
	dataDir: string;
	/** The Songbird relay's address, or null when the host turned it off. */
	relay: string | null;
	gpu: RentalView;
	/** The repository the worker program is released in. */
	repo?: string;
	fetch?: typeof fetch;
}

export class BoxDeviceProbe implements DeviceProbe {
	readonly #o: BoxProbeOptions;

	constructor(options: BoxProbeOptions) {
		this.#o = options;
	}

	async hardware(): Promise<HardwareInfo> {
		const list = cpus();
		const info: HardwareInfo = {
			cpu: list[0]?.model.trim() || 'Unknown',
			cores: list.length,
			memoryBytes: totalmem(),
			freeMemoryBytes: freemem(),
			system: systemName()
		};
		try {
			const fs = statfsSync(this.#o.dataDir);
			info.freeDiskBytes = Number(fs.bavail) * Number(fs.bsize);
		} catch {
			// Left out: the screen shows nothing for free space.
		}
		return info;
	}

	async setup(): Promise<SetupInfo> {
		return { relay: await this.#relay(), rental: rentalInfo(this.#o.gpu.status()) };
	}

	async gpuOffers(): Promise<{ gpu: string; dollarsPerHour: number }[]> {
		const offers = await this.#o.gpu.preview();
		return offers.map((offer) => ({ gpu: offer.gpu, dollarsPerHour: hourlyCost(offer) }));
	}

	/** The release's `.sha256` file answers, or a development build names its own worker. */
	async gpuWorkerPublished(): Promise<boolean> {
		if (process.env.SONGBIRD_GPU_WORKER_URL && process.env.SONGBIRD_GPU_WORKER_SHA256) return true;
		try {
			const answer = await (this.#o.fetch ?? fetch)(`${workerAssetUrl(this.#o.repo ?? 'Phauks/Songbird', APP_VERSION)}.sha256`, {
				method: 'GET',
				signal: AbortSignal.timeout(15000)
			});
			return answer.ok;
		} catch {
			return false;
		}
	}

	async #relay(): Promise<SetupInfo['relay']> {
		if (!this.#o.relay) return 'off';
		try {
			const answer = await (this.#o.fetch ?? fetch)(this.#o.relay, { method: 'GET', signal: AbortSignal.timeout(5000) });
			return answer.ok ? 'reachable' : 'unreachable';
		} catch {
			return 'unreachable';
		}
	}
}

/** The account as a check sees it: no key, a key the provider took, or one it refused. */
export function rentalInfo(status: RentedGpuStatus): NonNullable<SetupInfo['rental']> {
	const provider = status.providers.find((p) => p.id === status.settings.provider)?.name ?? status.settings.provider;
	if (status.problem?.code === 'key-refused') return { provider, key: 'refused' };
	if (!status.keySaved) return { provider, key: 'none' };
	return status.account?.balance === undefined ? { provider, key: 'kept' } : { provider, key: 'kept', balance: status.account.balance };
}

/** "Windows 11 Pro" on Windows (os.version() names the edition there); the system and its release elsewhere. */
function systemName(): string {
	const os = platform();
	if (os === 'win32') return (version() || 'Windows').slice(0, 80);
	const name = ({ darwin: 'macOS (Darwin)', linux: 'Linux' } as Record<string, string>)[os] ?? os;
	return `${name} ${release()}`.slice(0, 80);
}
