/**
 * Text helpers that work for every script, not only English letters (Trevor, 2026-12-03:
 * "multilanguage ... and support for different kinds of keyboards"). See docs/languages.md.
 */

/** Combining accents used by Latin, Greek and Cyrillic letters (U+0300 to U+036F). */
const LATIN_ACCENTS = /[̀-ͯ]/g;
/** Anything that is not a letter or digit in any script (marks stay with their letter). */
const NOT_WORD = /[^\p{L}\p{M}\p{N}]+/gu;

/**
 * Folds text for loose matching: "Beyoncé" and "beyonce" fold the same, and so do full-width
 * "ＡＢＣ" and "abc". Only Latin-style accents are removed, so Japanese voicing marks stay
 * ("がっこう", school, does not become "かっこう", cuckoo) and Hangul syllables stay whole.
 * Punctuation becomes single spaces.
 *
 * NFKC turns full-width and compatibility forms into plain ones; NFD then splits off accents;
 * NFC puts kana and Hangul back together (https://unicode.org/reports/tr15/).
 */
export function foldForSearch(text: string): string {
	return text
		.normalize('NFKC')
		.normalize('NFD')
		.replace(LATIN_ACCENTS, '')
		.normalize('NFC')
		.toLowerCase()
		.replace(NOT_WORD, ' ')
		.trim();
}

/** True when every word of `query` appears somewhere in `text`, both folded. */
export function matchesAllWords(text: string, query: string): boolean {
	const haystack = foldForSearch(text);
	return foldForSearch(query)
		.split(' ')
		.filter(Boolean)
		.every((word) => haystack.includes(word));
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * The characters a person sees. `"👩‍🎤".length` is 5 and an HTML `maxlength` counts it that way
 * (https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/maxlength); this
 * counts it as 1 (https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Segmenter).
 */
export function graphemes(text: string): string[] {
	return Array.from(segmenter.segment(text), (part) => part.segment);
}

export function graphemeLength(text: string): number {
	let count = 0;
	for (const _ of segmenter.segment(text)) count++;
	return count;
}

/** Cuts text to at most `max` visible characters, never in the middle of one. */
export function clipGraphemes(text: string, max: number): string {
	if (text.length <= max) return text;
	const parts = graphemes(text);
	return parts.length <= max ? text : parts.slice(0, max).join('');
}
