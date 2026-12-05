import { describe, expect, it } from 'vitest';
import {
	carryStories,
	checkedStoryFacts,
	quoteFold,
	storiesWanted,
	storyAsk,
	storyLine,
	storyText,
	STORY_FACTS_WANTED,
	STORY_MAX_WORDS,
	withStories,
	wordCount
} from './fact-stories.ts';
import { makeFact, MAX_FACTS_PER_SONG, type SongFacts } from './facts.ts';
import { DEMO_SONGS } from './songs.ts';

const song = DEMO_SONGS[0];

const ARTICLE = `"Night Train" is a song by the Example Band.

== Background ==
The singer wrote the song in ten minutes on a train to Hull in 1984. The label turned it down twice before it was released.

=== Recording ===
It was recorded in one take at 3 a.m. at the band's "kitchen studio".

== Track listing ==
1. Night Train – 3:59
2. Night Train (Live) – 4:30

== Cover versions ==
=== Other Band version ===
Other Band recorded a version that reached number 40.

== Charts ==
Weekly charts: UK 12.

== References ==
1. A source.
`;

const answer = (facts: { text: string; quote: string }[]) => JSON.stringify({ facts });

describe('story facts', () => {
	it('keeps the lead and story sections of the article, without lists, charts or other versions', () => {
		const text = storyText(ARTICLE);
		expect(text).toContain('is a song by the Example Band');
		expect(text).toContain('ten minutes on a train');
		expect(text).toContain('recorded in one take');
		expect(text).not.toContain('Track listing');
		expect(text).not.toContain('(Live)');
		expect(text).not.toContain('Other Band');
		expect(text).not.toContain('Weekly charts');
		expect(text).not.toContain('A source');
		expect(wordCount(storyText('word '.repeat(5000)))).toBe(STORY_MAX_WORDS);
	});

	it('asks for a few facts, each with a quote, in a JSON shape the model must follow', () => {
		const ask = storyAsk(song, 'Article words.');
		expect(ask.user).toContain(song.title);
		expect(ask.user).toContain('Article words.');
		expect(ask.system).toContain('quote');
		expect(ask.schema).toMatchObject({ properties: { facts: { maxItems: STORY_FACTS_WANTED } } });
	});

	it('keeps only facts whose quote and numbers are in the article', () => {
		const article = storyText(ARTICLE);
		const facts = checkedStoryFacts(
			song,
			'Night Train (song)',
			answer([
				// Curly quotes, other dashes and spacing still match the article.
				{ text: 'The singer wrote the whole song in ten minutes while riding a train to Hull.', quote: 'wrote the song in  ten minutes on a train to Hull' },
				{ text: 'It was recorded in a single take at 3 in the morning in a kitchen studio.', quote: 'recorded in one take at 3 a.m. at the band’s “kitchen studio”' },
				// Not in the article.
				{ text: 'The band played the song at the moon landing, which surprised everybody.', quote: 'played at the moon landing' },
				// A number the article does not have.
				{ text: 'The label turned the song down 7 times before it finally came out.', quote: 'The label turned it down twice' },
				// Too short to be a fact.
				{ text: 'Train song.', quote: 'is a song by the Example Band' }
			]),
			article
		);
		expect(facts.map((fact) => fact.text)).toEqual([
			'The singer wrote the whole song in ten minutes while riding a train to Hull.',
			'It was recorded in a single take at 3 in the morning in a kitchen studio.'
		]);
		expect(facts[0]).toMatchObject({
			kind: 'story',
			about: 'song',
			sourceName: 'Wikipedia',
			sourceUrl: 'https://en.wikipedia.org/wiki/Night_Train_(song)',
			license: 'CC BY-SA 4.0',
			reworded: true
		});
		expect(facts[0].id.startsWith('stories:')).toBe(true);
	});

	it('drops an answer that is not the JSON asked for', () => {
		expect(checkedStoryFacts(song, 'X', 'Sure! Here are some facts', ARTICLE)).toEqual([]);
		expect(checkedStoryFacts(song, 'X', '{"facts":"none"}', ARTICLE)).toEqual([]);
		expect(checkedStoryFacts(song, 'X', '{"facts":[{"text":1}]}', ARTICLE)).toEqual([]);
	});

	it('cleans a fact for the screens', () => {
		expect(storyLine('It took ten minutes — on a train | to Hull.')).toBe('It took ten minutes, on a train to Hull.');
		expect(quoteFold('It’s  “No. 1” – Yes')).toBe('it\'s "no. 1" - yes');
	});

	it('adds story facts once, in front, and keeps them when the sources are asked again', () => {
		const base = makeFact(song.id, 'wikipedia', { text: 'A plain fact.', kind: 'release', about: 'song', sourceName: 'Wikipedia', sourceUrl: 'u' });
		const saved: SongFacts = { song, fetchedAt: 1, ids: { wikipedia: 'X' }, facts: Array.from({ length: MAX_FACTS_PER_SONG }, (_, i) => ({ ...base, id: `b${i}`, text: `Fact ${i}.` })) };
		expect(storiesWanted(saved)).toBe(true);
		expect(storiesWanted({ ...saved, ids: {} })).toBe(false);
		expect(storiesWanted(null)).toBe(false);
		const [story] = checkedStoryFacts(
			song,
			'X',
			answer([{ text: 'The singer wrote the whole song in ten minutes while riding a train to Hull.', quote: 'ten minutes on a train to Hull' }]),
			ARTICLE
		);
		const withOne = withStories(saved, [story], 'gemma4-e4b', 5);
		expect(withOne.facts[0]).toBe(story);
		expect(withOne.facts).toHaveLength(MAX_FACTS_PER_SONG);
		expect(withOne.stories).toEqual({ model: 'gemma4-e4b', at: 5 });
		expect(storiesWanted(withOne)).toBe(false);
		const again = carryStories(withOne, { ...saved, fetchedAt: 9 });
		expect(again.facts[0]).toBe(story);
		expect(again.fetchedAt).toBe(9);
		expect(carryStories(null, saved)).toBe(saved);
	});
});
