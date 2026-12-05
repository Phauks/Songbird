/**
 * Story facts (docs/facts.md): a small text model reads a song's whole Wikipedia article and
 * picks the surprising facts in it, such as how the song was written, a near miss or a strange
 * record (Trevor, 2026-12-04: "we should look into getting better facts"). The model runs on the
 * rented GPU (Trevor, 2026-12-04: "I want to run whatever it is on the GPU in Vast") behind the
 * FactPicker port, so it can be swapped (Trevor, 2026-12-05: "make the ai interchangeable").
 *
 * Pure: the relay fetches the article and asks the model (relay/src/facts.ts). Small models
 * sometimes misread, so every fact must come with a quote copied from the article, and a fact
 * whose quote is not in the article, or whose numbers are not, is dropped.
 */
import type { Fact, FactPickAsk } from '../ports.ts';
import type { Song } from './songs.ts';
import { FACT_MAX_LENGTH, makeFact, mergeFacts, type SongFacts } from './facts.ts';

/** The source id in the host's Song facts settings. */
export const STORY_SOURCE = 'stories';
/** Facts asked for per song. */
export const STORY_FACTS_WANTED = 6;
/**
 * Most article words sent. The 20 test songs' story sections ran 600 to 5,000 words; 2,000 words
 * is about 2,700 tokens, which kept Gemma 4 E4B at 5 to 6 s a song (our tests, 2026-12-04/05).
 */
export const STORY_MAX_WORDS = 2000;
/** An article shorter than this has too little story to pick from (our own choice). */
export const STORY_MIN_WORDS = 150;
/** Shortest fact kept, in characters; shorter ones were plain labels in our tests. */
export const STORY_MIN_LENGTH = 40;
/** Times one song is asked about before it is left alone until the next refresh. */
export const STORY_MAX_TRIES = 3;
/** Wikipedia text is CC BY-SA 4.0 (https://en.wikipedia.org/wiki/Wikipedia:Copyrights). */
export const WIKIPEDIA_LICENSE = 'CC BY-SA 4.0';

/**
 * Sections with no story in them: lists, tables and references. Headings as English Wikipedia
 * names them (https://en.wikipedia.org/wiki/Wikipedia:Manual_of_Style/Layout); our own list,
 * from the 20 test articles.
 */
const DROP_SECTION =
	/^(track|personnel|credits|charts?|certifications|release history|references|see also|notes|footnotes|citations|general references|bibliography|external links|further reading|formats|official versions|chart positions|chart history|year-end|weekly|monthly|decade|accolades|awards|music video credits)/i;

/**
 * The story part of a plain-text Wikipedia article (the action API's `explaintext` extract, with
 * "== Heading ==" lines): the lead and story sections, without lists, charts, references or
 * whole sections on other artists' versions, cut to `maxWords`.
 */
export function storyText(extract: string, maxWords = STORY_MAX_WORDS): string {
	const parts = extract.replace(/\r\n/g, '\n').split(/\n(?==+ [^=\n]+ =+\n)/);
	const kept: string[] = [];
	let skipBelow = 0;
	for (const part of parts) {
		const heading = /^(=+) ([^=\n]+) =+\n/.exec(part);
		if (heading) {
			const level = heading[1].length;
			const name = heading[2].trim();
			if (skipBelow && level > skipBelow) continue;
			skipBelow = 0;
			if (DROP_SECTION.test(name) || (level === 2 && /\bversions?$/i.test(name))) {
				skipBelow = level;
				continue;
			}
		}
		const text = part.trim();
		if (text) kept.push(text);
	}
	const words = kept.join('\n\n').split(/ +/);
	return words.slice(0, maxWords).join(' ');
}

/** Words in a text. */
export function wordCount(text: string): number {
	return text.split(/\s+/).filter(Boolean).length;
}

/** The answer's shape, which llama.cpp turns into a grammar the model must follow. */
export const STORY_SCHEMA = {
	type: 'object',
	properties: {
		facts: {
			type: 'array',
			minItems: 1,
			maxItems: STORY_FACTS_WANTED,
			items: {
				type: 'object',
				properties: { text: { type: 'string' }, quote: { type: 'string' } },
				required: ['text', 'quote']
			}
		}
	},
	required: ['facts']
} as const;

/** The prompt that did best in our tests of three small models (2026-12-04). */
const SYSTEM = `You write trivia cards for a karaoke screen. Guests glance at them while a friend sings. From the article text only, pick the ${STORY_FACTS_WANTED} most surprising facts about this song. Good facts have a twist: how it was written or recorded, a near miss, a famous moment, a strange record, something most fans do not know.
Rules:
- Use only what the text says. Never add outside knowledge or guess.
- Each fact is one sentence, 60 to 140 characters, plain English a learner can read, no em dashes. Keep the surprising detail; do not flatten it.
- Skip: release dates, record labels, chart peaks without a twist, lists of writers or producers, award lists, critics' opinions.
- For each fact, copy a quote of at most 25 words from the text, character for character, that proves it.
Answer with JSON only: {"facts":[{"text":"...","quote":"..."}]}`;

/** The request for one song's article. */
export function storyAsk(song: Pick<Song, 'title' | 'artist'>, article: string): FactPickAsk {
	return {
		system: SYSTEM,
		user: `Song: "${song.title}" by ${song.artist}\n\nArticle text:\n${article}`,
		schema: STORY_SCHEMA,
		maxTokens: 900
	};
}

/** Text folded for comparing a quote with the article: same dashes, quotes, spaces and case. */
export function quoteFold(text: string): string {
	return text
		.normalize('NFKC')
		.replace(/[‐-―−]/g, '-')
		.replace(/[‘’‛′]/g, "'")
		.replace(/[“”‟″]/g, '"')
		.replace(/\s+/g, ' ')
		.trim()
		.toLowerCase();
}

/** Numbers in a text, as digits ("1,000" and "1000" are the same). */
function numbers(text: string): string[] {
	return (text.match(/\d[\d,.]*\d|\d/g) ?? []).map((n) => n.replace(/[,.]/g, ''));
}

/** A fact's text cleaned for the screens: one line, no em dash or pipe (docs/writing.md). */
export function storyLine(text: string): string {
	return text
		.replace(/\s*—\s*/g, ', ')
		.replace(/\s*\|\s*/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * Facts from the model's answer that the article backs up: the quote is in the article, every
 * number in the fact is in the article, and the fact is a sensible length. Anything else is
 * dropped, as is an answer that is not the JSON asked for.
 */
export function checkedStoryFacts(song: Pick<Song, 'id'>, title: string, answer: string, article: string): Fact[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(answer);
	} catch {
		return [];
	}
	const list = (parsed as { facts?: unknown })?.facts;
	if (!Array.isArray(list)) return [];
	const folded = quoteFold(article);
	const articleNumbers = new Set(numbers(article));
	const sourceUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
	const out: Fact[] = [];
	for (const item of list.slice(0, STORY_FACTS_WANTED)) {
		const { text, quote } = (item ?? {}) as { text?: unknown; quote?: unknown };
		if (typeof text !== 'string' || typeof quote !== 'string') continue;
		const line = storyLine(text);
		const q = quoteFold(quote);
		if (line.length < STORY_MIN_LENGTH || line.length > FACT_MAX_LENGTH) continue;
		if (q.length < 12 || !folded.includes(q)) continue;
		if (!numbers(line).every((n) => articleNumbers.has(n))) continue;
		out.push(
			makeFact(song.id, STORY_SOURCE, {
				text: line,
				kind: 'story',
				about: 'song',
				sourceName: 'Wikipedia',
				sourceUrl,
				license: WIKIPEDIA_LICENSE,
				reworded: true
			})
		);
	}
	return out;
}

/** Whether a song's kept facts still want story facts: the article is known and none were picked yet. */
export function storiesWanted(saved: SongFacts | null): saved is SongFacts & { ids: { wikipedia: string } } {
	return !!saved?.ids.wikipedia && !saved.stories;
}

/** Kept facts with the story facts added in front, so they survive the cap on facts per song. */
export function withStories(saved: SongFacts, facts: readonly Fact[], model: string, now: number): SongFacts {
	const others = saved.facts.filter((fact) => !fact.id.startsWith(`${STORY_SOURCE}:`));
	return { ...saved, facts: mergeFacts([facts, others]), stories: { model, at: now } };
}

/** Newly collected facts with the story facts picked before, so a background retry keeps them. */
export function carryStories(previous: SongFacts | null, next: SongFacts): SongFacts {
	if (!previous?.stories) return next;
	const stories = previous.facts.filter((fact) => fact.id.startsWith(`${STORY_SOURCE}:`));
	return withStories(next, stories, previous.stories.model, previous.stories.at);
}
