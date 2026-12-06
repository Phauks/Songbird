/**
 * What the screens read about a song beyond its stems, answered from the song's files
 * (src/song-data.ts), and the host's saved duet and group parts, kept in the host's object so they
 * last from room to room:
 *
 *   GET        /api/songs/<id>/(melody|lyrics|songmap|envelopes|roman|parts)
 *   PUT|DELETE /api/songs/<id>/parts      host only: saves or forgets the parts editor's parts
 *
 * Saving parts bumps `RoomState.partsRev`, so every screen reads them again.
 */
import { parseSongParts, type SongParts } from '../../src/lib/core/lyrics/parts.ts';
import type { RoomState } from '../../src/lib/core/room/queue.ts';
import { songInRoom, type RoomSongData } from './song-data.ts';

/** What the host's object offers for saved parts. */
export interface PartsShelf {
	songParts(songId: string): Promise<SongParts | null>;
	saveSongParts(songId: string, parts: SongParts | null): Promise<void>;
}

export interface SongsOptions {
	data: RoomSongData;
	host: () => Promise<PartsShelf>;
	/** Parts were saved or forgotten: the room is saved with this new `partsRev` and sent out. */
	onPartsChanged: (next: RoomState) => Promise<void>;
}

/** A parts file is a few kilobytes; anything far bigger is not one. */
const MAX_PARTS_BYTES = 256 * 1024;

export class RoomSongs {
	/** The host's saved parts by song id (null: none saved), read from the host's object once per wake. */
	readonly #parts = new Map<string, SongParts | null>();

	constructor(private readonly o: SongsOptions) {}

	async savedParts(songId: string): Promise<SongParts | null> {
		if (!this.#parts.has(songId)) this.#parts.set(songId, await (await this.o.host()).songParts(songId));
		return this.#parts.get(songId) ?? null;
	}

	/** Forgets what this wake read (a new room starts). */
	forget(): void {
		this.#parts.clear();
	}

	/** A song's lyrics, melody and other files, for any song in this room. */
	async handle(request: Request, room: RoomState, songId: string, what: string, isHost: () => Promise<boolean>): Promise<Response> {
		const song = songInRoom(room, songId);
		if (!song) return new Response('Not in this room', { status: 404 });
		if (what === 'parts' && request.method !== 'GET') return this.#saveParts(request, room, songId, isHost);
		if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
		const data = this.o.data;
		const notReady = () => new Response('Not prepared yet', { status: 404 });
		switch (what) {
			case 'melody': {
				if (!room.scoring.tune) return new Response('Finding the tune is turned off', { status: 404 });
				const melody = data.melody(song);
				return melody ? Response.json(melody) : notReady();
			}
			case 'lyrics': {
				const lyrics = data.lyrics(song);
				return lyrics ? Response.json(lyrics) : notReady();
			}
			case 'lyrics-details': {
				if (!(await isHost())) return Response.json({ error: 'host-only' }, { status: 403 });
				const details = data.lyricsDetails(song);
				return details ? Response.json(details) : notReady();
			}
			case 'songmap': {
				const map = data.songMap(song);
				return map ? Response.json(map) : notReady();
			}
			case 'envelopes': {
				const envelopes = data.envelopes(song);
				return envelopes ? Response.json(envelopes) : notReady();
			}
			case 'roman': {
				const lines = data.roman(song);
				return lines ? Response.json({ version: 1, lines }) : notReady();
			}
			default:
				return Response.json({ lines: data.partLines(song), saved: await this.savedParts(songId) });
		}
	}

	/** PUT saves the parts editor's parts for a song, DELETE forgets them; host only. */
	async #saveParts(request: Request, room: RoomState, songId: string, isHost: () => Promise<boolean>): Promise<Response> {
		if (!(await isHost())) return Response.json({ error: 'host-only' }, { status: 403 });
		let parts: SongParts | null = null;
		if (request.method === 'PUT') {
			const text = await request.text();
			if (text.length > MAX_PARTS_BYTES) return new Response('Too big', { status: 413 });
			try {
				parts = parseSongParts(JSON.parse(text));
			} catch {
				parts = null;
			}
			if (!parts) return new Response('Not a parts file', { status: 400 });
			parts = { ...parts, source: 'saved' };
		} else if (request.method !== 'DELETE') return new Response('Method not allowed', { status: 405 });
		await (await this.o.host()).saveSongParts(songId, parts);
		this.#parts.set(songId, parts);
		await this.o.onPartsChanged({ ...room, partsRev: room.partsRev + 1 });
		return parts ? Response.json(parts) : new Response(null, { status: 204 });
	}
}
