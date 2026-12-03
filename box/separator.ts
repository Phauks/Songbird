/**
 * StemSeparator adapter for the Songbird Box: runs the Rust processor (`processor/`), which runs
 * audio.cpp's prebuilt `audiocpp_cli` on this machine. Default model: HT-Demucs, four stems.
 * With `remote` set, the processor sends the song to an audio.cpp server instead (a rented GPU or
 * a PC on the home network); that is optional and off by default (Trevor, 2026-12-03).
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
} from '../src/lib/core/separation.ts';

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
	/** Separate on a remote audio.cpp server instead. Off unless set. */
	remote?: RemoteEngine;
	onProgress?: (event: ProcessorEvent) => void;
}

export interface RemoteEngine {
	/** Base URL of an audiocpp_server, for example http://192.168.1.20:8080. */
	url: string;
	/** Model id on that server; the processor defaults to the model's audio.cpp family. */
	modelId?: string;
	/** Bearer token for a gateway in front of the server. Passed by environment, not argument. */
	token?: string;
}

/** Run the processor once and resolve with its final `done` event. */
export function runProcessor(
	bin: string,
	args: string[],
	onEvent?: (event: ProcessorEvent) => void,
	env?: Record<string, string>
) {
	return new Promise<ProcessorEvent & { event: 'done' }>((resolve, reject) => {
		const child = spawn(bin, args, {
			stdio: ['ignore', 'pipe', 'pipe'],
			env: env ? { ...process.env, ...env } : process.env
		});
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
		let env: Record<string, string> | undefined;
		if (o.remote) {
			args.push('--remote', o.remote.url);
			if (o.remote.modelId) args.push('--remote-model', o.remote.modelId);
			if (o.remote.token) env = { SONGBIRD_REMOTE_TOKEN: o.remote.token };
		}
		const done = await runProcessor(o.bin, args, o.onProgress, env);
		const pkg = done.package;
		if (!pkg) throw new Error('songbird-processor finished without a package');
		const problems = syncProblems(pkg);
		if (problems.length) throw new Error(`stems would drift: ${problems.join('; ')}`);
		return pkg;
	}
}
