/**
 * Song facts for a room (docs/facts.md), moved here from the desktop room server when Songbird
 * moved to the browser (Trevor, 2026-12-04: "Yes, browser only"):
 *
 *   GET  /api/facts?song=<id>          facts for a song the room holds (on stage, queued or sung)
 *   POST /api/facts/refresh?song=<id>  host only: ask the sources again
 *   GET  /api/facts/library?count=N    facts from songs already kept, for the idle facts channel
 *
 * The MusicBrainz, Wikipedia and Wikidata adapters behind the FactsProvider port live here; the
 * text rules are pure and tested in src/lib/core/songs/facts.ts and fact-collect.ts. Each song's
 * facts are kept in the host's own object (src/host.ts), so they last from room to room and fill
 * the idle facts channel.
 *
 * Every request names the app and a contact in its User-Agent, as MusicBrainz and Wikimedia ask
 * (https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting,
 * https://www.mediawiki.org/wiki/Wikimedia_APIs/Access_policy). MusicBrainz allows one call a
 * second; Wikimedia allows 200 a minute with a proper User-Agent
 * (https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits).
 */
import type { Fact, FactsProvider, SongIds } from '../../src/lib/core/ports.ts';
import type { RoomState } from '../../src/lib/core/room/queue.ts';
import {
	baseTitle,
	factsFromMusicBrainz,
	factsFromWikidata,
	factsFromWikipedia,
	idsFromWikidata,
	parseMbRecordings,
	parseWdEntity,
	parseWdLabels,
	pickRecording,
	pickWikipediaTitle,
	searchItem,
	summaryIsAbout,
	summaryItem,
	wikidataFrom,
	wikidataLabelIds,
	workOf,
	type MbRecording,
	type MbWork,
	type SongFacts
} from '../../src/lib/core/songs/facts.ts';
import {
	collectFacts,
	factsAnswer,
	factSourceOn,
	factsStale,
	factsToKeep,
	libraryFactItems,
	roomSong,
	songsForFacts
} from '../../src/lib/core/songs/fact-collect.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { APP_VERSION } from '../../src/lib/core/updates/version.ts';

const USER_AGENT = `Songbird/${APP_VERSION} ( https://github.com/Phauks/Songbird )`;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Fetches JSON politely: one call at a time per site, spaced out, with one retry after a "slow down". */
class PoliteClient {
	#next = 0;
	#chain: Promise<unknown> = Promise.resolve();

	constructor(readonly gapMs: number) {}

	get(url: string): Promise<unknown> {
		const run = this.#chain.then(() => this.#fetch(url, true));
		this.#chain = run.catch(() => undefined);
		return run;
	}

	async #fetch(url: string, retry: boolean): Promise<unknown> {
		const wait = this.#next - Date.now();
		if (wait > 0) await sleep(wait);
		this.#next = Date.now() + this.gapMs;
		const response = await fetch(url, {
			headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
			signal: AbortSignal.timeout(10_000)
		});
		if ((response.status === 429 || response.status === 503) && retry) {
			const seconds = Math.min(30, Number(response.headers.get('retry-after')) || 5);
			await sleep(seconds * 1000);
			return this.#fetch(url, false);
		}
		if (response.status === 404) return null;
		if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
		return response.json();
	}
}

/** Quotes text for a MusicBrainz search (Lucene syntax). */
function lucene(text: string): string {
	return `"${text.replace(/[\\"]/g, ' ').trim()}"`;
}

class MusicBrainzFacts implements FactsProvider {
	readonly id = 'musicbrainz';
	readonly name = 'MusicBrainz';
	readonly needsKey = false;

	constructor(private readonly client: PoliteClient) {}

	async factsFor(song: Song, known: SongIds): Promise<{ facts: Fact[]; ids: SongIds }> {
		const base = 'https://musicbrainz.org/ws/2';
		const isrc = known.isrc ?? song.isrc;
		const found = isrc
			? await this.client.get(`${base}/isrc/${encodeURIComponent(isrc)}?fmt=json`)
			: await this.client.get(
					`${base}/recording?fmt=json&limit=10&query=${encodeURIComponent(`recording:${lucene(baseTitle(song.title))} AND artist:${lucene(song.artist)}`)}`
				);
		const picked = pickRecording(parseMbRecordings(found), song);
		if (!picked) return { facts: [], ids: {} };
		const recording = ((await this.client.get(`${base}/recording/${picked.id}?fmt=json&inc=work-rels+url-rels`)) ?? picked) as MbRecording;
		const workId = workOf(recording);
		const work = workId ? ((await this.client.get(`${base}/work/${workId}?fmt=json&inc=artist-rels+url-rels`)) as MbWork | null) : null;
		// The work's item is the song (the one with the Wikipedia article); the recording's is one release of it.
		const wikidata = wikidataFrom(work?.relations) ?? wikidataFrom(recording.relations);
		const ids: SongIds = { musicbrainz: picked.id };
		if (wikidata) ids.wikidata = wikidata;
		return { facts: factsFromMusicBrainz(song.id, { ...picked, ...recording }, work), ids };
	}
}

class WikipediaFacts implements FactsProvider {
	readonly id = 'wikipedia';
	readonly name = 'Wikipedia';
	readonly needsKey = false;

	constructor(private readonly client: PoliteClient) {}

	async factsFor(song: Song, known: SongIds): Promise<{ facts: Fact[]; ids: SongIds }> {
		let title = known.wikipedia ?? null;
		if (!title) {
			const query = `${baseTitle(song.title)} ${song.artist} song`;
			const found = await this.client.get(
				`https://en.wikipedia.org/w/api.php?action=query&list=search&srprop=&srlimit=5&format=json&srsearch=${encodeURIComponent(query)}`
			);
			title = pickWikipediaTitle(found, song);
		}
		if (!title) return { facts: [], ids: {} };
		const summary = await this.client.get(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
		if (!summaryIsAbout(summary, song)) return { facts: [], ids: {} };
		const ids: SongIds = { wikipedia: title };
		const item = summaryItem(summary);
		if (item) ids.wikidata = item;
		return { facts: factsFromWikipedia(song.id, summary), ids };
	}
}

class WikidataFacts implements FactsProvider {
	readonly id = 'wikidata';
	readonly name = 'Wikidata';
	readonly needsKey = false;

	constructor(private readonly client: PoliteClient) {}

	async factsFor(song: Song, known: SongIds): Promise<{ facts: Fact[]; ids: SongIds }> {
		const api = 'https://www.wikidata.org/w/api.php?format=json';
		const search = async (statement: string) =>
			searchItem(await this.client.get(`${api}&action=query&list=search&srlimit=1&srsearch=${encodeURIComponent(`haswbstatement:${statement}`)}`));
		const isrc = known.isrc ?? song.isrc;
		// Two items can hold facts: the song (linked from its article or MusicBrainz work) and the
		// recording (found by its MusicBrainz id or ISRC), which is where chart runs often sit.
		const recordingItem = (known.musicbrainz ? await search(`P4404=${known.musicbrainz}`) : null) ?? (isrc ? await search(`P1243=${isrc}`) : null);
		const items = [...new Set([known.wikidata, recordingItem].filter((item): item is string => !!item))];
		if (!items.length) return { facts: [], ids: {} };
		const answer = await this.client.get(`${api}&action=wbgetentities&props=claims|sitelinks&sitefilter=enwiki&ids=${items.join('|')}`);
		const entities = items.map((item) => parseWdEntity(answer, item)).filter((entity) => entity !== null);
		if (!entities.length) return { facts: [], ids: {} };
		const needed = [...new Set(entities.flatMap(wikidataLabelIds))].slice(0, 50);
		const labels = needed.length ? parseWdLabels(await this.client.get(`${api}&action=wbgetentities&props=labels&languages=en&ids=${needed.join('|')}`)) : {};
		return { facts: entities.flatMap((entity) => factsFromWikidata(song.id, entity, labels)), ids: idsFromWikidata(entities[0]) };
	}
}

/** The sources, in the order they run: each passes the ids it found to the next. */
export function factProviders(): FactsProvider[] {
	const wikimedia = new PoliteClient(400);
	return [new MusicBrainzFacts(new PoliteClient(1100)), new WikipediaFacts(wikimedia), new WikidataFacts(wikimedia)];
}

/** Where a song's facts are kept: the host's own object (src/host.ts). */
export interface FactShelf {
	savedFacts(songId: string): Promise<SongFacts | null>;
	saveFacts(facts: SongFacts): Promise<void>;
	factLibrary(): Promise<SongFacts[]>;
}

/** How long a song that could not be collected waits before the next try ahead of time (our own choice). */
const AHEAD_RETRY_MS = 2 * 60_000;

/** One room's facts: answers its screens and collects facts for the next songs ahead of time. */
export class RoomFacts {
	readonly #pending = new Map<string, Promise<SongFacts | null>>();
	readonly #tried = new Map<string, number>();

	constructor(
		private readonly shelf: () => Promise<FactShelf>,
		private readonly providers: readonly FactsProvider[] = factProviders(),
		private readonly log: (message: string, detail?: unknown) => void = () => {}
	) {}

	async handle(request: Request, url: URL, room: RoomState, isHost: () => Promise<boolean>): Promise<Response> {
		if (url.pathname === '/api/facts/library' && request.method === 'GET') {
			const count = Number(url.searchParams.get('count')) || 24;
			const saved = await (await this.shelf()).factLibrary();
			return Response.json({ items: libraryFactItems(saved, room.hiddenFacts, count, Math.random) });
		}
		const song = roomSong(room, (url.searchParams.get('song') ?? '').slice(0, 128));
		if (!song) return Response.json({ error: 'That song is not in this room.' }, { status: 404 });
		if (url.pathname === '/api/facts/refresh' && request.method === 'POST') {
			if (!(await isHost())) return Response.json({ error: 'host-only' }, { status: 403 });
			return Response.json(factsAnswer(await this.collect(song, room)));
		}
		if (url.pathname === '/api/facts' && request.method === 'GET') return Response.json(factsAnswer(await this.get(song, room)));
		return Response.json({ error: 'not-found' }, { status: 404 });
	}

	/** Collects facts for the song on stage and the next ones, so they are ready when sung. */
	async ahead(room: RoomState, now = Date.now()): Promise<void> {
		const shelf = await this.shelf();
		for (const song of songsForFacts(room)) {
			if ((this.#tried.get(song.id) ?? 0) > now - AHEAD_RETRY_MS) continue;
			this.#tried.set(song.id, now);
			if (await shelf.savedFacts(song.id)) continue;
			await this.collect(song, room).catch((error) => this.log(`facts for ${song.title} failed`, String(error)));
		}
	}

	/** Kept facts, or collected now. A source that failed is asked again in the background now and then. */
	private async get(song: Song, room: RoomState): Promise<SongFacts | null> {
		const saved = await (await this.shelf()).savedFacts(song.id);
		if (!saved) return this.collect(song, room);
		if (factsStale(saved, Date.now())) void this.collect(song, room).catch(() => undefined);
		return saved;
	}

	/** Asks the sources; several screens asking at once share one run. */
	private collect(song: Song, room: RoomState): Promise<SongFacts | null> {
		const running = this.#pending.get(song.id);
		if (running) return running;
		const run = (async () => {
			const collected = await collectFacts(song, this.providers, factSourceOn(room));
			for (const failure of collected.failed) this.log(`facts for ${song.title}: ${failure.source} failed`, failure.error);
			const shelf = await this.shelf();
			const keep = factsToKeep(song, collected, Date.now());
			if (!keep) return shelf.savedFacts(song.id);
			await shelf.saveFacts(keep);
			return keep;
		})().finally(() => this.#pending.delete(song.id));
		this.#pending.set(song.id, run);
		return run;
	}
}
