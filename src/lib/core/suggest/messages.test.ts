import { describe, expect, it } from 'vitest';
import { parseSong } from '../room/protocol.ts';
import { DEFAULT_SUGGEST_SETTINGS, loadSuggestSettings, parseSuggestMessage, parseSuggestSettings, SUGGEST_ALLOWED, SUGGEST_COUNTS } from './messages.ts';

const parse = (value: unknown) => parseSuggestMessage(JSON.stringify(value), parseSong);

describe('suggestion messages', () => {
	it('reads requests for each kind of list', () => {
		expect(parse({ type: 'suggest', mode: 'me' })).toEqual({ type: 'suggest', mode: 'me' });
		expect(parse({ type: 'suggest', mode: 'duet', partner: 'Sam' })).toEqual({ type: 'suggest', mode: 'duet', partner: 'Sam' });
		expect(parse({ type: 'suggest', mode: 'duet' })).toBeNull();
		expect(parse({ type: 'suggest', mode: 'party' })).toBeNull();
		// The host's Discover names the singer; a singer only counts for one person's lists.
		expect(parse({ type: 'suggest', mode: 'me', singer: 'Ana' })).toEqual({ type: 'suggest', mode: 'me', singer: 'Ana' });
		expect(parse({ type: 'suggest', mode: 'room', singer: 'Ana' })).toEqual({ type: 'suggest', mode: 'room' });
		expect(parse({ type: 'suggest', mode: 'me', singer: '  ' })).toEqual({ type: 'suggest', mode: 'me' });
		expect(parse({ type: 'suggest', mode: 'room', count: 60 })).toEqual({ type: 'suggest', mode: 'room', count: 60 });
		// A count that is no whole number above zero means a phone's own count; a huge one is cut.
		expect(parse({ type: 'suggest', mode: 'room', count: 'yes' })).toEqual({ type: 'suggest', mode: 'room', count: SUGGEST_COUNTS.base });
		expect(parse({ type: 'suggest', mode: 'room', count: 1e9 })).toEqual({ type: 'suggest', mode: 'room', count: SUGGEST_COUNTS.most });
		expect(parse({ type: 'suggest', mode: 'room' })).toEqual({ type: 'suggest', mode: 'room' });
	});

	it('only takes sensible range check notes', () => {
		expect(parse({ type: 'rangeCheck', lowest: 45, highest: 64 })).toEqual({ type: 'rangeCheck', lowest: 45, highest: 64 });
		expect(parse({ type: 'rangeCheck', lowest: 64, highest: 45 })).toBeNull();
		expect(parse({ type: 'rangeCheck', lowest: 5, highest: 64 })).toBeNull();
		expect(parse({ type: 'rangeCheck', lowest: 45.5, highest: 64 })).toBeNull();
	});

	it('checks settings', () => {
		expect(parseSuggestSettings({ maxKeyShift: 4, remember: 'night', wikidata: false })).toEqual({ maxKeyShift: 4, remember: 'night', wikidata: false });
		expect(parseSuggestSettings({ maxKeyShift: 3 })).toBeNull();
		expect(parseSuggestSettings({ secret: true })).toBeNull();
		// Last.fm was dropped (its API now needs a paid key): its switch and key are not settings.
		expect(parseSuggestSettings({ lastfm: true })).toBeNull();
		expect(parse({ type: 'lastfmKey', key: '0123abcd' })).toBeNull();
		expect(loadSuggestSettings({ fits: false, maxKeyShift: 99 })).toEqual({ ...DEFAULT_SUGGEST_SETTINGS, fits: false });
	});

	it('leaves room messages alone', () => {
		expect(parse({ type: 'enqueue' })).toBeNull();
		expect(parseSuggestMessage('not json', parseSong)).toBeNull();
	});

	it('lets guests ask only for their own lists', () => {
		expect(SUGGEST_ALLOWED.guest).not.toContain('forgetVoice');
		expect(SUGGEST_ALLOWED.guest).not.toContain('suggestSettings');
		expect(SUGGEST_ALLOWED.stage).toEqual([]);
		expect(SUGGEST_ALLOWED.admin).toContain('suggest');
	});
});
