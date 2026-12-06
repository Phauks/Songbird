import { recordingIdsFromUrl, watchAddress } from '../../src/lib/core/songs/youtube-link.ts';
import { isMbid, listenCounts, musicBrainzQuery, rankRecordings, songFromMusicBrainz } from '../../src/lib/core/songs/catalog.ts';
import type { CatalogProvider } from '../../src/lib/core/ports.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { APP_VERSION } from '../../src/lib/core/updates/version.ts';

const API = 'https://musicbrainz.org/ws/2';
const LISTENBRAINZ = 'https://api.listenbrainz.org/1/popularity/recording';
/** MusicBrainz allows about one request a second from each address, so requests wait their turn. */
const GAP_MS = 1100;
/** A guest waiting longer than this gets the next catalogue instead. */
const MAX_WAIT_MS = 4000;
const CACHE_MS = 10 * 60_000;
const CACHE_SIZE = 200;

/**
 * CatalogProvider using MusicBrainz, the open music database, which needs no key
 * (https://musicbrainz.org/doc/MusicBrainz_API). Its core data is public domain (CC0,
 * https://musicbrainz.org/doc/About/Data_License). It is the fallback when Deezer fails
 * (Trevor, 2026-12-03). It has no chart, so an empty search fails and the next catalogue answers.
 * Results are put in order with ListenBrainz listen counts, so originals come before covers.
 *
 * MusicBrainz asks every app to send a User-Agent naming it, with contact details
 * (https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting). SONGBIRD_CONTACT adds those.
 */
export class MusicBrainzCatalog implements CatalogProvider {
	readonly id = 'musicbrainz';
	readonly name = 'MusicBrainz';
	#cache = new Map<string, { at: number; songs: Song[] }>();
	#nextSlot = 0;

	constructor(private readonly contact = process.env.SONGBIRD_CONTACT ?? '') {}

	async search(query: string): Promise<Song[]> {
		const lucene = musicBrainzQuery(query);
		if (!lucene) throw new Error('MusicBrainz has no chart of popular songs.');
		const cached = this.#cache.get(lucene);
		if (cached && Date.now() - cached.at < CACHE_MS) return cached.songs;
		const data = (await this.#get(`/recording?fmt=json&limit=100&query=${encodeURIComponent(lucene)}`)) as {
			recordings?: unknown[];
		};
		const recordings = Array.isArray(data?.recordings) ? data.recordings : [];
		const songs = rankRecordings(recordings, await this.#listens(recordings)).slice(0, 30);
		this.#cache.delete(lucene);
		this.#cache.set(lucene, { at: Date.now(), songs });
		if (this.#cache.size > CACHE_SIZE) this.#cache.delete(this.#cache.keys().next().value!);
		return songs;
	}

	async get(id: string): Promise<Song | undefined> {
		const mbid = id.startsWith('musicbrainz:') ? id.slice('musicbrainz:'.length) : '';
		if (!isMbid(mbid)) return undefined;
		const data = await this.#get(`/recording/${mbid}?fmt=json&inc=artist-credits+isrcs+releases+release-groups`);
		return songFromMusicBrainz(data) ?? undefined;
	}

	/**
	 * The recording that lists this YouTube video as its own (a URL relationship), as a song with
	 * its ISRC; empty when MusicBrainz links none, and throws when MusicBrainz did not answer. Two
	 * requests in turn: the URL, then the recording.
	 */
	async recordingsForVideo(video: string): Promise<Song[]> {
		const resource = encodeURIComponent(watchAddress(video));
		let links: unknown;
		try {
			links = await this.#get(`/url?fmt=json&inc=recording-rels&resource=${resource}`);
		} catch (error) {
			// 404 is how MusicBrainz says it has no such link; anything else is a failure.
			if (String(error).includes('answered 404')) return [];
			throw error;
		}
		const first = recordingIdsFromUrl(links)[0];
		const song = first ? await this.get(`musicbrainz:${first}`) : undefined;
		return song ? [song] : [];
	}

	async #get(path: string): Promise<unknown> {
		await this.#turn();
		const response = await fetch(API + path, {
			headers: { 'User-Agent': this.#agent(), Accept: 'application/json' },
			signal: AbortSignal.timeout(6000)
		});
		// 503 is how MusicBrainz says "too many requests".
		if (!response.ok) throw new Error(`MusicBrainz answered ${response.status}`);
		return response.json();
	}

	/** Listen counts for ordering; if ListenBrainz does not answer, the search still works. */
	async #listens(recordings: readonly unknown[]): Promise<Map<string, number>> {
		const ids = recordings.map((item) => (item as { id?: unknown } | null)?.id).filter(isMbid);
		if (!ids.length) return new Map();
		try {
			const response = await fetch(LISTENBRAINZ, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', 'User-Agent': this.#agent() },
				body: JSON.stringify({ recording_mbids: ids }),
				signal: AbortSignal.timeout(3000)
			});
			return response.ok ? listenCounts(await response.json()) : new Map();
		} catch {
			return new Map();
		}
	}

	#agent(): string {
		return `Songbird/${APP_VERSION}${this.contact ? ` ( ${this.contact} )` : ''}`;
	}

	/** Waits for this request's slot, or gives up if the line is too long. */
	async #turn(): Promise<void> {
		const now = Date.now();
		const slot = Math.max(now, this.#nextSlot);
		if (slot - now > MAX_WAIT_MS) throw new Error('MusicBrainz is busy.');
		this.#nextSlot = slot + GAP_MS;
		if (slot > now) await new Promise((resolve) => setTimeout(resolve, slot - now));
	}
}
