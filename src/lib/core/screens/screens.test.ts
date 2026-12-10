import { describe, expect, it } from 'vitest';
import {
	fromShowPage,
	newPairCode,
	pairCodeExpired,
	parseScreenName,
	parseScreens,
	readPairCode,
	screenAddUrl,
	screenCookie,
	screenIdFromCookie,
	screenNameFrom,
	SCREEN_NAME_MAX,
	withScreen
} from './screens.ts';

const ID_A = 'a'.repeat(64);
const ID_B = 'b'.repeat(64);

describe('screen codes', () => {
	it('makes four digits from the random source', () => {
		const digits = [4, 8, 2, 7];
		expect(newPairCode(() => digits.shift()!)).toBe('4827');
	});

	it('reads a typed code with spaces or a dash, and nothing else', () => {
		expect(readPairCode('4827')).toBe('4827');
		expect(readPairCode(' 48 27 ')).toBe('4827');
		expect(readPairCode('48-27')).toBe('4827');
		expect(readPairCode('482')).toBeNull();
		expect(readPairCode('48271')).toBeNull();
		expect(readPairCode('ABCD')).toBeNull();
		expect(readPairCode(4827)).toBeNull();
	});

	it('runs out at its end time', () => {
		expect(pairCodeExpired(1000, 999)).toBe(false);
		expect(pairCodeExpired(1000, 1000)).toBe(true);
	});

	it('puts the code in the QR address of the room page', () => {
		expect(screenAddUrl('https://songbird.trevorgoldsmith.dev', '4827')).toBe('https://songbird.trevorgoldsmith.dev/?screen=4827');
	});
});

describe('screen names', () => {
	it('names TVs and game consoles by the device', () => {
		expect(screenNameFrom('Mozilla/5.0 (Linux; Android 9; AFTKA Build/PS7633) AppleWebKit/537.36 (KHTML, like Gecko) Silk/124.3.1 Chrome/124.0 Safari/537.36')).toBe(
			'Fire TV'
		);
		expect(screenNameFrom('Mozilla/5.0 (PlayStation 5 6.00) AppleWebKit/605.1.15 (KHTML, like Gecko)')).toBe('PlayStation 5');
		expect(screenNameFrom('Mozilla/5.0 (PlayStation; PlayStation 4/11.00) AppleWebKit/605.1.15')).toBe('PlayStation');
		expect(screenNameFrom('Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36 CrKey/1.56.500000')).toBe('Chromecast');
		expect(screenNameFrom('Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) Version/7.0 TV Safari/537.36')).toBe('Samsung Smart TV');
		expect(screenNameFrom('Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108 Safari/537.36')).toBe('LG Smart TV');
	});

	it('names other screens by browser and system', () => {
		expect(screenNameFrom('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36')).toBe('Chrome on Windows');
		expect(screenNameFrom('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0')).toBe('Edge on Windows');
		expect(screenNameFrom('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15')).toBe('Safari on macOS');
		expect(screenNameFrom('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')).toBe('Safari on iPad');
		expect(screenNameFrom('')).toBe('Browser');
	});

	it('keeps a typed name trimmed and short', () => {
		expect(parseScreenName('  Living   room ')).toBe('Living room');
		expect(parseScreenName('   ')).toBeNull();
		expect(parseScreenName(3)).toBeNull();
		expect(parseScreenName('x'.repeat(60))).toHaveLength(SCREEN_NAME_MAX);
	});
});

describe('remembered screens', () => {
	it('adds a screen once and renames it when it comes again', () => {
		const one = withScreen([], { id: ID_A, name: 'Fire TV' });
		expect(one).toEqual([{ id: ID_A, name: 'Fire TV' }]);
		const two = withScreen(one, { id: ID_B, name: 'PlayStation 5', online: true });
		expect(two).toEqual([
			{ id: ID_A, name: 'Fire TV' },
			{ id: ID_B, name: 'PlayStation 5' }
		]);
		expect(withScreen(two, { id: ID_A, name: 'Living room' })[0]).toEqual({ id: ID_A, name: 'Living room' });
	});

	it('reads only real screens from storage', () => {
		expect(parseScreens(null)).toEqual([]);
		expect(
			parseScreens([{ id: ID_A, name: 'Fire TV' }, { id: 'short', name: 'x' }, { id: ID_B, name: '  ' }, { id: ID_A, name: 'Again' }, 'nope'])
		).toEqual([{ id: ID_A, name: 'Fire TV' }]);
	});
});

describe('screen cookie and page', () => {
	it('reads back the id it set', () => {
		const id = 'abcDEF123_-abcDEF123_-abcDEF';
		expect(screenCookie(id)).toContain('HttpOnly');
		expect(screenIdFromCookie(`songbird_room=KXPTRM; ${screenCookie(id).split(';')[0]}`)).toBe(id);
		expect(screenIdFromCookie('songbird_room=KXPTRM')).toBeNull();
		expect(screenIdFromCookie(null)).toBeNull();
	});

	it('knows a Soundstage opened from the waiting page', () => {
		expect(fromShowPage('#key=abc&screen=1')).toBe(true);
		expect(fromShowPage('#screen=1&key=abc')).toBe(true);
		expect(fromShowPage('#key=abc')).toBe(false);
		expect(fromShowPage('#key=abc&screen=10')).toBe(false);
	});
});
