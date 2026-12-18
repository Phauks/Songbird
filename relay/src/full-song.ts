/**
 * Full songs on a song page (src/lib/core/songs/full-song.ts, docs/full-song.md):
 *
 *   POST /api/full-song  {song}  ->  {video}   the YouTube video a song page can play, or null
 *
 * Guests and the host both ask (Trevor, 2026-12-05: "guests and hosts"). The room finds the video
 * with no YouTube API key: song prep's match, then MusicBrainz's links for the song's ISRC, then
 * a YouTube search (the relay's own, then the running machine's; src/youtube-search.ts), which
 * never rents a machine. Each video is checked with
 * YouTube's oEmbed, which needs no key, so a video its owner keeps off other sites is skipped. The
 * answer is kept in the room's storage, so the next visit is instant. The video itself plays in
 * YouTube's own player on the device; nothing passes through the room or the machine.
 */
import type { SongVideoFinder, UploadSearch, VideoEmbedCheck } from '../../src/lib/core/ports.ts';
import { parseSong } from '../../src/lib/core/room/protocol.ts';
import {
	embedFromStatus,
	findFullSongVideo,
	fullSongEntryFresh,
	rankedVideoIds,
	youtubeIdsFromMusicBrainz,
	YOUTUBE_VIDEO_ID,
	type FullSongAnswer,
	type FullSongEntry
} from '../../src/lib/core/songs/full-song.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { APP_VERSION } from '../../src/lib/core/updates/version.ts';

/** MusicBrainz and YouTube are asked with the app's name and a contact, as MusicBrainz asks (https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting). */
const USER_AGENT = `Songbird/${APP_VERSION} ( https://github.com/Phauks/Songbird )`;
const ISRC = /^[A-Z0-9]{12}$/i;
const STORE_PREFIX = 'fullSong:';
/**
 * New lookups one room makes a minute; kept answers are not counted. Each lookup can ask
 * MusicBrainz, YouTube and the running machine, so a guest opening song page after song page must
 * not send unpaced searches (second app review, finding 15). Our own number: a person reads a song
 * page for a few seconds, so ten a minute covers a few people browsing at once. Over it the room
 * answers 429 and stores nothing, and the song page asks again on its next visit.
 */
export const FULL_SONG_LOOKUPS_PER_MINUTE = 10;

/** The upload song prep already matched for this song in this room. */
export class PrepVideoFinder implements SongVideoFinder {
	readonly id = 'prep';
	constructor(private readonly matched: (songId: string) => Promise<string | undefined>) {}
	async find(song: Song): Promise<string[]> {
		const id = await this.matched(song.id);
		return id && YOUTUBE_VIDEO_ID.test(id) ? [id] : [];
	}
}

/** MusicBrainz's YouTube links for the recordings with the song's ISRC (open data, no key). */
export class MusicBrainzVideoFinder implements SongVideoFinder {
	readonly id = 'musicbrainz';
	async find(song: Song): Promise<string[]> {
		if (!song.isrc || !ISRC.test(song.isrc)) return [];
		const url = `https://musicbrainz.org/ws/2/isrc/${song.isrc.toUpperCase()}?inc=url-rels&fmt=json`;
		const response = await fetch(url, { headers: { 'user-agent': USER_AGENT, accept: 'application/json' }, signal: AbortSignal.timeout(6000) });
		// An ISRC MusicBrainz does not know answers 404.
		if (response.status === 404) return [];
		if (!response.ok) throw new Error(`MusicBrainz answered ${response.status}`);
		return youtubeIdsFromMusicBrainz(await response.json());
	}
}

/** A YouTube search for the song's music video, ranked by song prep's rules. */
export class SearchVideoFinder implements SongVideoFinder {
	readonly id = 'search';
	constructor(private readonly uploads: UploadSearch) {}
	async find(song: Song): Promise<string[]> {
		return rankedVideoIds(song, await this.uploads.search(song.title, song.artist, true));
	}
}

/** YouTube's oEmbed: whether a video can play in its player on another site (no key). */
export class YouTubeEmbedCheck implements VideoEmbedCheck {
	async check(video: string): Promise<'ok' | 'blocked' | 'missing' | 'unknown'> {
		const watch = `https://www.youtube.com/watch?v=${video}`;
		const response = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, {
			headers: { 'user-agent': USER_AGENT },
			signal: AbortSignal.timeout(5000)
		});
		return embedFromStatus(response.status);
	}
}

export interface FullSongOptions {
	storage: Pick<DurableObjectStorage, 'get' | 'put' | 'delete'>;
	finders: readonly SongVideoFinder[];
	embed: VideoEmbedCheck;
	now?: () => number;
	log?: (message: string, detail?: string) => void;
}

/** One room's Full song lookups. */
export class RoomFullSongs {
	readonly #pending = new Map<string, Promise<string | null>>();
	/** When each new lookup in the last minute began (FULL_SONG_LOOKUPS_PER_MINUTE). */
	#lookups: number[] = [];

	constructor(private readonly o: FullSongOptions) {}

	async handle(request: Request): Promise<Response> {
		const headers = { 'cache-control': 'no-store' };
		if (request.method !== 'POST') return new Response('Use POST.', { status: 405, headers });
		let body: unknown;
		try {
			body = await request.json();
		} catch {
			return new Response('Send the song as JSON.', { status: 400, headers });
		}
		const song = parseSong((body as { song?: unknown } | null)?.song);
		if (!song) return new Response('Send the song as JSON.', { status: 400, headers });
		const video = await this.video(song);
		if (video === undefined) return new Response('Too many full song lookups. Try again in a minute.', { status: 429, headers: { ...headers, 'retry-after': '60' } });
		return Response.json({ video } satisfies FullSongAnswer, { headers });
	}

	/** Forgets a song's kept answer: the host changed its recording. */
	async forget(songId: string): Promise<void> {
		await this.o.storage.delete(STORE_PREFIX + songId);
	}

	/** The song's video: the kept answer, else one lookup at a time per song; undefined when the room has looked up enough for now. */
	async video(song: Song): Promise<string | null | undefined> {
		const now = this.o.now?.() ?? Date.now();
		const key = STORE_PREFIX + song.id;
		const kept = await this.o.storage.get<FullSongEntry>(key);
		if (fullSongEntryFresh(kept, now)) return kept.video;
		let pending = this.#pending.get(song.id);
		if (!pending) {
			this.#lookups = this.#lookups.filter((at) => now - at < 60_000);
			if (this.#lookups.length >= FULL_SONG_LOOKUPS_PER_MINUTE) return undefined;
			this.#lookups.push(now);
			pending = (async () => {
				const found = await findFullSongVideo(song, this.o.finders, this.o.embed);
				this.o.log?.(found ? `Full song for "${song.title}" from ${found.from}` : `No full song for "${song.title}"`);
				await this.o.storage.put(key, { video: found?.video ?? null, at: this.o.now?.() ?? Date.now() } satisfies FullSongEntry);
				return found?.video ?? null;
			})().finally(() => this.#pending.delete(song.id));
			this.#pending.set(song.id, pending);
		}
		return pending;
	}
}
