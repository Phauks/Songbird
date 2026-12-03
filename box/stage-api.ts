/**
 * Files the stage visuals read, at /api/songs/<song id>/envelopes: each stem's loudness 30 times
 * a second (processor/src/envelope.rs). Read from the song's package, made with the Rust
 * processor when the package lacks them, or invented for the invented demo songs.
 */
import { join } from 'node:path';
import { demoEnvelopes, isDemoSong } from '../src/lib/core/demo-stage.ts';
import { parseEnvelopes, type StemEnvelopes } from '../src/lib/core/look.ts';
import type { RoomState } from '../src/lib/core/queue.ts';
import type { Song } from '../src/lib/core/songs.ts';
import { runProcessor } from './separator.ts';
import { packageDirFor } from './song-packages.ts';

const SONG_ENVELOPES = /^\/api\/songs\/([A-Za-z0-9:._%-]{1,200})\/envelopes$/;

export interface StageApiOptions {
	dataDir: string;
	stemsDir: string;
	/** The Rust processor binary, or empty when there is none. */
	processor: string;
}

export class StageApi {
	private readonly found = new Map<string, Promise<StemEnvelopes | null>>();

	constructor(private readonly options: StageApiOptions) {}

	/** Answers a stage file request, or returns null when the path is not one of ours. */
	async handle(url: URL, room: RoomState): Promise<Response | null> {
		const match = SONG_ENVELOPES.exec(url.pathname);
		if (!match) return null;
		const id = decodeURIComponent(match[1]);
		const song = [room.nowPlaying, ...room.queue, ...room.history].find((entry) => entry?.song.id === id)?.song;
		const envelopes = song ? await this.envelopesFor(song) : null;
		return envelopes ? Response.json(envelopes) : new Response('Not prepared yet', { status: 404 });
	}

	private envelopesFor(song: Song): Promise<StemEnvelopes | null> {
		let found = this.found.get(song.id);
		if (!found) {
			found = this.load(song).catch((error) => {
				console.error(`No stem envelopes for ${song.id}: ${error instanceof Error ? error.message : error}`);
				return null;
			});
			this.found.set(song.id, found);
			// A song prepared later is looked up again.
			found.then((envelopes) => envelopes ?? setTimeout(() => this.found.delete(song.id), 30_000));
		}
		return found;
	}

	private async load(song: Song): Promise<StemEnvelopes | null> {
		const dir = await packageDirFor(this.options.dataDir, this.options.stemsDir, song.id);
		if (dir) {
			const file = Bun.file(join(dir, 'envelopes.json'));
			if (!(await file.exists()) && this.options.processor)
				await runProcessor(this.options.processor, ['envelopes', '--package', dir]);
			if (await file.exists()) return parseEnvelopes(await file.json());
		}
		return isDemoSong(song.id) ? demoEnvelopes(song.id, song.duration) : null;
	}
}
