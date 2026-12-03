import { describe, expect, it } from 'vitest';
import { clipGraphemes, foldForSearch, graphemeLength, matchesAllWords } from './text.ts';

describe('foldForSearch', () => {
	it('drops Latin accents and case', () => {
		expect(foldForSearch('Beyoncé')).toBe('beyonce');
		expect(foldForSearch('Sigur Rós · Hoppípolla')).toBe('sigur ros hoppipolla');
		expect(foldForSearch('Mỹ Tâm')).toBe('my tam');
	});

	it('keeps Japanese voicing marks', () => {
		expect(foldForSearch('がっこう')).toBe('がっこう');
		expect(foldForSearch('がっこう')).not.toBe(foldForSearch('かっこう'));
		expect(foldForSearch('ガンダム')).toBe('ガンダム');
	});

	it('keeps Hangul syllables whole', () => {
		expect(foldForSearch('강남스타일')).toBe('강남스타일');
		expect(foldForSearch('강남스타일')).toHaveLength(5);
	});

	it('keeps Chinese, Arabic, Hebrew and Cyrillic letters', () => {
		expect(foldForSearch('月亮代表我的心')).toBe('月亮代表我的心');
		expect(foldForSearch('حبيبي يا نور العين')).toBe('حبيبي يا نور العين');
		expect(foldForSearch('הבה נגילה!')).toBe('הבה נגילה');
		expect(foldForSearch('Катюша')).toBe('катюша');
	});

	it('treats full-width and half-width forms as the plain ones', () => {
		expect(foldForSearch('ＡＢＣ　ｄｅｆ')).toBe('abc def');
		expect(foldForSearch('ｶﾞﾝﾀﾞﾑ')).toBe('ガンダム');
	});

	it('turns punctuation into single spaces', () => {
		expect(foldForSearch('  Don\'t   Stop—Me Now!! ')).toBe('don t stop me now');
		expect(foldForSearch('「君の名は。」')).toBe('君の名は');
	});
});

describe('matchesAllWords', () => {
	it('finds every typed word in any order', () => {
		expect(matchesAllWords('Dancing Queen ABBA', 'abba queen')).toBe(true);
		expect(matchesAllWords('Dancing Queen ABBA', 'abba king')).toBe(false);
	});

	it('works for scripts without spaces between words', () => {
		expect(matchesAllWords('前前前世 RADWIMPS', '前世')).toBe(true);
		expect(matchesAllWords('がっこう', 'かっこう')).toBe(false);
	});

	it('matches everything for an empty query', () => {
		expect(matchesAllWords('anything', '  ')).toBe(true);
	});
});

describe('graphemes', () => {
	it('counts what a person sees', () => {
		expect('👩‍🎤'.length).toBe(5);
		expect(graphemeLength('👩‍🎤')).toBe(1);
		expect(graphemeLength('한국어')).toBe(3);
		expect(graphemeLength('é')).toBe(1);
	});

	it('clips without breaking a character', () => {
		expect(clipGraphemes('Ana 👩‍🎤🎤', 5)).toBe('Ana 👩‍🎤');
		expect(clipGraphemes('short', 24)).toBe('short');
		expect(clipGraphemes('𠮷野家', 2)).toBe('𠮷野');
	});
});
