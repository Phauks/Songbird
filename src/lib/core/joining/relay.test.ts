import { describe, expect, it } from 'vitest';
import {
	hashSecret,
	isRelayCode,
	newRelayCode,
	newRoomWord,
	readRelayCode,
	showRelayCode,
	relayJoinUrl,
	RELAY_ROOM_TTL_MS,
	relayCodeFromCookie,
	relayCookie,
	relayHostCookie,
	relayHostIdFromCookie,
	roomExpired,
	sameHash
} from './relay.ts';
import { ROOM_WORDS } from './room-words.ts';

describe('relay codes', () => {
	it('are six random letters with no I, L or O when no word is free', () => {
		let n = 0;
		const code = newRelayCode((below) => n++ % below);
		expect(code).toBe('ABCDEF');
		expect(isRelayCode(code)).toBe(true);
		expect(isRelayCode('ABCDEI')).toBe(false);
		expect(isRelayCode('ABCDE')).toBe(false);
		expect(isRelayCode('abcdef')).toBe(false);
	});

	it('are read from what a guest types, ignoring case and spaces', () => {
		expect(readRelayCode(' kxp trm ')).toBe('KXPTRM');
		expect(readRelayCode('KXP-TRM')).toBe('KXPTRM');
		expect(readRelayCode('KXPTR0')).toBeNull();
		expect(readRelayCode(' garden ')).toBe('GARDEN');
		expect(readRelayCode('PIL LOW')).toBe('PILLOW');
	});

	it('are shown whole, with no gap, and read back the same', () => {
		expect(showRelayCode('KXPTRM')).toBe('KXPTRM');
		expect(showRelayCode('GARDEN')).toBe('GARDEN');
		expect(readRelayCode(showRelayCode('KXPTRM'))).toBe('KXPTRM');
	});

	it('are words when one is free, and a word may use I, L and O', () => {
		expect(newRoomWord(() => 0)).toBe(ROOM_WORDS[0]);
		expect(newRoomWord((below) => below - 1)).toBe(ROOM_WORDS[ROOM_WORDS.length - 1]);
		expect(isRelayCode('PILLOW')).toBe(true);
		// Random codes still leave I, L and O out, so a word-like string that is not a room word is no code.
		expect(isRelayCode('PILLOX')).toBe(false);
	});

	it('take their words from a clean list of six-letter words', () => {
		expect(ROOM_WORDS.length).toBeGreaterThan(1000);
		expect(new Set(ROOM_WORDS).size).toBe(ROOM_WORDS.length);
		for (const word of ROOM_WORDS) expect(word).toMatch(/^[A-Z]{6}$/);
	});

	it('travel in a cookie that lasts the night, and can be cleared', () => {
		const set = relayCookie('KXPTRM');
		expect(set).toContain('songbird_room=KXPTRM');
		expect(set).toContain('HttpOnly');
		expect(set).toContain('Secure');
		expect(set).toContain(`Max-Age=${RELAY_ROOM_TTL_MS / 1000}`);
		expect(relayCookie(null)).toContain('Max-Age=0');
		expect(relayCodeFromCookie('theme=dark; songbird_room=KXPTRM')).toBe('KXPTRM');
		expect(relayCodeFromCookie('songbird_room=../../etc')).toBeNull();
		expect(relayCodeFromCookie(null)).toBeNull();
	});

	it("keeps a host's id for 400 days, and reads only a well-formed one", () => {
		const id = 'a'.repeat(43);
		const set = relayHostCookie(id);
		expect(set).toContain(`songbird_host=${id}`);
		expect(set).toContain('HttpOnly');
		expect(set).toContain(`Max-Age=${400 * 24 * 60 * 60}`);
		expect(relayHostIdFromCookie(`songbird_room=KXPTRM; songbird_host=${id}`)).toBe(id);
		expect(relayHostIdFromCookie('songbird_host=short')).toBeNull();
		expect(relayHostIdFromCookie(null)).toBeNull();
	});

	it('end after the host has been away for 12 hours', () => {
		expect(roomExpired(0, RELAY_ROOM_TTL_MS - 1)).toBe(false);
		expect(roomExpired(0, RELAY_ROOM_TTL_MS)).toBe(true);
	});
});

describe('join address', () => {
	it('is /join/<CODE> on the relay', () => {
		expect(relayJoinUrl('https://songbird.example.com', 'KXPTRM')).toBe('https://songbird.example.com/join/KXPTRM');
		expect(relayJoinUrl('http://127.0.0.1:8787', 'KXPTRM')).toBe('http://127.0.0.1:8787/join/KXPTRM');
	});
});

describe('host secret', () => {
	it('is kept only as a SHA-256 hash and compared whole', async () => {
		const hash = await hashSecret('abc');
		expect(hash).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
		expect(sameHash(hash, await hashSecret('abc'))).toBe(true);
		expect(sameHash(hash, await hashSecret('abd'))).toBe(false);
		expect(sameHash('', '')).toBe(false);
	});
});
