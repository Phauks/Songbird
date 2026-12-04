import { describe, expect, it } from 'vitest';
import {
	bodyFrames,
	decodeFrame,
	encodeFrame,
	groupSends,
	hashSecret,
	isRelayCode,
	newRelayCode,
	pickHeaders,
	readRelayCode,
	relayJoinUrl,
	RELAY_CHUNK,
	RELAY_REQUEST_HEADERS,
	RELAY_ROOM_TTL_MS,
	relayAllows,
	relayCodeFromCookie,
	relayCookie,
	relayHostCookie,
	relayHostIdFromCookie,
	roomExpired,
	sameHash
} from './relay.ts';

describe('relay codes', () => {
	it('are six letters with no I, L or O', () => {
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

	it('end the night after the laptop has been away for 12 hours', () => {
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

describe('what phones may reach through the relay', () => {
	it('lets in pages and the guest side of the room', () => {
		expect(relayAllows('GET', '/')).toBe(true);
		expect(relayAllows('GET', '/_app/immutable/entry/start.js')).toBe(true);
		expect(relayAllows('GET', '/api/socket', '?v=9&role=guest&name=Maya')).toBe(true);
		expect(relayAllows('GET', '/api/search', '?q=abba')).toBe(true);
		expect(relayAllows('GET', '/api/songs/deezer:123/lyrics')).toBe(true);
		expect(relayAllows('GET', '/api/songs/deezer:123/parts')).toBe(true);
		expect(relayAllows('POST', '/api/photos')).toBe(true);
		expect(relayAllows('DELETE', '/api/photos/abcdefghijklmnop')).toBe(true);
	});

	it('keeps out audio, host controls and the stage', () => {
		expect(relayAllows('GET', '/api/stems/' + 'a'.repeat(64) + '/htdemucs/vocals.wav')).toBe(false);
		expect(relayAllows('GET', '/api/downloads/abcdefghijk.m4a')).toBe(false);
		expect(relayAllows('GET', '/api/socket', '?role=admin&key=x')).toBe(false);
		expect(relayAllows('GET', '/api/socket', '?role=stage')).toBe(false);
		expect(relayAllows('GET', '/api/diagnostics')).toBe(false);
		expect(relayAllows('POST', '/api/remote')).toBe(false);
		expect(relayAllows('GET', '/api/photos/file/abcdefghijklmnop')).toBe(false);
		expect(relayAllows('POST', '/api/songs/deezer:123/parts')).toBe(false);
		expect(relayAllows('POST', '/')).toBe(false);
		expect(relayAllows('GET', '/_relay/host')).toBe(false);
	});

	it('passes on only plain request headers, never cookies or the host key', () => {
		const headers = new Headers({ cookie: 'songbird_room=KXPTRM', 'x-songbird-key': 'secret', 'accept-language': 'en', 'content-type': 'image/jpeg' });
		expect(pickHeaders(headers, RELAY_REQUEST_HEADERS)).toEqual([
			['accept-language', 'en'],
			['content-type', 'image/jpeg']
		]);
	});
});

describe('relay frames', () => {
	it('carry a header and bytes, and come back the same', () => {
		const frame = encodeFrame({ t: 'msg', ch: 'c1' }, '{"type":"ping"}');
		const read = decodeFrame(frame);
		expect(read?.header).toEqual({ t: 'msg', ch: 'c1' });
		expect(new TextDecoder().decode(read?.payload)).toBe('{"type":"ping"}');
	});

	it('read from an ArrayBuffer and from a slice of a larger buffer', () => {
		const frame = encodeFrame({ t: 'end', id: 'r1' });
		expect(decodeFrame(frame.buffer as ArrayBuffer)?.header).toEqual({ t: 'end', id: 'r1' });
		const padded = new Uint8Array(frame.length + 3);
		padded.set(frame, 3);
		expect(decodeFrame(padded.subarray(3))?.header).toEqual({ t: 'end', id: 'r1' });
	});

	it('refuse anything malformed', () => {
		expect(decodeFrame(new Uint8Array([0, 0]))).toBeNull();
		expect(decodeFrame(new Uint8Array([0, 0, 0, 9, 1]))).toBeNull();
		expect(decodeFrame(new Uint8Array([0, 0, 0, 2, 123, 125]))).toBeNull();
		const notJson = new Uint8Array([0, 0, 0, 1, 120]);
		expect(decodeFrame(notJson)).toBeNull();
	});

	it('split a long body into pieces and an end', () => {
		const body = new Uint8Array(RELAY_CHUNK * 2 + 5).fill(7);
		const frames = bodyFrames('r1', body);
		expect(frames).toHaveLength(4);
		const pieces = frames.map((frame) => decodeFrame(frame)!);
		expect(pieces.map((piece) => piece.header.t)).toEqual(['body', 'body', 'body', 'end']);
		expect(pieces.reduce((sum, piece) => sum + piece.payload.length, 0)).toBe(body.length);
		expect(bodyFrames('r2', new Uint8Array())).toHaveLength(1);
	});
});

describe('room messages through the relay', () => {
	it('send the same text to many phones as one frame', () => {
		expect(
			groupSends([
				{ ch: 'a', text: 'state' },
				{ ch: 'b', text: 'state' },
				{ ch: 'c', text: 'state' }
			])
		).toEqual([{ text: 'state', chs: ['a', 'b', 'c'] }]);
	});

	it("keep each phone's messages in order", () => {
		const groups = groupSends([
			{ ch: 'a', text: 'one' },
			{ ch: 'a', text: 'two' },
			{ ch: 'b', text: 'two' },
			{ ch: 'b', text: 'one' },
			{ ch: 'a', text: 'one' }
		]);
		expect(groups).toEqual([
			{ text: 'one', chs: ['a'] },
			{ text: 'two', chs: ['a', 'b'] },
			{ text: 'one', chs: ['b', 'a'] }
		]);
		for (const ch of ['a', 'b']) {
			const order = groups.filter((group) => group.chs.includes(ch)).flatMap((group) => group.chs.filter((c) => c === ch).map(() => group.text));
			expect(order).toEqual(ch === 'a' ? ['one', 'two', 'one'] : ['two', 'one']);
		}
	});
});
