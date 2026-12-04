/**
 * StemSeparator adapter for the Songbird Box: runs the Rust processor (`processor/`), which runs
 * audio.cpp's prebuilt `audiocpp_cli` on this machine. Default model: HT-Demucs, four stems.
 * Audio stays on this computer unless the host turned on a rented GPU (`remote`, box/rented-gpu.ts;
 * optional and off by default, Trevor 2026-12-04), which gets the recording over a locked link.
 *
 *   cargo build --release --manifest-path processor/Cargo.toml
 *   processor/target/release/songbird-processor install --models-dir .box-data/models
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { RawAudio, SongAudio, StemSeparator } from '../src/lib/core/ports.ts';
import {
	parseProcessorLine,
	songAudioFromPackage,
	stemPath,
	syncProblems,
	type ProcessorEvent,
	type StemPackage
} from '../src/lib/core/prep/separation.ts';

export interface ProcessorOptions {
	/** Path to the songbird-processor binary. */
	bin: string;
	/** Where stem packages are cached: <cacheDir>/<recording sha256>/<model>/. */
	cacheDir: string;
	modelsDir: string;
	/** Model id from processor/engine.toml. Default: htdemucs. */
	model?: string;
	/** audio.cpp backend: cpu, cuda, vulkan, metal or best. Default: best. */
	backend?: string;
	/** Path to audiocpp_cli, when it is not on the PATH or in $SONGBIRD_AUDIOCPP. */
	engine?: string;
	onProgress?: (event: ProcessorEvent) => void;
	/** A rented GPU machine to separate on instead, when the host turned one on. */
	remote?: RemoteSeparation;
}

/** What the separator needs from box/rented-gpu.ts, so it never sees a provider. */
export interface RemoteSeparation {
	route(): Promise<{ place: 'local' } | { place: 'rented'; address: string; linkDir: string } | { place: 'none' }>;
	fallbackToLocal(): boolean;
	jobStarted(): void;
	jobFinished(seconds: number | null): void;
	jobFailed(error: unknown): Promise<void>;
}

/** Run the processor once and resolve with its final `done` event. A stop ends the program. */
export function runProcessor(bin: string, args: string[], onEvent?: (event: ProcessorEvent) => void, signal?: AbortSignal) {
	return new Promise<ProcessorEvent & { event: 'done' }>((resolve, reject) => {
		if (signal?.aborted) return reject(new Error('stopped'));
		const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], signal });
		let done: (ProcessorEvent & { event: 'done' }) | undefined;
		let error: string | undefined;
		let stderr = '';
		child.stderr.on('data', (chunk) => (stderr = (stderr + chunk).slice(-4000)));
		createInterface({ input: child.stdout }).on('line', (line) => {
			const event = parseProcessorLine(line);
			if (!event) return;
			if (event.event === 'done') done = event;
			else if (event.event === 'error') error = event.message;
			else onEvent?.(event);
		});
		child.on('error', reject);
		child.on('close', (code) => {
			if (done && code === 0) resolve(done);
			else reject(new Error(error ?? `songbird-processor exited with ${code}: ${stderr.trim()}`));
		});
	});
}

export class ProcessorSeparator implements StemSeparator {
	readonly id = 'audiocpp';
	readonly model: string;

	constructor(private readonly options: ProcessorOptions) {
		this.model = options.model ?? 'htdemucs';
	}

	async separate(audio: RawAudio): Promise<SongAudio> {
		const pkg = await this.package(audio);
		return songAudioFromPackage(pkg, stemPath);
	}

	/** Separate (or read from the cache) and return the full package, sync facts included. */
	async package(audio: RawAudio): Promise<StemPackage> {
		const o = this.options;
		const args = [
			'separate',
			'--input', audio.path,
			'--cache', o.cacheDir,
			'--models-dir', o.modelsDir,
			'--model', this.model,
			'--backend', o.backend ?? 'best'
		];
		if (o.engine) args.push('--engine', o.engine);
		const route = o.remote ? await o.remote.route() : ({ place: 'local' } as const);
		if (route.place === 'none') throw new Error('No rented GPU machine can be had, and separating on this computer is switched off');
		if (route.place === 'rented' && o.remote) {
			o.remote.jobStarted();
			try {
				const pkg = await this.#run([...args, '--remote', route.address, '--link', route.linkDir]);
				o.remote.jobFinished(pkg.seconds);
				return pkg;
			} catch (error) {
				o.remote.jobFinished(null);
				await o.remote.jobFailed(error);
				if (!o.remote.fallbackToLocal()) throw error;
			}
		}
		return this.#run(args);
	}

	async #run(args: string[]): Promise<StemPackage> {
		const done = await runProcessor(this.options.bin, args, this.options.onProgress);
		const pkg = done.package;
		if (!pkg) throw new Error('songbird-processor finished without a package');
		const problems = syncProblems(pkg);
		if (problems.length) throw new Error(`stems would drift: ${problems.join('; ')}`);
		return pkg;
	}
}
