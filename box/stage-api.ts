/**
 * Files the stage reads beside a song's lyrics and stems:
 *
 * - /api/songs/<song id>/envelopes: each stem's loudness 30 times a second
 *   (processor/src/envelope.rs).
 * - /api/songs/<song id>/roman: Latin letters for non-Latin lyrics (processor/src/roman.rs),
 *   made from the song's timed lyrics as roman.json.
 *
 * Both are made on the rented GPU worker with the rest of the song (box/prep.ts) and read from
 * the song's package here, or invented for the invented demo songs.
 */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { demoEnvelopes, demoRoman, isDemoSong } from '../src/lib/core/stage/demo-stage.ts';
import { parseEnvelopes, parseRoman, type RomanLine, type StemEnvelopes } from '../src/lib/core/stage/look.ts';
import type { RoomState } from '../src/lib/core/room/queue.ts';
import type { Song } from '../src/lib/core/songs/songs.ts';
import { packageDirFor } from './song-packages.ts';

const SONG_FILE = /^\/api\/songs\/([A-Za-z0-9:._%-]{1,200})\/(envelopes|roman)$/;

export interface StageApiOptions {
	dataDir: string;
	stemsDir: string;
}

type Roman = (RomanLine | null)[];

export class StageApi {
	private readonly envelopes = new Map<string, Promise<StemEnvelopes | null>>();
	/** Keyed by song id and roman.json's change time, so a song prepared again is read again. */
	private readonly roman = new Map<string, Promise<Roman | null>>();

	constructor(private readonly options: StageApiOptions) {}

	/** Answers a stage file request, or returns null when the path is not one of ours. */
	async handle(url: URL, room: RoomState): Promise<Response | null> {
		const match = SONG_FILE.exec(url.pathname);
		if (!match) return null;
		const id = decodeURIComponent(match[1]);
		const song = [room.nowPlaying, ...room.queue, ...room.history].find((entry) => entry?.song.id === id)?.song;
		if (!song) return notReady();
		if (match[2] === 'envelopes') {
			const envelopes = await this.once(this.envelopes, song.id, song.id, () => this.loadEnvelopes(song));
			return envelopes ? Response.json(envelopes) : notReady();
		}
		const dir = await packageDirFor(this.options.dataDir, this.options.stemsDir, song.id);
		const lyricsTime = dir ? await changeTime(join(dir, 'roman.json')) : 0;
		const lines = await this.once(this.roman, `${song.id}@${lyricsTime}`, song.id, () => this.loadRoman(song, dir));
		return lines ? Response.json({ version: 1, lines }) : notReady();
	}

	/**
	 * Loads once per key and shares the answer. A failure or a missing file is looked up again
	 * after 30 seconds, for a song prepared later.
	 */
	private once<T>(cache: Map<string, Promise<T | null>>, key: string, songId: string, load: () => Promise<T | null>) {
		let found = cache.get(key);
		if (!found) {
			found = load().catch((error) => {
				console.error(`No stage file for ${songId}: ${error instanceof Error ? error.message : error}`);
				return null;
			});
			cache.set(key, found);
			found.then((value) => value ?? setTimeout(() => cache.delete(key), 30_000));
		}
		return found;
	}

	private async loadEnvelopes(song: Song): Promise<StemEnvelopes | null> {
		const dir = await packageDirFor(this.options.dataDir, this.options.stemsDir, song.id);
		if (dir) {
			const file = Bun.file(join(dir, 'envelopes.json'));
			if (await file.exists()) return parseEnvelopes(await file.json());
		}
		return isDemoSong(song.id) ? demoEnvelopes(song.id, song.duration) : null;
	}

	private async loadRoman(song: Song, dir: string | null): Promise<Roman | null> {
		if (dir) {
			const file = Bun.file(join(dir, 'roman.json'));
			if (await file.exists()) return parseRoman(await file.json());
		}
		return isDemoSong(song.id) ? demoRoman(song.id, song.duration) : null;
	}
}

function notReady() {
	return new Response('Not prepared yet', { status: 404 });
}

async function changeTime(path: string): Promise<number> {
	try {
		return (await stat(path)).mtimeMs;
	} catch {
		return 0;
	}
}
