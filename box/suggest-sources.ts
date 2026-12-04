/**
 * Outside sources for song suggestions (ports in src/lib/core/ports.ts, answers read in
 * src/lib/core/suggest/sources.ts, which lists each source and its terms). Only artist names,
 * MusicBrainz IDs and song names are sent: no audio and no singers' names.
 *
 * Every service asks apps to go slowly and to name themselves in the User-Agent (MusicBrainz:
 * https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting; ListenBrainz:
 * https://listenbrainz.readthedocs.io/en/latest/users/api/index.html#rate-limiting; Wikidata:
 * https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_User-Agent_Policy), so each
 * host gets at most one request a second and answers are kept for a day.
 */
import type { PopularityProvider, SimilarityProvider, SongRef, VoicePriorProvider } from '../src/lib/core/ports.ts';
import {
	artistMbid,
	lastFmSimilar,
	lastFmTop,
	listenBrainzSimilar,
	listenBrainzSitewide,
	listenBrainzTop,
	voiceTypeQuery,
	wikidataVoiceType
} from '../src/lib/core/suggest/sources.ts';
import type { VoiceType } from '../src/lib/core/suggest/song-profile.ts';
import { foldForSearch } from '../src/lib/core/languages/text.ts';
import { APP_VERSION } from '../src/lib/core/updates/version.ts';

const GAP_MS = 1100;
const CACHE_MS = 24 * 60 * 60_000;
const CACHE_SIZE = 2000;
/** A lookup waiting longer than this for its turn is dropped; suggestions show what they have. */
const MAX_WAIT_MS = 20_000;

/** One-a-second requests per host, with a day's cache. Shared by every adapter here. */
export class PoliteFetch {
	#next = new Map<string, number>();
	#cache = new Map<string, { at: number; value: Promise<unknown> }>();

	constructor(private readonly contact = process.env.SONGBIRD_CONTACT ?? '') {}

	get agent(): string {
		return `Songbird/${APP_VERSION}${this.contact ? ` ( ${this.contact} )` : ''}`;
	}

	/** GET JSON, or null when the service fails or is too busy. Failures are not cached for long. */
	json(url: string, headers: Record<string, string> = {}): Promise<unknown> {
		const cached = this.#cache.get(url);
		if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
		const value = this.#fetch(url, headers);
		this.#cache.set(url, { at: Date.now(), value });
		if (this.#cache.size > CACHE_SIZE) this.#cache.delete(this.#cache.keys().next().value!);
		value.then((v) => {
			// Try again in ten minutes rather than a day.
			if (v === null) this.#cache.set(url, { at: Date.now() - CACHE_MS + 10 * 60_000, value });
		});
		return value;
	}

	async #fetch(url: string, headers: Record<string, string>): Promise<unknown> {
		const host = new URL(url).host;
		const now = Date.now();
		const slot = Math.max(now, this.#next.get(host) ?? 0);
		if (slot - now > MAX_WAIT_MS) return null;
		this.#next.set(host, slot + GAP_MS);
		if (slot > now) await new Promise((resolve) => setTimeout(resolve, slot - now));
		try {
			const response = await fetch(url, {
				headers: { 'User-Agent': this.agent, Accept: 'application/json', ...headers },
				signal: AbortSignal.timeout(8000)
			});
			return response.ok ? await response.json() : null;
		} catch {
			return null;
		}
	}

	/** An artist's MusicBrainz ID, by exact (folded) name. */
	async mbid(artist: string): Promise<string | null> {
		const query = encodeURIComponent(`artist:"${artist.replace(/["\\]/g, ' ')}"`);
		const data = await this.json(`https://musicbrainz.org/ws/2/artist?fmt=json&limit=5&query=${query}`);
		return artistMbid(data, artist);
	}
}

/** The similarity data ListenBrainz's own LB Radio uses (checked 2026-12-03). */
const SIMILAR_ALGORITHM = 'session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30';

export class ListenBrainzSimilarity implements SimilarityProvider {
	readonly id = 'listenbrainz';
	constructor(private readonly web: PoliteFetch) {}

	async similarArtists(artist: string, limit: number): Promise<{ name: string; score: number }[]> {
		const mbid = await this.web.mbid(artist);
		if (!mbid) return [];
		const data = await this.web.json(
			`https://labs.api.listenbrainz.org/similar-artists/json?artist_mbids=${mbid}&algorithm=${SIMILAR_ALGORITHM}`
		);
		return listenBrainzSimilar(data, limit).filter((a) => foldForSearch(a.name) !== foldForSearch(artist));
	}

	async topSongs(artist: string, limit: number): Promise<SongRef[]> {
		const mbid = await this.web.mbid(artist);
		if (!mbid) return [];
		return listenBrainzTop(await this.web.json(`https://api.listenbrainz.org/1/popularity/top-recordings-for-artist/${mbid}`), limit);
	}
}

export class ListenBrainzPopularity implements PopularityProvider {
	readonly id = 'listenbrainz';
	constructor(private readonly web: PoliteFetch) {}

	async topSongs(limit: number): Promise<SongRef[]> {
		const data = await this.web.json(`https://api.listenbrainz.org/1/stats/sitewide/recordings?range=month&count=100`);
		return listenBrainzSitewide(data, limit);
	}
}

/** Last.fm, with the host's own free key; its terms allow non-commercial use (https://www.last.fm/api/tos). */
export class LastFmSimilarity implements SimilarityProvider {
	readonly id = 'lastfm';
	constructor(
		private readonly web: PoliteFetch,
		private readonly key: () => string
	) {}

	#url(method: string, artist: string, limit: number): string | null {
		const key = this.key();
		if (!key) return null;
		return `https://ws.audioscrobbler.com/2.0/?method=${method}&artist=${encodeURIComponent(artist)}&limit=${limit}&autocorrect=1&api_key=${encodeURIComponent(key)}&format=json`;
	}

	async similarArtists(artist: string, limit: number): Promise<{ name: string; score: number }[]> {
		const url = this.#url('artist.getsimilar', artist, limit);
		return url ? lastFmSimilar(await this.web.json(url), limit) : [];
	}

	async topSongs(artist: string, limit: number): Promise<SongRef[]> {
		const url = this.#url('artist.gettoptracks', artist, limit);
		return url ? lastFmTop(await this.web.json(url), limit) : [];
	}
}

export class WikidataVoiceType implements VoicePriorProvider {
	readonly id = 'wikidata';
	constructor(private readonly web: PoliteFetch) {}

	async voiceType(artist: string): Promise<VoiceType | null> {
		const mbid = await this.web.mbid(artist);
		if (!mbid) return null;
		const query = encodeURIComponent(voiceTypeQuery(mbid));
		const data = await this.web.json(`https://query.wikidata.org/sparql?format=json&query=${query}`, {
			Accept: 'application/sparql-results+json'
		});
		return wikidataVoiceType(data);
	}
}
