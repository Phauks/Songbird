/**
 * MelodyExtractor adapter: runs the Rust processor's pitch tracker on a stem package's vocal stem
 * and reads back `melody.json`. Everything runs on this machine (Trevor, 2026-12-03).
 *
 *   songbird-processor melody --package <cache>/<sha256>/<model>
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseMelody, type Melody } from '../src/lib/core/singing/melody.ts';
import type { MelodyExtractor } from '../src/lib/core/ports.ts';
import type { ProcessorEvent } from '../src/lib/core/prep/separation.ts';
import { runProcessor } from './separator.ts';

/** Matches PITCH_TAG in processor/src/melody.rs. */
export const PITCH_TAG = 'pyin-songbird-1';

export class ProcessorMelody implements MelodyExtractor {
	readonly id = 'processor-pyin';
	readonly version = PITCH_TAG;

	constructor(
		private readonly bin: string,
		private readonly onProgress?: (event: ProcessorEvent) => void
	) {}

	async melodyFor(packageDir: string): Promise<Melody> {
		await runProcessor(this.bin, ['melody', '--package', packageDir], this.onProgress);
		const melody = parseMelody(JSON.parse(await readFile(join(packageDir, 'melody.json'), 'utf8')));
		if (!melody) throw new Error(`melody.json in ${packageDir} is not a melody this app can read`);
		return melody;
	}
}
