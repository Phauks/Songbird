/**
 * Song parts for duets and groups (src/lib/core/lyrics/parts.ts) at /api/songs/<song id>/parts:
 *
 * - GET: the song's lines (text, times and section labels from its timed lyrics) and the parts
 *   saved for it, if any. Screens work out the rest with the shared rules (partsFor, castFor).
 * - PUT (host only): saves the parts editor's parts as DATA_DIR/songs/<song>/parts.json. Parts
 *   belong to the song, not to one recording, so they live beside its facts, keyed by song id.
 * - DELETE (host only): forgets saved parts, so the quick rules apply again.
 *
 * Also works out, for live scoring, which stretches of the song each singer is scored on.
 */
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { demoLyrics, isDemoSong } from '../src/lib/core/stage/demo-stage.ts';
import { parseTimedLyrics } from '../src/lib/core/lyrics/lyrics.ts';
import { parseSongParts, partLines, singerRanges, type PartSourceLine, type SongParts } from '../src/lib/core/lyrics/parts.ts';
import { singersOf, type QueueEntry, type RoomState } from '../src/lib/core/room/queue.ts';
import type { Song } from '../src/lib/core/songs/songs.ts';
import { packageDirFor, songFolder } from './song-packages.ts';

const SONG_PARTS = /^\/api\/songs\/([A-Za-z0-9:._%-]{1,200})\/parts$/;
/** A parts file is a few kilobytes; anything far bigger is not one. */
const MAX_BODY = 256 * 1024;

export interface PartsApiOptions {
	dataDir: string;
	stemsDir: string;
	isHost: (request: Request) => boolean;
	/** Called after the host saves or clears a song's parts. */
	changed: (songId: string) => void;
}

type Ranges = (singer: string) => [number, number][] | undefined;

export class PartsApi {
	/** Saved parts by song id (null when none), read once and kept until the host changes them. */
	private readonly saved = new Map<string, SongParts | null>();

	constructor(private readonly options: PartsApiOptions) {}

	/** Answers a parts request, or returns null when the path is not ours. */
	async handle(request: Request, url: URL, room: RoomState): Promise<Response | null> {
		const match = SONG_PARTS.exec(url.pathname);
		if (!match) return null;
		const id = decodeURIComponent(match[1]);
		const song = [room.nowPlaying, ...room.queue, ...room.history].find((entry) => entry?.song.id === id)?.song;
		if (!song) return new Response('Not in tonight’s songs', { status: 404 });
		if (request.method === 'GET') {
			const lines = partLines(await this.lyricsLines(song));
			return Response.json({ lines, saved: await this.savedParts(id) });
		}
		if (!this.options.isHost(request)) return new Response('Host only', { status: 403 });
		if (request.method === 'DELETE') {
			await rm(this.file(id), { force: true });
			this.saved.set(id, null);
			this.options.changed(id);
			return new Response(null, { status: 204 });
		}
		if (request.method !== 'PUT') return new Response('Method not allowed', { status: 405 });
		const text = await request.text();
		if (text.length > MAX_BODY) return new Response('Too big', { status: 413 });
		let parts: SongParts | null = null;
		try {
			parts = parseSongParts(JSON.parse(text));
		} catch {
			parts = null;
		}
		if (!parts) return new Response('Not a parts file', { status: 400 });
		const saved: SongParts = { ...parts, source: 'saved' };
		await mkdir(join(this.options.dataDir, 'songs', songFolder(id)), { recursive: true });
		await Bun.write(this.file(id), JSON.stringify(saved));
		this.saved.set(id, saved);
		this.options.changed(id);
		return Response.json(saved);
	}

	/** For live scoring: the stretches each singer of this entry is scored on. */
	async rangesFor(entry: QueueEntry | null): Promise<Ranges> {
		if (!entry) return () => undefined;
		const singers = singersOf(entry);
		// A side by side battle: everyone sings the whole song (party/battle.ts).
		if (singers.length < 2 || entry.battle?.format === 'side') return () => undefined;
		const lines = await this.lyricsLines(entry.song);
		return singerRanges(singers, entry.cast, lines, await this.savedParts(entry.song.id));
	}

	/**
	 * For duet suggestions: the stretches of the song each of two singers would sing with the
	 * saved or default parts. Null when the song has no timed lyrics.
	 */
	async duetRanges(song: Song): Promise<[[number, number][], [number, number][]] | null> {
		const lines = await this.lyricsLines(song);
		if (!lines.length) return null;
		const ranges = singerRanges(['1', '2'], undefined, lines, await this.savedParts(song.id));
		return [ranges('1') ?? [], ranges('2') ?? []];
	}

	/** The song's timed lyric lines: lyrics.json in its package, invented ones for demo songs, else none. */
	private async lyricsLines(song: Song): Promise<PartSourceLine[]> {
		const dir = await packageDirFor(this.options.dataDir, this.options.stemsDir, song.id);
		const file = dir ? Bun.file(join(dir, 'lyrics.json')) : null;
		if (file && (await file.exists())) {
			try {
				return parseTimedLyrics(await file.json()).lines;
			} catch (error) {
				console.error(`Bad lyrics for ${song.id}: ${error instanceof Error ? error.message : error}`);
				return [];
			}
		}
		return isDemoSong(song.id) ? demoLyrics(song.id, song.duration).lines : [];
	}

	private async savedParts(id: string): Promise<SongParts | null> {
		const known = this.saved.get(id);
		if (known !== undefined) return known;
		const file = Bun.file(this.file(id));
		let parts: SongParts | null = null;
		if (await file.exists()) {
			try {
				parts = parseSongParts(await file.json());
			} catch {
				parts = null;
			}
			if (!parts) console.error(`Parts file for ${id} is damaged; using the quick rules.`);
		}
		this.saved.set(id, parts);
		return parts;
	}

	private file(id: string): string {
		return join(this.options.dataDir, 'songs', songFolder(id), 'parts.json');
	}
}
