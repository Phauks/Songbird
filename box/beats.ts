/**
 * A prepared song's beats and bar starts, so skips, break trims and endings land on bar lines
 * (docs/beats.md). The rented GPU worker finds them with Beat This! and song prep saves them as
 * `beats.json` beside the stems (box/prep.ts). A song without them uses plain fades.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseBeats, type SongBeats } from '../src/lib/core/playback/trim.ts';

/** The stored beats for a package, or null when it has none yet (or an unreadable file). */
export async function readBeats(packageDir: string): Promise<SongBeats | null> {
	try {
		return parseBeats(JSON.parse(await readFile(join(packageDir, 'beats.json'), 'utf8')));
	} catch {
		return null;
	}
}
