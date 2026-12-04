/**
 * Song facts on the room server: the MusicBrainz, Wikipedia and Wikidata adapters behind the
 * FactsProvider port, and a store that keeps each song's facts on disk so they work offline
 * (docs/facts.md). The text rules are pure and tested in src/lib/core/songs/facts.ts; this file only
 * fetches and saves.
 *
 * Every request names the app and a contact in its User-Agent, as MusicBrainz and Wikimedia
 * ask (https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting,
 * https://www.mediawiki.org/wiki/Wikimedia_APIs/Access_policy). MusicBrainz allows one call a
 * second; Wikimedia allows 200 a minute with a proper User-Agent
 * (https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	baseTitle,
	factsFromMusicBrainz,
	factsFromWikidata,
	factsFromWikipedia,
	idsFromWikidata,
	mergeFacts,
	parseMbRecordings,
	parseSongFacts,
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
	type FactSource,
	type MbRecording,
	type MbWork,
	type SongFacts
} from '../src/lib/core/songs/facts.ts';
import type { Fact, FactsProvider, SongIds } from '../src/lib/core/ports.ts';
import type { Song } from '../src/lib/core/songs/songs.ts';
import { APP_VERSION } from '../src/lib/core/updates/version.ts';

/** Who to contact about this app's requests; a Box owner can set their own. */
const CONTACT = process.env.SONGBIRD_CONTACT ?? 'https://github.com/Phauks/Songbird';
const USER_AGENT = `Songbird/${APP_VERSION} ( ${CONTACT} )`;

/** Fetches JSON politely: one host at a time, spaced out, with one retry after a "slow down". */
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
		if (wait > 0) await Bun.sleep(wait);
		this.#next = Date.now() + this.gapMs;
		const response = await fetch(url, {
			headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
			signal: AbortSignal.timeout(10_000)
		});
		if ((response.status === 429 || response.status === 503) && retry) {
			const seconds = Math.min(30, Number(response.headers.get('retry-after')) || 5);
			await Bun.sleep(seconds * 1000);
			return this.#fetch(url, false);
		}
		if (response.status === 404) return null;
		if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
		return response.json();
	}
}

const musicbrainz = new PoliteClient(1100);
const wikimedia = new PoliteClient(400);

/** Quotes text for a MusicBrainz search (Lucene syntax). */
function lucene(text: string): string {
	return `"${text.replace(/[\\"]/g, ' ').trim()}"`;
}

export class MusicBrainzFacts implements FactsProvider {
	readonly id = 'musicbrainz';
	readonly name = 'MusicBrainz';
	readonly needsKey = false;

	async factsFor(song: Song, known: SongIds): Promise<{ facts: Fact[]; ids: SongIds }> {
		const base = 'https://musicbrainz.org/ws/2';
		const isrc = known.isrc ?? song.isrc;
		const found = isrc
			? await musicbrainz.get(`${base}/isrc/${encodeURIComponent(isrc)}?fmt=json`)
			: await musicbrainz.get(
					`${base}/recording?fmt=json&limit=10&query=${encodeURIComponent(`recording:${lucene(baseTitle(song.title))} AND artist:${lucene(song.artist)}`)}`
				);
		const picked = pickRecording(parseMbRecordings(found), song);
		if (!picked) return { facts: [], ids: {} };
		const recording = ((await musicbrainz.get(`${base}/recording/${picked.id}?fmt=json&inc=work-rels+url-rels`)) ?? picked) as MbRecording;
		const workId = workOf(recording);
		const work = workId ? ((await musicbrainz.get(`${base}/work/${workId}?fmt=json&inc=artist-rels+url-rels`)) as MbWork | null) : null;
		// The work's item is the song (the one with the Wikipedia article); the recording's is one release of it.
		const wikidata = wikidataFrom(work?.relations) ?? wikidataFrom(recording.relations);
		const ids: SongIds = { musicbrainz: picked.id };
		if (wikidata) ids.wikidata = wikidata;
		return { facts: factsFromMusicBrainz(song.id, { ...picked, ...recording }, work), ids };
	}
}

export class WikipediaFacts implements FactsProvider {
	readonly id = 'wikipedia';
	readonly name = 'Wikipedia';
	readonly needsKey = false;

	async factsFor(song: Song, known: SongIds): Promise<{ facts: Fact[]; ids: SongIds }> {
		let title = known.wikipedia ?? null;
		if (!title) {
			const query = `${baseTitle(song.title)} ${song.artist} song`;
			const found = await wikimedia.get(
				`https://en.wikipedia.org/w/api.php?action=query&list=search&srprop=&srlimit=5&format=json&srsearch=${encodeURIComponent(query)}`
			);
			title = pickWikipediaTitle(found, song);
		}
		if (!title) return { facts: [], ids: {} };
		const summary = await wikimedia.get(
			`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`
		);
		if (!summaryIsAbout(summary, song)) return { facts: [], ids: {} };
		const ids: SongIds = { wikipedia: title };
		const item = summaryItem(summary);
		if (item) ids.wikidata = item;
		return { facts: factsFromWikipedia(song.id, summary), ids };
	}
}

export class WikidataFacts implements FactsProvider {
	readonly id = 'wikidata';
	readonly name = 'Wikidata';
	readonly needsKey = false;

	async factsFor(song: Song, known: SongIds): Promise<{ facts: Fact[]; ids: SongIds }> {
		const api = 'https://www.wikidata.org/w/api.php?format=json';
		const search = async (statement: string) =>
			searchItem(await wikimedia.get(`${api}&action=query&list=search&srlimit=1&srsearch=${encodeURIComponent(`haswbstatement:${statement}`)}`));
		const isrc = known.isrc ?? song.isrc;
		// Two items can hold facts: the song (linked from its article or MusicBrainz work) and the
		// recording (found by its MusicBrainz id or ISRC), which is where chart runs often sit.
		const recordingItem =
			(known.musicbrainz ? await search(`P4404=${known.musicbrainz}`) : null) ?? (isrc ? await search(`P1243=${isrc}`) : null);
		const items = [...new Set([known.wikidata, recordingItem].filter((item): item is string => !!item))];
		if (!items.length) return { facts: [], ids: {} };
		const answer = await wikimedia.get(`${api}&action=wbgetentities&props=claims|sitelinks&sitefilter=enwiki&ids=${items.join('|')}`);
		const entities = items.map((item) => parseWdEntity(answer, item)).filter((entity) => entity !== null);
		if (!entities.length) return { facts: [], ids: {} };
		const needed = [...new Set(entities.flatMap(wikidataLabelIds))].slice(0, 50);
		const labels = needed.length
			? parseWdLabels(await wikimedia.get(`${api}&action=wbgetentities&props=labels&languages=en&ids=${needed.join('|')}`))
			: {};
		return {
			facts: entities.flatMap((entity) => factsFromWikidata(song.id, entity, labels)),
			ids: idsFromWikidata(entities[0])
		};
	}
}

/** The sources, in the order they run: each passes the IDs it found to the next. */
export const FACT_PROVIDERS: readonly (FactsProvider & { id: FactSource })[] = [
	new MusicBrainzFacts() as FactsProvider & { id: FactSource },
	new WikipediaFacts() as FactsProvider & { id: FactSource },
	new WikidataFacts() as FactsProvider & { id: FactSource }
];

export interface Collected {
	facts: Fact[];
	ids: SongIds;
	/** Sources that answered, even with nothing. */
	answered: string[];
	failed: { source: string; error: string }[];
}

/** Asks each enabled source in turn; one that fails is skipped, the rest carry on. */
export async function collectFacts(
	song: Song,
	providers: readonly FactsProvider[],
	enabled: (id: string) => boolean
): Promise<Collected> {
	let ids: SongIds = song.isrc ? { isrc: song.isrc } : {};
	const lists: Fact[][] = [];
	const answered: string[] = [];
	const failed: Collected['failed'] = [];
	for (const provider of providers) {
		if (!enabled(provider.id)) continue;
		try {
			const result = await provider.factsFor(song, ids);
			// The first source to find an id keeps it.
			ids = { ...result.ids, ...ids };
			lists.push(result.facts);
			answered.push(provider.id);
		} catch (error) {
			failed.push({ source: provider.id, error: error instanceof Error ? error.message : String(error) });
		}
	}
	return { facts: mergeFacts(lists), ids, answered, failed };
}

/**
 * A folder name for a song id, safe on every file system ("deezer:123" becomes "deezer_123").
 * Song preparation keeps its package in the same DATA_DIR/songs/<folder>, using the same rule.
 */
export function songFolder(id: string): string {
	return id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120);
}

/**
 * Keeps each song's facts in DATA_DIR/songs/<song>/facts.json. Facts belong to the song, not
 * to one recording, so they are keyed by the song id rather than by the audio file.
 */
export class FactStore {
	#pending = new Map<string, Promise<SongFacts | null>>();

	constructor(
		readonly dir: string,
		readonly providers: readonly FactsProvider[] = FACT_PROVIDERS
	) {}

	#file(id: string): string {
		return join(this.dir, songFolder(id), 'facts.json');
	}

	saved(id: string): SongFacts | null {
		const file = this.#file(id);
		if (!existsSync(file)) return null;
		try {
			return parseSongFacts(JSON.parse(readFileSync(file, 'utf8')));
		} catch {
			return null;
		}
	}

	/** Saved facts, or collected now and saved. Several screens asking at once share one run. */
	get(song: Song, enabled: (id: string) => boolean): Promise<SongFacts | null> {
		const saved = this.saved(song.id);
		if (!saved) return this.#collect(song, enabled);
		// A source that was down last time is asked again, at most every 10 minutes, in the background.
		if (saved.incomplete?.length && Date.now() - saved.fetchedAt > 10 * 60_000) void this.#collect(song, enabled);
		return Promise.resolve(saved);
	}

	/** Asks the sources again, replacing what was saved (Admin's "Refresh facts"). */
	refresh(song: Song, enabled: (id: string) => boolean): Promise<SongFacts | null> {
		return this.#collect(song, enabled);
	}

	#collect(song: Song, enabled: (id: string) => boolean): Promise<SongFacts | null> {
		const running = this.#pending.get(song.id);
		if (running) return running;
		const run = (async () => {
			const result = await collectFacts(song, this.providers, enabled);
			for (const failure of result.failed) console.warn(`Facts for ${song.title}: ${failure.source} failed (${failure.error})`);
			// Offline or every source down: save nothing, so the next try asks again.
			if (!result.answered.length) return this.saved(song.id);
			const facts: SongFacts = { song, fetchedAt: Date.now(), ids: result.ids, facts: result.facts };
			if (result.failed.length) facts.incomplete = result.failed.map((failure) => failure.source);
			const file = this.#file(song.id);
			mkdirSync(join(file, '..'), { recursive: true });
			writeFileSync(`${file}.tmp`, JSON.stringify(facts, null, '\t'));
			renameSync(`${file}.tmp`, file);
			return facts;
		})().finally(() => this.#pending.delete(song.id));
		this.#pending.set(song.id, run);
		return run;
	}

	/** Every song with saved facts, for the idle facts channel. */
	library(limit = 500): SongFacts[] {
		if (!existsSync(this.dir)) return [];
		const out: SongFacts[] = [];
		for (const folder of readdirSync(this.dir).slice(0, limit)) {
			try {
				const saved = parseSongFacts(JSON.parse(readFileSync(join(this.dir, folder, 'facts.json'), 'utf8')));
				if (saved?.facts.length) out.push(saved);
			} catch {
				// A folder without facts, or a damaged file: skip it.
			}
		}
		return out;
	}
}
