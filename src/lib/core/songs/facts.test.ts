import { describe, expect, it } from 'vitest';
import type { FactWords } from '../ports.ts';
import {
	DEFAULT_FACT_SETTINGS,
	dullSentence,
	interestingFact,
	FACT_MAX_LENGTH,
	INTRO_SECONDS,
	changeFactSettings,
	factAt,
	factsFromMusicBrainz,
	factsFromWikidata,
	factsFromWikipedia,
	idsFromWikidata,
	isFactWords,
	isoDate,
	joinNames,
	makeFact,
	mergeFacts,
	packSentences,
	parseFactSettings,
	parseMbRecordings,
	parseSongFacts,
	parseWdEntity,
	parseWdLabels,
	pickRecording,
	pickWikipediaTitle,
	baseTitle,
	summaryIsAbout,
	summaryItem,
	searchItem,
	readableDate,
	sentences,
	setHidden,
	stripShowing,
	trimFact,
	visibleFacts,
	wikidataFrom,
	wikidataLabelIds,
	workOf,
	type MbRecording,
	type MbWork
} from './facts.ts';
import type { Fact } from '../ports.ts';
import type { Song } from './songs.ts';

const song: Song = { id: 'deezer:1', title: 'Never Gonna Give You Up', artist: 'Rick Astley', duration: 213, colors: ['#000000', '#ffffff'] };

// Trimmed from MusicBrainz answers fetched on 2026-12-03 (core data CC0).
const recording: MbRecording = {
	id: '8f3471b5-7e6a-48da-86a9-c1c07a0f47ae',
	title: 'Never Gonna Give You Up',
	length: 212946,
	'first-release-date': '1987-07-27',
	relations: [
		{ type: 'performance', 'target-type': 'work', work: { id: '69755ab1-409e-3ad7-902f-3a839042799c', title: 'Never Gonna Give You Up' } },
		{ type: 'free streaming', 'target-type': 'url', url: { resource: 'https://music.youtube.com/watch?v=Om61naQC8is' } }
	]
};
const work: MbWork = {
	id: '69755ab1-409e-3ad7-902f-3a839042799c',
	relations: [
		{ type: 'writer', 'target-type': 'artist', artist: { name: 'Matt Aitken' } },
		{ type: 'writer', 'target-type': 'artist', artist: { name: 'Mike Stock' } },
		{ type: 'writer', 'target-type': 'artist', artist: { name: 'Pete Waterman' } },
		{ type: 'wikidata', 'target-type': 'url', url: { resource: 'https://www.wikidata.org/wiki/Q57' } }
	]
};

// Hand-made in Wikidata's wbgetentities format; ids and names are invented.
const item = (id: string) => ({ value: { 'entity-type': 'item', id } });
const wdAnswer = {
	entities: {
		Q900: {
			id: 'Q900',
			sitelinks: { enwiki: { title: 'Neon Harbor (song)' } },
			claims: {
				P577: [
					{ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { value: { time: '+2018-05-04T00:00:00Z', precision: 11 } } } },
					{ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { value: { time: '+2019-00-00T00:00:00Z', precision: 9 } } } }
				],
				P86: [{ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: item('Q901') } }],
				P676: [{ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: item('Q902') } }],
				P162: [{ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: item('Q903') } }],
				P2291: [
					{
						rank: 'normal',
						mainsnak: { snaktype: 'value', datavalue: item('Q910') },
						qualifiers: {
							P1352: [{ snaktype: 'value', datavalue: { value: { amount: '+12' } } }],
							P585: [{ snaktype: 'value', datavalue: { value: { time: '+2018-06-01T00:00:00Z', precision: 11 } } }]
						}
					},
					{
						rank: 'normal',
						mainsnak: { snaktype: 'value', datavalue: item('Q911') },
						qualifiers: { P1352: [{ snaktype: 'value', datavalue: { value: { amount: '+3' } } }] }
					},
					{
						rank: 'deprecated',
						mainsnak: { snaktype: 'value', datavalue: item('Q912') },
						qualifiers: { P1352: [{ snaktype: 'value', datavalue: { value: { amount: '+1' } } }] }
					}
				],
				P166: [
					{
						rank: 'normal',
						mainsnak: { snaktype: 'value', datavalue: item('Q920') },
						qualifiers: { P585: [{ snaktype: 'value', datavalue: { value: { time: '+2019-01-01T00:00:00Z', precision: 9 } } }] }
					}
				],
				P6218: [{ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { value: 'The-midnight-ferries-neon-harbor-lyrics' } } }]
			}
		}
	}
};
const labels = {
	Q901: 'Ellis Marr',
	Q902: 'Juno Vega',
	Q903: 'Tom Reyes',
	Q910: 'National Singles Chart',
	Q911: 'Indie Chart',
	Q912: 'Old Chart',
	Q920: 'Harbor Music Award for Song of the Year'
};

const fact = (id: string, kind: Fact['kind'], about: Fact['about'] = 'song'): Fact => ({
	id,
	text: id,
	kind,
	about,
	sourceName: 'Test',
	sourceUrl: 'https://example.org'
});

describe('fact text', () => {
	it('splits sentences without breaking "No. 1" or "U.S."', () => {
		expect(sentences('It hit No. 1 in the U.S. Billboard chart. Then it won. "Wow," she said.')).toEqual([
			'It hit No. 1 in the U.S. Billboard chart.',
			'Then it won.',
			'"Wow," she said.'
		]);
	});

	it('cuts long text at a word and packs short sentences together', () => {
		const long = 'word '.repeat(60);
		const cut = trimFact(long);
		expect(cut.length).toBeLessThanOrEqual(FACT_MAX_LENGTH);
		expect(cut.endsWith('…')).toBe(true);
		expect(packSentences('One. Two. Three.', 12)).toEqual(['One. Two.', 'Three.']);
	});

	it('joins names and writes dates the way people read them', () => {
		expect(joinNames(['A'])).toBe('A');
		expect(joinNames(['A', 'B', 'C', 'B'])).toBe('A, B and C');
		expect(readableDate('1987-07-27')).toBe('July 27, 1987');
		expect(readableDate('1987-07')).toBe('July 1987');
		expect(readableDate('1987')).toBe('1987');
		expect(readableDate('soon')).toBeNull();
	});

	it('gives the same fact the same id, and a different song a different one', () => {
		const a = makeFact('s1', 'x', { kind: 'story', about: 'song', text: 'Hi.', sourceName: 'X', sourceUrl: 'https://x.org' });
		const b = makeFact('s1', 'x', { kind: 'story', about: 'song', text: 'Hi.', sourceName: 'X', sourceUrl: 'https://x.org' });
		const c = makeFact('s2', 'x', { kind: 'story', about: 'song', text: 'Hi.', sourceName: 'X', sourceUrl: 'https://x.org' });
		expect(a.id).toBe(b.id);
		expect(a.id).not.toBe(c.id);
		expect(a.id.length).toBeLessThanOrEqual(64);
	});
});

describe('MusicBrainz facts', () => {
	it('picks the recording closest in length to the catalogue song', () => {
		const recordings = parseMbRecordings({
			recordings: [
				{ id: 'e00ebb77-541e-41f3-86ba-a90530414922', length: 178933, 'first-release-date': '2002-12-09' },
				recording,
				{ id: 'not-an-id' }
			]
		});
		expect(recordings).toHaveLength(2);
		expect(pickRecording(recordings, song)?.id).toBe(recording.id);
		expect(pickRecording(recordings, { ...song, duration: 400 })).toBeNull();
	});

	it('finds the work and the Wikidata link', () => {
		expect(workOf(recording)).toBe(work.id);
		expect(wikidataFrom(work.relations)).toBe('Q57');
		expect(wikidataFrom(recording.relations)).toBeNull();
	});

	it('writes who wrote the song and when it came out', () => {
		const facts = factsFromMusicBrainz(song.id, recording, work);
		expect(facts.map((item) => item.text)).toEqual([
			'Written by Matt Aitken, Mike Stock and Pete Waterman.',
			'First released on July 27, 1987.'
		]);
		expect(facts[0].sourceUrl).toBe(`https://musicbrainz.org/work/${work.id}`);
		expect(facts.every((item) => item.sourceName === 'MusicBrainz')).toBe(true);
	});
});

describe('Wikidata facts', () => {
	const entity = parseWdEntity(wdAnswer, 'Q900')!;

	it('reads the entity and the ids it holds for other sources', () => {
		expect(parseWdEntity(wdAnswer, 'Q1')).toBeNull();
		expect(idsFromWikidata(entity)).toEqual({
			wikidata: 'Q900',
			wikipedia: 'Neon Harbor (song)',
			genius: 'The-midnight-ferries-neon-harbor-lyrics'
		});
	});

	it('asks for the names it needs, skipping deprecated statements', () => {
		expect(wikidataLabelIds(entity).sort()).toEqual(['Q901', 'Q902', 'Q903', 'Q910', 'Q911', 'Q920']);
		expect(parseWdLabels({ entities: { Q1: { labels: { en: { value: 'One' } } }, Q2: {} } })).toEqual({ Q1: 'One' });
	});

	it('turns statements into sentences', () => {
		expect(factsFromWikidata(song.id, entity, labels).map((item) => item.text)).toEqual([
			'Released on May 4, 2018.',
			'Music by Ellis Marr, words by Juno Vega.',
			'Produced by Tom Reyes.',
			'Reached number 3 on the Indie Chart.',
			'Reached number 12 on the National Singles Chart in 2018.',
			'Won the Harbor Music Award for Song of the Year in 2019.'
		]);
	});

	it('carries the facts as words the screens can say in any language', () => {
		expect(factsFromWikidata(song.id, entity, labels).map((item) => item.words)).toEqual([
			{ id: 'released', date: '2018-05-04', first: false },
			{ id: 'music-words-by', music: ['Ellis Marr'], lyrics: ['Juno Vega'] },
			{ id: 'produced-by', names: ['Tom Reyes'] },
			{ id: 'chart-peak', rank: 3, chart: 'Indie Chart', year: null },
			{ id: 'chart-peak', rank: 12, chart: 'National Singles Chart', year: '2018' },
			{ id: 'award-won', award: 'Harbor Music Award for Song of the Year', year: '2019' }
		]);
	});

	it('leaves out statements whose names it could not get', () => {
		expect(factsFromWikidata(song.id, entity, {}).map((item) => item.text)).toEqual(['Released on May 4, 2018.']);
	});
});

describe('Wikipedia facts', () => {
	const summary = {
		type: 'standard',
		extract: 'Neon Harbor is a song by The Midnight Ferries. It was recorded on a ferry. It reached No. 12 in 2018.',
		content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Neon_Harbor_(song)' } }
	};

	it('credits the article and its license', () => {
		const facts = factsFromWikipedia(song.id, summary);
		expect(facts.length).toBeGreaterThan(0);
		expect(facts[0]).toMatchObject({ kind: 'story', sourceName: 'Wikipedia', license: 'CC BY-SA 4.0', sourceUrl: summary.content_urls.desktop.page });
		// The opening only says what the song is, so it is left out.
		expect(facts.map((item) => item.text).join(' ')).toBe('It was recorded on a ferry. It reached No. 12 in 2018.');
	});

	it('ignores disambiguation pages and odd links', () => {
		expect(factsFromWikipedia(song.id, { ...summary, type: 'disambiguation' })).toEqual([]);
		expect(factsFromWikipedia(song.id, { ...summary, content_urls: { desktop: { page: 'https://evil.example/' } } })).toEqual([]);
	});
});

describe('merging and showing facts', () => {
	it('keeps one release date and one writer list across sources', () => {
		const mb = factsFromMusicBrainz(song.id, recording, work);
		const wd = factsFromWikidata(song.id, parseWdEntity(wdAnswer, 'Q900')!, labels);
		const merged = mergeFacts([mb, wd]);
		expect(merged.filter((item) => item.kind === 'release')).toHaveLength(1);
		expect(merged.filter((item) => /^(Written|Music) by/.test(item.text))).toHaveLength(1);
		expect(merged[0].sourceName).toBe('MusicBrainz');
	});

	it('keeps different facts written in other scripts', () => {
		const a = { ...fact('a', 'story'), text: '港の灯りは2009年に作られた。' };
		const b = { ...fact('b', 'story'), text: '이 노래는 항구에서 녹음되었다.' };
		expect(mergeFacts([[a], [b, { ...a, id: 'a2' }]]).map((item) => item.id)).toEqual(['a', 'b']);
	});

	it('shows stories first, hides what the host hid, and cycles on the clock', () => {
		const facts = [fact('a', 'release'), fact('b', 'story'), fact('c', 'chart'), fact('d', 'story', 'artist')];
		expect(visibleFacts(facts).map((item) => item.id)).toEqual(['b', 'c', 'a', 'd']);
		expect(visibleFacts(facts, ['b']).map((item) => item.id)).toEqual(['c', 'a', 'd']);
		const list = ['x', 'y', 'z'];
		expect(factAt(list, 0, 90)).toBe('x');
		expect(factAt(list, 95, 90)).toBe('y');
		expect(factAt(list, 290, 90)).toBe('x');
		expect(factAt([], 10, 90)).toBeNull();
	});

	it('shows the strip during the intro, always, or never', () => {
		expect(stripShowing(DEFAULT_FACT_SETTINGS, 5)).toBe(true);
		expect(stripShowing(DEFAULT_FACT_SETTINGS, INTRO_SECONDS + 1)).toBe(false);
		expect(stripShowing({ ...DEFAULT_FACT_SETTINGS, strip: 'always' }, 500)).toBe(true);
		expect(stripShowing({ ...DEFAULT_FACT_SETTINGS, strip: 'off' }, 1)).toBe(false);
	});

	it('hides and unhides facts, keeping the list bounded', () => {
		expect(setHidden(['a'], 'b', true)).toEqual(['a', 'b']);
		expect(setHidden(['a', 'b'], 'a', false)).toEqual(['b']);
		expect(setHidden(['a'], 'a', true)).toEqual(['a']);
	});
});

describe('fact settings', () => {
	it('accepts known values only', () => {
		expect(parseFactSettings({ strip: 'always', interval: 60 })).toEqual({ strip: 'always', interval: 60 });
		expect(parseFactSettings({ sources: { wikipedia: false } })).toEqual({ sources: { wikipedia: false } });
		expect(parseFactSettings({ interval: 45 })).toBeNull();
		expect(parseFactSettings({ strip: 'loud' })).toBeNull();
		expect(parseFactSettings({ sources: { genius: true } })).toBeNull();
		expect(parseFactSettings({ phone: 'yes' })).toBeNull();
		expect(parseFactSettings({})).toBeNull();
	});

	it('changes one source without resetting the others', () => {
		const changed = changeFactSettings(DEFAULT_FACT_SETTINGS, { sources: { wikipedia: false } as never });
		expect(changed.sources).toEqual({ musicbrainz: true, wikidata: true, wikipedia: false, stories: true });
	});

	it('reads a saved facts file and drops broken facts', () => {
		const good = fact('ok', 'story');
		const saved = parseSongFacts({ song, fetchedAt: 1, ids: {}, facts: [good, { id: 'x', text: 'no source' }, { ...good, sourceUrl: 'javascript:alert(1)' }] });
		expect(saved?.facts).toEqual([good]);
		expect(parseSongFacts({ facts: [] })).toBeNull();
	});
});

describe('finding the article and item', () => {
	it('picks the article named after the song', () => {
		const answer = (titles: string[]) => ({ query: { search: titles.map((title) => ({ title })) } });
		expect(pickWikipediaTitle(answer(['Rick Astley discography', 'Never Gonna Give You Up']), song)).toBe('Never Gonna Give You Up');
		expect(pickWikipediaTitle(answer(['Neon Harbor (The Midnight Ferries song)']), { ...song, title: 'Neon Harbor - Remastered 2011' })).toBe(
			'Neon Harbor (The Midnight Ferries song)'
		);
		expect(pickWikipediaTitle(answer(['Neon Harbor (film)']), { ...song, title: 'Neon Harbor' })).toBeNull();
		// Titles in other scripts: invented examples, not real songs.
		const jp = { ...song, title: '港の灯り', artist: '夜行フェリーズ' };
		expect(pickWikipediaTitle(answer(['夜明けの歌', '港の灯り (song)']), jp)).toBe('港の灯り (song)');
		expect(pickWikipediaTitle(answer(['夜明けの歌']), jp)).toBeNull();
		expect(summaryIsAbout({ extract: '「港の灯り」は夜行フェリーズの楽曲。' }, jp)).toBe(true);
		expect(baseTitle('Song (feat. X) [Live]')).toBe('Song');
		expect(baseTitle('Song feat. X')).toBe('Song');
	});

	it('checks the article names the artist and reads its item', () => {
		const summary = { extract: '"Never Gonna Give You Up" is a song by English singer Rick Astley.', wikibase_item: 'Q57' };
		expect(summaryIsAbout(summary, song)).toBe(true);
		expect(summaryIsAbout(summary, { ...song, artist: 'Someone Else' })).toBe(false);
		expect(summaryItem(summary)).toBe('Q57');
		expect(searchItem({ query: { search: [{ title: 'Q106406249' }] } })).toBe('Q106406249');
		expect(searchItem({ query: { search: [] } })).toBeNull();
	});
});

describe('fact words', () => {
	it('keeps year, month and day, dropping zeros and times', () => {
		expect(isoDate('1987-07-27T00:00:00Z')).toBe('1987-07-27');
		expect(isoDate('+1987-00-00')).toBe('');
		expect(isoDate('1987-07-00')).toBe('1987-07');
		expect(isoDate('1987-00-00')).toBe('1987');
		expect(isoDate('soon')).toBe('');
	});
	it('accepts only the shapes the screens can word', () => {
		expect(isFactWords({ id: 'written-by', names: ['Ana'] })).toBe(true);
		expect(isFactWords({ id: 'written-by', names: [] })).toBe(false);
		expect(isFactWords({ id: 'released', date: '1987-07', first: true })).toBe(true);
		expect(isFactWords({ id: 'released', date: 'July 1987', first: true })).toBe(false);
		expect(isFactWords({ id: 'chart-peak', rank: 1, chart: 'Hot 100', year: null })).toBe(true);
		expect(isFactWords({ id: 'chart-peak', rank: 1, chart: 'Hot 100', year: 87 })).toBe(false);
		expect(isFactWords({ id: 'something-new' })).toBe(false);
		expect(isFactWords(null)).toBe(false);
	});
});

describe('dull facts', () => {
	const credit = (words: FactWords, text: string) => makeFact('s1', 'wikidata', { about: 'song', kind: 'credit', text, words, sourceName: 'Wikidata', sourceUrl: 'https://www.wikidata.org/wiki/Q1' });

	it('drops producer lists, long writer lists and songs the singer wrote', () => {
		expect(interestingFact(credit({ id: 'written-by', names: ['Prince'] }, 'Written by Prince.'), "Sinéad O'Connor")).toBe(true);
		expect(interestingFact(credit({ id: 'written-by', names: ['A', 'B', 'C'] }, 'Written by A, B and C.'), 'Someone')).toBe(false);
		expect(interestingFact(credit({ id: 'written-by', names: ['Prince'] }, 'Written by Prince.'), 'Prince and the Revolution')).toBe(false);
		expect(interestingFact(credit({ id: 'produced-by', names: ['Rick Rubin'] }, 'Produced by Rick Rubin.'), 'Someone')).toBe(false);
		expect(interestingFact(credit({ id: 'music-words-by', music: ['A'], lyrics: ['B', 'C'] }, 'Music by A, words by B and C.'), 'Someone')).toBe(false);
		// Facts saved without words are read from their text.
		const old = makeFact('s1', 'musicbrainz', { about: 'song', kind: 'credit', text: 'Written by A, B and C.', sourceName: 'MusicBrainz', sourceUrl: 'https://musicbrainz.org/' });
		expect(interestingFact(old, 'Someone')).toBe(false);
	});

	it('drops Wikipedia sentences that only list credits or say what the song is', () => {
		expect(dullSentence('It was written by Max Martin, Shellback and Savan Kotecha.')).toBe(true);
		expect(dullSentence('"Bohemian Rhapsody" is a song by the British rock band Queen.')).toBe(true);
		expect(dullSentence('It was written by Prince and originally recorded by The Family.')).toBe(false);
		expect(dullSentence('"Hey Jude" is a song by the Beatles that was released as a single in August 1968.')).toBe(false);
		expect(dullSentence('The song was banned by the BBC.')).toBe(false);
		const story = (text: string) => makeFact('s1', 'wikipedia', { about: 'song', kind: 'story', text, sourceName: 'Wikipedia', sourceUrl: 'https://en.wikipedia.org/wiki/X' });
		expect(interestingFact(story('It was produced by A and B.'), 'Someone')).toBe(false);
		expect(interestingFact(story('It was produced by A and B. It spent nine weeks at number one.'), 'Someone')).toBe(true);
	});
});
