/**
 * Song packages made by the Rust processor (`processor/`, binary `songbird-processor`), which runs
 * audio.cpp to split a recording into stems on the rented GPU worker. Pure TypeScript: the room
 * server (box/prep.ts) reads the package the worker sends with these functions.
 */
import type { SongAudio } from '../ports.ts';

/** One finished song package, as the processor writes it to `package.json` and prints it. */
export interface StemPackage {
	input_sha256: string;
	model: string;
	/** Stored as ModelSet.separation (version.ts), so a model update can find stale songs. */
	model_tag: string;
	input_rate: number;
	input_frames: number;
	rate: number;
	frames: number;
	seconds: number;
	start_offset_seconds: number;
	/** Stem name to file name in the package folder. */
	stems: Record<string, string>;
	length_fix_frames: Record<string, number>;
	backend: string;
	seconds_taken: number;
}

export type ProcessorEvent =
	| { event: 'progress'; stage: string; [key: string]: unknown }
	| { event: 'done'; package?: StemPackage; [key: string]: unknown }
	| { event: 'error'; message: string };

/** One stdout line to an event; anything that is not a processor event gives null. */
export function parseProcessorLine(line: string): ProcessorEvent | null {
	const text = line.trim();
	if (!text.startsWith('{')) return null;
	try {
		const value = JSON.parse(text) as { event?: unknown };
		if (value.event === 'progress' || value.event === 'done' || value.event === 'error')
			return value as ProcessorEvent;
	} catch {
		// Not JSON: ignore it.
	}
	return null;
}

/** Frames a recording of `frames` at `from` Hz has at `to` Hz, rounded like the processor. */
export function convertedFrames(frames: number, from: number, to: number): number {
	return Math.floor((frames * to + Math.floor(from / 2)) / from);
}

/**
 * Why a package would not stay in sync with its original (and with the untouched video, when
 * the room shows one). Empty when it is safe to play. Sync rule: Trevor, 2026-12-03.
 */
export function syncProblems(pkg: StemPackage): string[] {
	const problems: string[] = [];
	const expected = convertedFrames(pkg.input_frames, pkg.input_rate, pkg.rate);
	if (pkg.frames !== expected)
		problems.push(`stems are ${pkg.frames} frames long, the original is ${expected} at ${pkg.rate} Hz`);
	if (pkg.start_offset_seconds !== 0)
		problems.push(`stems start ${pkg.start_offset_seconds} s away from the original`);
	if (Object.keys(pkg.stems).length === 0) problems.push('the package has no stems');
	return problems;
}

/** The SongAudio a stage plays, with each stem file turned into a URL by `urlFor`. */
export function songAudioFromPackage(
	pkg: StemPackage,
	urlFor: (pkg: StemPackage, file: string) => string
): SongAudio {
	const stems: Record<string, string> = {};
	for (const [name, file] of Object.entries(pkg.stems)) stems[name] = urlFor(pkg, file);
	return { stems, sampleRate: pkg.rate };
}

/** The URL path the Box serves a stem file at. Hash and model are checked so no path escapes. */
export function stemPath(pkg: Pick<StemPackage, 'input_sha256' | 'model'>, file: string): string {
	if (!/^[0-9a-f]{64}$/.test(pkg.input_sha256)) throw new Error('bad package hash');
	if (!/^[a-z0-9-]+$/.test(pkg.model)) throw new Error('bad model id');
	// WAV from songs prepared on this computer before total rental, Opus from the GPU worker.
	if (!/^[a-z0-9_-]+\.(wav|opus)$/.test(file)) throw new Error('bad stem file name');
	return `/api/stems/${pkg.input_sha256}/${pkg.model}/${file}`;
}
