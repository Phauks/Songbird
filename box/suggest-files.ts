/**
 * Where the Bun room server keeps song suggestions between nights: the settings, singers' voices
 * and the Last.fm key, as files in its data folder. The suggestions part itself is shared with
 * the relay (relay/src/suggestions.ts), which keeps them in the host's own object instead.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SuggestStored } from '../relay/src/suggestions.ts';

const FILES = { settings: 'suggest-settings.json', voices: 'voices.json', lastfmKey: 'lastfm-key.txt' } as const;

function read(file: string): string | null {
	try {
		return existsSync(file) ? readFileSync(file, 'utf8') : null;
	} catch {
		return null;
	}
}

function json(text: string | null): unknown {
	try {
		return text === null ? null : JSON.parse(text);
	} catch {
		return null;
	}
}

export function readSuggestFiles(dataDir: string): SuggestStored {
	return {
		settings: json(read(join(dataDir, FILES.settings))),
		voices: json(read(join(dataDir, FILES.voices))),
		lastfmKey: read(join(dataDir, FILES.lastfmKey))?.trim() ?? ''
	};
}

export function saveSuggestFile(dataDir: string) {
	return async <K extends keyof SuggestStored>(what: K, value: SuggestStored[K]): Promise<void> => {
		mkdirSync(dataDir, { recursive: true });
		const file = join(dataDir, FILES[what]);
		if (what === 'lastfmKey') return writeFileSync(file, String(value), { mode: 0o600 });
		writeFileSync(`${file}.tmp`, JSON.stringify(value));
		renameSync(`${file}.tmp`, file);
	};
}
