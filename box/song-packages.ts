/**
 * Where a song's prepared files are found on the room server.
 *
 * Each catalogue song gets a folder `<data>/songs/<song folder>/`. Song preparation (finding the
 * recording, separating stems, the melody) writes `package.json` there once the stems exist:
 *
 *   { "sha256": "<recording hash>", "model": "<separation model>" }
 *
 * which points at the stem package `<stems>/<sha256>/<model>/`, where `stems.json`, the stems and
 * `melody.json` live. Song facts and similar per-song files can sit next to `package.json`.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** A song id as a folder name: "deezer:123" becomes "deezer_123" (no colons on Windows). */
export function songFolder(songId: string): string {
	return songId.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 128);
}

export interface PackagePointer {
	sha256: string;
	model: string;
}

/** The stem package folder for a song, or null when the song has not been prepared. */
export async function packageDirFor(dataDir: string, stemsDir: string, songId: string): Promise<string | null> {
	const file = join(dataDir, 'songs', songFolder(songId), 'package.json');
	if (!existsSync(file)) return null;
	try {
		const pointer = JSON.parse(await readFile(file, 'utf8')) as Partial<PackagePointer>;
		if (typeof pointer.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(pointer.sha256)) return null;
		if (typeof pointer.model !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(pointer.model)) return null;
		const dir = join(stemsDir, pointer.sha256, pointer.model);
		return existsSync(dir) ? dir : null;
	} catch {
		return null;
	}
}
