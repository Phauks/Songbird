/**
 * Measures how loud a prepared song is, for even volume across songs: runs the Rust processor's
 * EBU R128 meter on a stem package and reads back `loudness.json`. Everything runs on this machine.
 *
 *   songbird-processor loudness --package <cache>/<sha256>/<model>
 *
 * Song prep calls `loudnessFor` right after separation. It is cheap (seconds) and cached by
 * LOUDNESS_TAG, and a failure only means the song plays at its own level, so callers should not
 * let it stop a song from being prepared.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProcessorEvent } from '../src/lib/core/separation.ts';
import { parseLoudness, type Loudness } from '../src/lib/core/sound.ts';
import { runProcessor } from './separator.ts';

export async function loudnessFor(
	bin: string,
	packageDir: string,
	onProgress?: (event: ProcessorEvent) => void
): Promise<Loudness> {
	await runProcessor(bin, ['loudness', '--package', packageDir], onProgress);
	const loudness = await readLoudness(packageDir);
	if (!loudness) throw new Error(`loudness.json in ${packageDir} is not something this app can read`);
	return loudness;
}

/** The stored measurement for a package, or null when it has none yet (or an unreadable one). */
export async function readLoudness(packageDir: string): Promise<Loudness | null> {
	try {
		return parseLoudness(JSON.parse(await readFile(join(packageDir, 'loudness.json'), 'utf8')));
	} catch {
		return null;
	}
}
