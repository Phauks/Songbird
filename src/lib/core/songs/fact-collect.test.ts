import { describe, expect, it } from 'vitest';
import type { FactsProvider } from '../ports.ts';
import { emptyRoom, type QueueEntry, type RoomState } from '../room/queue.ts';
import { DEMO_SONGS, type Song } from './songs.ts';
import { makeFact, type SongFacts } from './facts.ts';
import {
	collectFacts,
	factSourceOn,
	factsAnswer,
	factsStale,
	factsToKeep,
	FACTS_RETRY_MS,
	libraryFactItems,
	roomSong,
	songsForFacts
} from './fact-collect.ts';

const [one, two, three] = DEMO_SONGS;
const entry = (song: Song, id: string): QueueEntry => ({ id, song, singer: 'Ana', round: 0, addedAt: 0 });
const fact = (song: Song, text: string, source = 'wikipedia') =>
	makeFact(song.id, source, { text, kind: 'story', about: 'song', sourceName: 'Wikipedia', sourceUrl: 'https://en.wikipedia.org/wiki/X' });

function room(): RoomState {
	return { ...emptyRoom('ROOM1'), nowPlaying: { ...entry(one, 'a'), startedAt: 0 } as RoomState['nowPlaying'], queue: [entry(two, 'b')] };
}

const provider = (id: string, run: FactsProvider['factsFor']): FactsProvider => ({ id, name: id, needsKey: false, factsFor: run });

describe('songs a room may ask facts about', () => {
	it('knows only the songs the room holds', () => {
		expect(roomSong(room(), one.id)?.title).toBe(one.title);
		expect(roomSong(room(), two.id)?.title).toBe(two.title);
		expect(roomSong(room(), three.id)).toBeNull();
	});

	it('collects ahead for the song on stage and the next ones', () => {
		expect(songsForFacts(room()).map((song) => song.id)).toEqual([one.id, two.id]);
		expect(songsForFacts(emptyRoom('X'))).toEqual([]);
	});

	it('follows the host\'s source switches', () => {
		const state = room();
		state.facts.sources.wikidata = false;
		const on = factSourceOn(state);
		expect(on('wikipedia')).toBe(true);
		expect(on('wikidata')).toBe(false);
		expect(on('genius')).toBe(false);
	});
});

describe('collectFacts', () => {
	it('passes ids along and carries on past a source that fails', async () => {
		const seen: unknown[] = [];
		const collected = await collectFacts(
			one,
			[
				provider('musicbrainz', async () => ({ facts: [fact(one, 'First.', 'musicbrainz')], ids: { musicbrainz: 'mb-1' } })),
				provider('wikipedia', async () => {
					throw new Error('busy');
				}),
				provider('wikidata', async (_song, known) => {
					seen.push(known);
					return { facts: [fact(one, 'Second.', 'wikidata')], ids: { wikidata: 'Q1', musicbrainz: 'other' } };
				})
			],
			() => true
		);
		expect(seen).toEqual([{ musicbrainz: 'mb-1' }]);
		expect(collected.ids).toEqual({ musicbrainz: 'mb-1', wikidata: 'Q1' });
		expect(collected.facts.map((item) => item.text)).toEqual(['First.', 'Second.']);
		expect(collected.answered).toEqual(['musicbrainz', 'wikidata']);
		expect(collected.failed).toEqual([{ source: 'wikipedia', error: 'busy' }]);

		const kept = factsToKeep(one, collected, 1000)!;
		expect(kept.incomplete).toEqual(['wikipedia']);
		expect(factsStale(kept, 1000 + FACTS_RETRY_MS - 1)).toBe(false);
		expect(factsStale(kept, 1000 + FACTS_RETRY_MS + 1)).toBe(true);
	});

	it('keeps nothing when no source answered, and skips sources that are off', async () => {
		let asked = false;
		const collected = await collectFacts(
			one,
			[
				provider('wikipedia', async () => {
					throw new Error('offline');
				}),
				provider('wikidata', async () => {
					asked = true;
					return { facts: [], ids: {} };
				})
			],
			(id) => id !== 'wikidata'
		);
		expect(asked).toBe(false);
		expect(factsToKeep(one, collected, 1)).toBeNull();
		expect(factsAnswer(null)).toEqual({ facts: [], fetchedAt: null, incomplete: [] });
	});
});

describe('libraryFactItems', () => {
	const saved: SongFacts[] = [
		{ song: one, fetchedAt: 1, ids: {}, facts: [fact(one, 'A.'), fact(one, 'B.')] },
		{ song: two, fetchedAt: 1, ids: {}, facts: [fact(two, 'C.')] }
	];

	it('leaves out hidden facts and keeps to the count', () => {
		const hidden = [saved[0].facts[0].id];
		const items = libraryFactItems(saved, hidden, 10, () => 0.5);
		expect(items.map((item) => item.fact.text).sort()).toEqual(['B.', 'C.']);
		expect(libraryFactItems(saved, [], 1, () => 0.5)).toHaveLength(1);
		expect(libraryFactItems(saved, [], 0, () => 0.5)).toHaveLength(1);
	});
});
