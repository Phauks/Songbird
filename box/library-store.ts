import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { upgradeLibrary, type Library } from '../src/lib/core/songs/library.ts';
import type { LibraryStore } from '../src/lib/core/ports.ts';

/**
 * Keeps favorites and song history in one JSON file in the app's data folder
 * (DATA_DIR/library.json). It is written to a temporary file first and then renamed, so a
 * crash mid-write never leaves half a file.
 */
export class JsonLibraryStore implements LibraryStore {
	constructor(readonly file: string) {}

	async load(): Promise<Library> {
		if (!existsSync(this.file)) return upgradeLibrary(null);
		try {
			return upgradeLibrary(JSON.parse(readFileSync(this.file, 'utf8')));
		} catch {
			// A damaged file: keep it aside and start an empty library.
			renameSync(this.file, `${this.file}.damaged-${Date.now()}`);
			return upgradeLibrary(null);
		}
	}

	async save(library: Library): Promise<void> {
		mkdirSync(dirname(this.file), { recursive: true });
		const temporary = `${this.file}.tmp`;
		writeFileSync(temporary, JSON.stringify(library));
		renameSync(temporary, this.file);
	}
}
