/**
 * Collecting song facts for a room (docs/facts.md): which songs may be asked about, which
 * sources are on, asking each source in turn, and picking facts for the idle facts channel. Pure,
 * so the relay (relay/src/facts.ts) only fetches and keeps; the sources sit behind the
 * FactsProvider port.
 */
import type { Fact, FactsProvider, SongIds } from '../ports.ts';
import type { RoomState } from '../room/queue.ts';
import type { Song } from './songs.ts';
import { FACT_SOURCES, interestingFact, mergeFacts, visibleFacts, type FactSource, type SongFacts } from './facts.ts';

/** How often a source that failed is asked again for the same song (our own choice). */
export const FACTS_RETRY_MS = 10 * 60_000;
/** How many songs from the top of the queue get their facts ahead of time (our own choice). */
export const FACTS_AHEAD = 5;

/**
 * A song the room holds (on stage, queued or sung), by id. Only these can be asked about, so a
 * guest device cannot make the relay look up anything it likes.
 */
export function roomSong(room: RoomState, id: string): Song | null {
	const entries = [room.nowPlaying, ...room.queue, ...room.history];
	return entries.find((entry) => entry?.song.id === id)?.song ?? null;
}

/** Whether a source is on in the host's Song facts settings. */
export function factSourceOn(room: RoomState): (id: string) => boolean {
	return (id) => FACT_SOURCES.includes(id as FactSource) && room.facts.sources[id as FactSource] === true;
}

/** The song on stage and the next few in the queue, whose facts are collected ahead of time. */
export function songsForFacts(room: RoomState): Song[] {
	return [room.nowPlaying, ...room.queue.slice(0, FACTS_AHEAD)].flatMap((entry) => (entry ? [entry.song] : []));
}

/** Whether saved facts should be collected again in the background: a source failed a while ago. */
export function factsStale(saved: SongFacts, now: number): boolean {
	return !!saved.incomplete?.length && now - saved.fetchedAt > FACTS_RETRY_MS;
}

export interface Collected {
	facts: Fact[];
	ids: SongIds;
	/** Sources that answered, even with nothing. */
	answered: string[];
	failed: { source: string; error: string }[];
}

/** Asks each source that is on, in order; one that fails is skipped and the rest carry on. */
export async function collectFacts(song: Song, providers: readonly FactsProvider[], on: (id: string) => boolean): Promise<Collected> {
	let ids: SongIds = song.isrc ? { isrc: song.isrc } : {};
	const lists: Fact[][] = [];
	const answered: string[] = [];
	const failed: Collected['failed'] = [];
	for (const provider of providers) {
		if (!on(provider.id)) continue;
		try {
			const result = await provider.factsFor(song, ids);
			// The first source to find an id keeps it, and passes it to the next.
			ids = { ...result.ids, ...ids };
			lists.push(result.facts.filter((fact) => interestingFact(fact, song.artist)));
			answered.push(provider.id);
		} catch (error) {
			failed.push({ source: provider.id, error: error instanceof Error ? error.message : String(error) });
		}
	}
	return { facts: mergeFacts(lists), ids, answered, failed };
}

/**
 * What to keep after collecting: null when no source answered (offline, or every source down),
 * so the next try asks again and older saved facts stay.
 */
export function factsToKeep(song: Song, collected: Collected, now: number): SongFacts | null {
	if (!collected.answered.length) return null;
	const facts: SongFacts = { song, fetchedAt: now, ids: collected.ids, facts: collected.facts };
	if (collected.failed.length) facts.incomplete = collected.failed.map((failure) => failure.source);
	return facts;
}

/** What a screen gets for one song: facts saved before the dull-fact rules are cleaned here too. */
export function factsAnswer(saved: SongFacts | null): { facts: Fact[]; fetchedAt: number | null; incomplete: string[] } {
	const facts = saved ? saved.facts.filter((fact) => interestingFact(fact, saved.song.artist)) : [];
	return { facts, fetchedAt: saved?.fetchedAt ?? null, incomplete: saved?.incomplete ?? [] };
}

/**
 * Facts from songs with saved facts, shuffled, for the idle facts channel. A fresh shuffle each
 * time, so the channel does not always start on the same song. `random` is Math.random outside tests.
 */
export function libraryFactItems(
	saved: readonly SongFacts[],
	hidden: readonly string[],
	count: number,
	random: () => number
): { song: Song; fact: Fact }[] {
	const items = saved.flatMap((one) =>
		visibleFacts(one.facts, hidden)
			.filter((fact) => interestingFact(fact, one.song.artist))
			.map((fact) => ({ song: one.song, fact }))
	);
	for (let i = items.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[items[i], items[j]] = [items[j], items[i]];
	}
	return items.slice(0, Math.min(60, Math.max(1, count)));
}
