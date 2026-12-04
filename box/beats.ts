/**
 * Finds a prepared song's beats and bar starts so skips, break trims and endings land on bar lines
 * (docs/beats.md). Runs the Rust processor's Beat This! tracker on a stem package and reads back
 * `beats.json`. Everything runs on this machine.
 *
 *   songbird-processor beats --package <cache>/<sha256>/<model> --models-dir <models>
 *
 * The model (about 83 MB) is downloaded hash-checked into the models folder the first time. It
 * takes a few seconds a song on a laptop CPU (docs/beats.md, "Measured"), so it has no step of
 * its own on the status card. A failure only means cuts use plain fades.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SongMapper } from '../src/lib/core/ports.ts';
import { parseBeats, songMapOf, type SongBeats, type SongMap, type Span } from '../src/lib/core/playback/trim.ts';
import { runProcessor } from './separator.ts';

/** Which Beat This! model to run: SONGBIRD_BEATS=small picks the faster, smaller one. */
export type BeatModelSize = 'full' | 'small';

export function beatModelSize(value: string | undefined): BeatModelSize {
	return value === 'small' ? 'small' : 'full';
}

/** The stored beats for a package, or null when it has none yet (or an unreadable file). */
export async function readBeats(packageDir: string): Promise<SongBeats | null> {
	try {
		return parseBeats(JSON.parse(await readFile(join(packageDir, 'beats.json'), 'utf8')));
	} catch {
		return null;
	}
}

/** The SongMapper port on the Rust processor's Beat This! tracker. */
export class ProcessorSongMapper implements SongMapper {
	readonly id = 'processor-beat-this';
	readonly version: string;
	readonly #bin: string;
	readonly #modelsDir: string;
	readonly #size: BeatModelSize;

	constructor(bin: string, modelsDir: string, size: BeatModelSize = 'full') {
		this.#bin = bin;
		this.#modelsDir = modelsDir;
		this.#size = size;
		this.version = `beat-this-1.1.0-${size === 'full' ? 'final0' : 'small1'}`;
	}

	/** Makes beats.json for a package (cached by the processor unless the tracker changed). */
	async beatsFor(packageDir: string): Promise<SongBeats> {
		await runProcessor(this.#bin, ['beats', '--package', packageDir, '--models-dir', this.#modelsDir, '--size', this.#size]);
		const beats = await readBeats(packageDir);
		if (!beats) throw new Error(`beats.json in ${packageDir} is not something this app can read`);
		return beats;
	}

	async mapFor(packageDir: string, lines: Span[]): Promise<SongMap> {
		const beats = await this.beatsFor(packageDir);
		const pkg = JSON.parse(await readFile(join(packageDir, 'package.json'), 'utf8')) as { seconds?: unknown };
		const duration = typeof pkg.seconds === 'number' ? pkg.seconds : Math.max(0, ...beats.beats);
		return songMapOf(duration, lines, beats);
	}
}
