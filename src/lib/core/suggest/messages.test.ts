import { describe, expect, it } from 'vitest';
import { parseSong } from '../room/protocol.ts';
import { DEFAULT_SUGGEST_SETTINGS, loadSuggestSettings, parseSuggestMessage, parseSuggestSettings, SUGGEST_ALLOWED } from './messages.ts';

const parse = (value: unknown) => parseSuggestMessage(JSON.stringify(value), parseSong);

describe('suggestion messages', () => {
	it('reads requests for each kind of list', () => {
		expect(parse({ type: 'suggest', mode: 'me' })).toEqual({ type: 'suggest', mode: 'me' });
		expect(parse({ type: 'suggest', mode: 'duet', partner: 'Sam' })).toEqual({ type: 'suggest', mode: 'duet', partner: 'Sam' });
		expect(parse({ type: 'suggest', mode: 'duet' })).toBeNull();
		expect(parse({ type: 'suggest', mode: 'party' })).toBeNull();
	});

	it('only takes sensible range check notes', () => {
		expect(parse({ type: 'rangeCheck', lowest: 45, highest: 64 })).toEqual({ type: 'rangeCheck', lowest: 45, highest: 64 });
		expect(parse({ type: 'rangeCheck', lowest: 64, highest: 45 })).toBeNull();
		expect(parse({ type: 'rangeCheck', lowest: 5, highest: 64 })).toBeNull();
		expect(parse({ type: 'rangeCheck', lowest: 45.5, highest: 64 })).toBeNull();
	});

	it('checks settings and the Last.fm key', () => {
		expect(parseSuggestSettings({ maxKeyShift: 4, remember: 'night', lastfm: true })).toEqual({ maxKeyShift: 4, remember: 'night', lastfm: true });
		expect(parseSuggestSettings({ maxKeyShift: 3 })).toBeNull();
		expect(parseSuggestSettings({ secret: true })).toBeNull();
		expect(parse({ type: 'lastfmKey', key: ' 0123abcd ' })).toEqual({ type: 'lastfmKey', key: '0123abcd' });
		expect(parse({ type: 'lastfmKey', key: '<script>' })).toBeNull();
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
	});
});
