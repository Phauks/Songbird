/**
 * Story facts (docs/facts.md): the surprising facts in a song's whole Wikipedia article, such as
 * how the song was written, a near miss or a strange record (Trevor, 2026-12-04: "we should look
 * into getting better facts"). A FactPicker chooses them (Trevor, 2026-12-05: "make the ai
 * interchangeable"): by default simple rules that pick the article's own sentences (Trevor chose
 * "Simple rules, no AI model" on 2026-12-04 over a 5 GB model download); a text model on the
 * rented GPU can stand in (relay/src/facts.ts MachineFactPicker).
 *
 * Pure: the relay fetches the article. Every pick carries a quote from the article, and a fact
 * whose quote is not in the article, or whose numbers are not, is dropped.
 */
import type { Fact, FactPicker, PickedFact } from '../ports.ts';
import type { Song } from './songs.ts';
import { dullSentence, FACT_MAX_LENGTH, makeFact, mergeFacts, sentences, type SongFacts } from './facts.ts';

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

/** What a text model is asked: the prompt, and the JSON schema its answer must follow. */
export interface StoryAsk {
	system: string;
	user: string;
	schema: unknown;
	/** Most tokens in the answer. */
	maxTokens: number;
}

/** The request for one song's article, for a text model. */
export function storyAsk(song: Pick<Song, 'title' | 'artist'>, article: string): StoryAsk {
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

/** The picks in a text model's answer; none when it is not the JSON asked for. */
export function parseStoryAnswer(answer: string): PickedFact[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(answer);
	} catch {
		return [];
	}
	const list = (parsed as { facts?: unknown })?.facts;
	if (!Array.isArray(list)) return [];
	return list.flatMap((item) => {
		const { text, quote } = (item ?? {}) as { text?: unknown; quote?: unknown };
		return typeof text === 'string' && typeof quote === 'string' ? [{ text, quote }] : [];
	});
}

/**
 * Picks the article backs up: the quote is in the article, every number in the fact is in the
 * article, and the fact is a sensible length. A fact worded differently from its quote is marked
 * `reworded`, since CC BY-SA asks for changes to be shown.
 */
export function checkedStoryFacts(song: Pick<Song, 'id'>, title: string, picks: readonly PickedFact[], article: string): Fact[] {
	const folded = quoteFold(article);
	const articleNumbers = new Set(numbers(article));
	const sourceUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
	const out: Fact[] = [];
	for (const { text, quote } of picks.slice(0, STORY_FACTS_WANTED)) {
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
				...(quoteFold(line) === q ? {} : { reworded: true })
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

// ---------------------------------------------------------------------------------------------
// Simple rules: the article's own sentences, scored for trivia words. Our own heuristic, tried on
// the 20 test articles (2026-12-04/05); no model, so nothing to download and nothing reworded.

/** Words that make a sentence trivia, with their weight. Our own list. */
const TRIVIA_CUES: readonly [RegExp, number][] = [
	[/\b(first|only|last|longest|most|never|record|youngest|oldest|fastest|biggest)\b/i, 2],
	[/\b(inspired|inspiration|working title|originally|demo|scrapped|rejected|turned down|almost|nearly|refused|banned|lawsuit|sued)\b/i, 2],
	[/\b(true story|in (just|only|under) |minutes|one take|by accident|accidentally|by chance|in secret|joke|dream)\b/i, 3],
	[/\b(film|movie|wedding|funeral|king|queen|president|stadium|super bowl|olympic|space|astronaut)\b/i, 1],
	[/\b(said|recalled|explained|admitted)\b.*["\u201C]/i, 1]
];
/** Sentences that are dates, labels, chart runs and reviews, not trivia. Our own list. */
const NOT_TRIVIA =
	/\b(peaked at|certified|ranked (no\.|number)|record label|was released (as|on|in)|received (generally )?(positive|mixed|negative)|critics?|reviewers?|music video (was )?directed|track listing|personnel|debuted at|topped the|top[- ](ten|10|20|40)|chart dated|singles chart|hot 100|record world|record mirror|cash box|nme|pitchfork|rolling stone|magazine|writer|commented|labell?ed|described)\b/i;
/** First person outside a source's name: a quote cut from its speaker ("I knew he could ..."). */
const FIRST_PERSON = /\b(I|I'm|I've|I'd|[Mm]e|[Mm]y|[Ww]e|[Ww]e're|[Oo]ur|[Uu]s)\b/;
/** Sentences that need the one before them ("He said", "This version"). */
const NEEDS_CONTEXT = /^(?:(?:he|she|they|this|these|that|those|however|also|both|had|it was basically)\b|the (?:two|latter|former)\b)/i;
/** A cut piece of a sentence: lower case, an ellipsis or an editor's note first. */
const CUT_START = /^([a-z]|\.|\[)/;
/** A whole sentence ends with a full stop, a mark or a closing quote; list items and cut lines do not. */
const WHOLE = /[.!?]["”']?$/;

/**
 * Up to STORY_FACTS_WANTED sentences from the story sections (not the lead, which the Wikipedia
 * source already shows), best first: short enough for the strip, with trivia words, and none of
 * the dull kind.
 */
export function ruleStoryPicks(article: string): PickedFact[] {
	const heading = /^=+ [^=\n]+ =+$/m.exec(article);
	const body = heading ? article.slice(heading.index) : '';
	const lines = body.split('\n').filter((line) => !/^=+ .* =+$/.test(line.trim()));
	const scored = lines
		.flatMap((line) => sentences(line))
		.filter((sentence) => sentence.length >= STORY_MIN_LENGTH && sentence.length <= FACT_MAX_LENGTH && WHOLE.test(sentence))
		.filter((sentence) => !NOT_TRIVIA.test(sentence) && !FIRST_PERSON.test(sentence) && !dullSentence(sentence) && !NEEDS_CONTEXT.test(sentence) && !CUT_START.test(sentence))
		.map((sentence, index) => ({ sentence, index, score: TRIVIA_CUES.reduce((sum, [cue, weight]) => sum + (cue.test(sentence) ? weight : 0), 0) }))
		.filter((item) => item.score >= 2);
	scored.sort((a, b) => b.score - a.score || a.index - b.index);
	return scored.slice(0, STORY_FACTS_WANTED).map(({ sentence }) => ({ text: sentence, quote: sentence }));
}

/** The default picker: simple rules, always at hand. */
export const RULE_PICKER: FactPicker = {
	id: 'rules',
	steady: true,
	pick: async (_song, article) => ruleStoryPicks(article)
};
