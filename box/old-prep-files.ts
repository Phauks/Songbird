/**
 * Removes what the app kept for preparing songs on the host's own computer, before song prep
 * moved to the rented GPU (Trevor, 2026-12-04: "we have moved to total rental"; PR #96). The
 * programs (yt-dlp, Deno, audio.cpp) and models took about 1.5 to 3 GB of the data folder and
 * nothing reads them now (docs/storage.md, "Old files from before total rental").
 *
 * Runs at every start and does nothing once they are gone. Only these names directly inside the
 * data folder are touched; songs prepared before total rental keep their stems.
 */
import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';

/** Folders and files in the data folder that only local song prep used. */
export const OLD_PREP_FILES = ['tools', 'models', 'tool-settings.json', 'prep-speed.json'] as const;

/** Bytes in a file or folder, not following links. */
function bytes(path: string): number {
	try {
		const stat = lstatSync(path);
		if (!stat.isDirectory()) return stat.size;
		let total = 0;
		for (const name of readdirSync(path)) total += bytes(join(path, name));
		return total;
	} catch {
		return 0;
	}
}

/** Deletes the old prep files in `dataDir`; resolves to the bytes freed (0 when none were there). */
export async function removeOldPrepFiles(dataDir: string, log?: (message: string, detail?: unknown) => void): Promise<number> {
	let freed = 0;
	const removed: string[] = [];
	for (const name of OLD_PREP_FILES) {
		const path = join(dataDir, name);
		if (!existsSync(path)) continue;
		const size = bytes(path);
		try {
			await rm(path, { recursive: true, force: true });
			freed += size;
			removed.push(name);
		} catch (error) {
			log?.('an old song prep file could not be removed', { path, error: String(error) });
		}
	}
	if (removed.length) log?.('removed old song prep files', { removed, freed });
	return freed;
}
