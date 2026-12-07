/**
 * What the screens read about a song beyond its stems, answered from the song's files
 * (src/song-data.ts), and the host's saved duet and group parts, kept in the host's object so they
 * last from room to room:
 *
 *   GET        /api/songs/<id>/(melody|lyrics|songmap|envelopes|roman|parts)
 *   PUT|DELETE /api/songs/<id>/parts      host only: saves or forgets the parts editor's parts
 *   GET        /api/songs/<id>/lyrics-details  host only, for any song (#lyricsDetails)
 *
 * Saving parts bumps `RoomState.partsRev`, so every screen reads them again.
 */
import { parseSongParts, type SongParts } from '../../src/lib/core/lyrics/parts.ts';
import type { RoomState } from '../../src/lib/core/room/queue.ts';
import type { LyricsDetailsAnswer } from '../../src/lib/core/lyrics/details.ts';
import type { LyricsEntrySource } from '../../src/lib/core/ports.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { songInRoom, type RoomSongData } from './song-data.ts';

/** A song not in the room, as a Lyrics details request names it. Null without a title and artist. */
export function songFromQuery(id: string, url: URL): Song | null {
	const title = (url.searchParams.get('title') ?? '').trim().slice(0, 200);
	const artist = (url.searchParams.get('artist') ?? '').trim().slice(0, 200);
	if (!title || !artist) return null;
	const album = (url.searchParams.get('album') ?? '').trim().slice(0, 200);
	const duration = Math.max(0, Math.min(3600, Number(url.searchParams.get('duration')) || 0));
	return { id, title, artist, duration, colors: ['#000000', '#000000'], ...(album ? { album } : {}) };
}

/** What the host's object offers for saved parts. */
export interface PartsShelf {
	songParts(songId: string): Promise<SongParts | null>;
	saveSongParts(songId: string, parts: SongParts | null): Promise<void>;
}

export interface SongsOptions {
	data: RoomSongData;
	/** LRCLIB today (song-lyrics.ts), for Lyrics details before the words are timed. */
	lyrics: LyricsEntrySource;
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
		if (what === 'lyrics-details') return this.#lyricsDetails(request, room, songId, isHost);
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

	/**
	 * Lyrics details for any song, host only (core/lyrics/details.ts and found.ts): what LRCLIB has,
	 * from the song's kept lookup once its words are timed and from LRCLIB itself until then, and
	 * the timing report once there is one. A song not in this room names itself in the query.
	 */
	async #lyricsDetails(request: Request, room: RoomState, songId: string, isHost: () => Promise<boolean>): Promise<Response> {
		if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
		if (!(await isHost())) return Response.json({ error: 'host-only' }, { status: 403 });
		const song = songInRoom(room, songId) ?? songFromQuery(songId, new URL(request.url));
		if (!song) return Response.json({ error: 'bad-request' }, { status: 400 });
		const timed = this.o.data.lyricsDetails(song);
		const sent = timed?.wordsFrom === 'sent';
		const found = sent ? null : (this.o.data.found(song) ?? (await this.o.lyrics.entry(song).catch(() => null)));
		const answer: LyricsDetailsAnswer = { found, timed };
		return Response.json(answer, { headers: { 'cache-control': 'no-store' } });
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
