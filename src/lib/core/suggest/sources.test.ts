import { describe, expect, it } from 'vitest';
import {
	artistMbid,
	lastFmSimilar,
	lastFmTop,
	listenBrainzSimilar,
	listenBrainzSitewide,
	listenBrainzTop,
	voiceTypeQuery,
	wikidataVoiceType
} from './sources.ts';

const ADELE = 'cc2c9c3c-b7bc-4b8b-84d8-4fbd8779e493';

describe('outside sources', () => {
	it('finds the artist whose name matches', () => {
		const data = { artists: [{ id: '00000000-0000-0000-0000-000000000000', name: 'Adele Something' }, { id: ADELE, name: 'ADELE' }] };
		expect(artistMbid(data, 'adele')).toBe(ADELE);
		expect(artistMbid(data, 'Nobody')).toBeNull();
		expect(artistMbid({ artists: [{ id: 'bad', name: 'Adele' }] }, 'Adele')).toBeNull();
	});

	it('reads ListenBrainz similar artists, best as 1', () => {
		const data = [
			{ name: 'Coldplay', score: 5932 },
			{ name: 'Ed Sheeran', score: 2966 },
			{ name: '', score: 10 }
		];
		expect(listenBrainzSimilar(data, 5)).toEqual([
			{ name: 'Coldplay', score: 1 },
			{ name: 'Ed Sheeran', score: 0.5 }
		]);
	});

	it('reads ListenBrainz top recordings and sitewide charts', () => {
		expect(listenBrainzTop([{ recording_name: 'Rolling in the Deep', artist_name: 'Adele', total_user_count: 233462 }, { artist_name: 'x' }], 5)).toEqual([
			{ title: 'Rolling in the Deep', artist: 'Adele', listeners: 233462 }
		]);
		const chart = {
			payload: {
				recordings: [
					{ track_name: 'SWIM', artist_name: 'BTS', listen_count: 9 },
					{ track_name: 'SWIM', artist_name: 'BTS', listen_count: 8 },
					{ track_name: 'Other', artist_name: 'B', listen_count: 7 }
				]
			}
		};
		expect(listenBrainzSitewide(chart, 5).map((s) => s.title)).toEqual(['SWIM', 'Other']);
		const one = { payload: { recordings: ['A', 'B', 'C'].map((t) => ({ track_name: t, artist_name: 'Band' })) } };
		expect(listenBrainzSitewide(one, 5, 2).map((s) => s.title)).toEqual(['A', 'B']);
		expect(listenBrainzSitewide(null, 5)).toEqual([]);
	});

	it('maps Wikidata voice types to ours, taking the middle of several', () => {
		const answer = (...labels: string[]) => ({ results: { bindings: labels.map((value) => ({ label: { value } })) } });
		expect(wikidataVoiceType(answer('mezzo-soprano'))).toBe('mezzo-soprano');
		expect(wikidataVoiceType(answer('tenor', 'baritone', 'bass'))).toBe('baritone');
		expect(wikidataVoiceType(answer('alto'))).toBe('contralto');
		expect(wikidataVoiceType(answer('whistle register'))).toBeNull();
		expect(voiceTypeQuery(ADELE)).toContain(`"${ADELE}"`);
		expect(() => voiceTypeQuery('" } DROP')).toThrow();
	});

	it('reads Last.fm answers', () => {
		expect(lastFmSimilar({ similarartists: { artist: [{ name: 'Sia', match: '0.83' }, { name: 'Bad', match: 'x' }] } }, 5)).toEqual([
			{ name: 'Sia', score: 0.83 }
		]);
		expect(lastFmTop({ toptracks: { track: [{ name: 'Hello', listeners: '1000', artist: { name: 'Adele' } }] } }, 5)).toEqual([
			{ title: 'Hello', artist: 'Adele', listeners: 1000 }
		]);
	});
});
