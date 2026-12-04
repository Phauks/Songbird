/**
 * The DeviceProbe port (src/lib/core/ports.ts) on a laptop or Songbird Box: reads the hardware
 * from the system and times each prep step by running the same programs song prep runs
 * (songbird-processor, songbird-lyrics) on the built-in test clip (src/lib/core/checks/test-clip.ts).
 * Nothing leaves this computer, except one request to the Songbird relay to see that it answers.
 */
import { existsSync, statfsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { cpus, freemem, platform, release, tmpdir, totalmem, version } from 'node:os';
import { join } from 'node:path';
import { encodeWav, fitTiming, makeTestClip, QUICK_CLIPS } from '../src/lib/core/checks/test-clip.ts';
import type { DeviceProbe, HardwareInfo, ProbeStep, SetupInfo, StepState, StepTiming } from '../src/lib/core/ports.ts';
import { toolVersion } from './help-api.ts';
import { findTool } from './prep-setup.ts';
import { runProcessor } from './separator.ts';

export interface BoxProbeOptions {
	dataDir: string;
	modelsDir: string;
	/** The song downloader (yt-dlp). */
	ytdlp: string;
	/** audio.cpp's audiocpp_cli, when song prep uses a fetched copy. */
	engine?: string;
	backend?: string;
	/** The Songbird relay's address, or null when the host turned it off. */
	relay: string | null;
	rentedGpuOn: () => boolean;
	fetch?: typeof fetch;
}

/** Where each step runs: the program, and the model it needs installed first. */
const PROGRAM: Record<ProbeStep, 'processor' | 'lyrics'> = {
	separation: 'processor',
	beats: 'processor',
	melody: 'processor',
	loudness: 'processor',
	alignment: 'lyrics'
};

export class BoxDeviceProbe implements DeviceProbe {
	readonly #o: BoxProbeOptions;
	readonly #processor = findTool('SONGBIRD_PROCESSOR', ['songbird-processor']);
	readonly #lyrics = findTool('SONGBIRD_LYRICS', ['songbird-lyrics']);
	#gpu: Promise<{ gpu?: string; gpuBackend?: string }> | null = null;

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
		this.#gpu ??= this.#readGpu();
		return { ...info, ...(await this.#gpu) };
	}

	async setup(): Promise<SetupInfo> {
		const ytdlp = toolVersion(this.#o.ytdlp, ['--version']);
		const downloader = ytdlp === 'not found' || ytdlp.startsWith('not working') ? null : ytdlp;
		return { downloader, relay: await this.#relay(), rentedGpu: this.#o.rentedGpuOn() ? 'on' : 'off' };
	}

	async stepState(step: ProbeStep): Promise<StepState> {
		const bin = PROGRAM[step] === 'processor' ? this.#processor : this.#lyrics;
		if (toolVersion(bin, ['--version']) === 'not found') return 'not-set-up';
		if (step === 'separation' || step === 'alignment') {
			try {
				const done = await runProcessor(bin, ['models', '--models-dir', this.#o.modelsDir]);
				const installed = step === 'alignment' ? done.installed === true : (done.models as { default?: boolean; installed?: boolean }[] | undefined)?.some((m) => m.default && m.installed);
				if (!installed) return 'not-set-up';
			} catch {
				return 'not-set-up';
			}
		}
		return 'ready';
	}

	async timeStep(step: ProbeStep, signal: AbortSignal, clipSeconds?: number): Promise<StepTiming> {
		const work = await mkdtemp(join(tmpdir(), 'songbird-check-'));
		try {
			const lengths = clipSeconds ? [clipSeconds] : [...QUICK_CLIPS];
			const runs: { clipSeconds: number; totalSeconds: number }[] = [];
			let engine: string | undefined;
			for (const seconds of lengths) {
				const input = join(work, `clip-${seconds}.wav`);
				await writeFile(input, encodeWav(makeTestClip(seconds)));
				// Every other step works on a package. The clip is the same every time, so the
				// separation check's package is reused (the processor caches by the clip's hash).
				const pkg = step === 'separation' ? null : await this.#separate(input, false, signal);
				const started = performance.now();
				if (pkg) await this.#runOnPackage(step, pkg.dir, signal);
				else engine = (await this.#separate(input, true, signal)).engine;
				runs.push({ clipSeconds: seconds, totalSeconds: (performance.now() - started) / 1000 });
			}
			const timing = runs.length === 1 ? { clipSeconds: runs[0].clipSeconds, workSeconds: runs[0].totalSeconds, startSeconds: 0 } : fitTiming(runs[0], runs[1]);
			return engine ? { ...timing, engine } : timing;
		} finally {
			await rm(work, { recursive: true, force: true });
		}
	}

	/**
	 * Separates a test clip into <tmp>/songbird-device-check/<clip sha256>/<model>/ (a few MB a
	 * clip). `fresh` separates again even when the package is there, which is what gets timed.
	 */
	async #separate(input: string, fresh: boolean, signal: AbortSignal): Promise<{ dir: string; engine: string }> {
		const cache = join(tmpdir(), 'songbird-device-check');
		const args = ['separate', '--input', input, '--cache', cache, '--models-dir', this.#o.modelsDir, '--backend', this.#o.backend ?? 'best'];
		if (fresh) args.push('--force');
		if (this.#o.engine) args.push('--engine', this.#o.engine);
		const done = await runProcessor(this.#processor, args, undefined, signal);
		const pkg = done.package;
		if (!pkg?.input_sha256 || !pkg.model) throw new Error('the processor did not report the stems it made');
		return { dir: join(cache, pkg.input_sha256, pkg.model), engine: `${pkg.model_tag.split('/')[0]} ${pkg.backend}` };
	}

	async #runOnPackage(step: ProbeStep, packageDir: string, signal: AbortSignal): Promise<void> {
		switch (step) {
			case 'beats':
				await runProcessor(this.#processor, ['beats', '--package', packageDir, '--models-dir', this.#o.modelsDir, '--force'], undefined, signal);
				return;
			case 'melody':
				await runProcessor(this.#processor, ['melody', '--package', packageDir, '--force'], undefined, signal);
				return;
			case 'loudness':
				await runProcessor(this.#processor, ['loudness', '--package', packageDir, '--force'], undefined, signal);
				return;
			case 'alignment': {
				// One line every two beats of the clip's tune, with line times, so no transcript is needed.
				const vocals = join(packageDir, 'vocals.wav');
				if (!existsSync(vocals)) throw new Error('the test package has no vocal stem');
				const pkg = JSON.parse(await readFile(join(packageDir, 'package.json'), 'utf8')) as { seconds?: number };
				const lines: string[] = [];
				for (let t = 0; t + 2 <= (pkg.seconds ?? 8); t += 2) lines.push(`[${lrcTime(t)}]la la la la`);
				const lyrics = join(packageDir, 'check.lrc');
				await writeFile(lyrics, lines.join('\n'));
				const args = ['align', '--vocals', vocals, '--lyrics', lyrics, '--language', 'English', '--models-dir', this.#o.modelsDir, '--transcribe', 'never', '--backend', this.#o.backend ?? 'best', '--out', join(packageDir, 'check-lyrics.json')];
				if (this.#o.engine) args.push('--engine', this.#o.engine);
				await runProcessor(this.#lyrics, args, undefined, signal);
				return;
			}
			case 'separation':
				return;
		}
	}

	/** The graphics chip audio.cpp would use, from `audiocpp_cli --list-devices --json`. */
	async #readGpu(): Promise<{ gpu?: string; gpuBackend?: string }> {
		const bin = this.#o.engine ?? process.env.SONGBIRD_AUDIOCPP ?? 'audiocpp_cli';
		try {
			const result = Bun.spawnSync([bin, '--list-devices', '--json'], { stdout: 'pipe', stderr: 'pipe', timeout: 15000 });
			if (!result.success) return {};
			return pickGpu(JSON.parse(result.stdout.toString()));
		} catch {
			return {};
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

/** The first graphics device in audio.cpp's list, else the processor (CPU) backend. */
export function pickGpu(list: unknown): { gpu?: string; gpuBackend?: string } {
	const devices = (list as { devices?: { backend?: unknown; description?: unknown; type?: unknown }[] })?.devices;
	if (!Array.isArray(devices)) return {};
	const gpu = devices.find((d) => d.type !== 'cpu' && typeof d.description === 'string');
	if (gpu) return { gpu: String(gpu.description), gpuBackend: String(gpu.backend) };
	return devices.length ? { gpuBackend: 'cpu' } : {};
}

/** "Windows 11 Pro" on Windows (os.version() names the edition there); the system and its release elsewhere. */
function systemName(): string {
	const os = platform();
	if (os === 'win32') return (version() || 'Windows').slice(0, 80);
	const name = ({ darwin: 'macOS (Darwin)', linux: 'Linux' } as Record<string, string>)[os] ?? os;
	return `${name} ${release()}`.slice(0, 80);
}

function lrcTime(seconds: number): string {
	const m = Math.floor(seconds / 60);
	const s = seconds - m * 60;
	return `${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`;
}
