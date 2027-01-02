import { describe, expect, it } from 'vitest';
import { ALLOWED, parseClientMessage, parseSong, type ClientMessage } from './protocol.ts';
import { DEMO_SONGS } from '../songs/songs.ts';

const song = DEMO_SONGS[0];
const parse = (message: unknown) => parseClientMessage(JSON.stringify(message));

/** One well-formed example of messages each screen sends, read back unchanged. */
const EXAMPLES: ClientMessage[] = [
	{ type: 'enqueue', song, singer: 'Ana' },
	{ type: 'remove', entryId: 'e1' },
	{ type: 'move', entryId: 'e1', toIndex: 2 },
	{ type: 'next' },
	{ type: 'stop' },
	{ type: 'pause', at: 1000 },
	{ type: 'resume' },
	{ type: 'restart' },
	{ type: 'seek', to: 30 },
	{ type: 'waitNext' },
	{ type: 'shuffleQueue' },
	{ type: 'showJoinCode' },
	{ type: 'removeGuest', deviceId: 'abcdefgh12', block: true, dropSongs: false },
	{ type: 'closeRoom' },
	{ type: 'claimSong', entryId: 'e1' },
	{ type: 'micOn' },
	{ type: 'micOff' },
	{ type: 'ping', sent: 5 },
	{ type: 'skip' },
	{ type: 'keepPlaying' },
	{ type: 'partyReset' },
	{ type: 'spin' },
	{ type: 'pass' },
	{ type: 'volunteer', on: true },
	{ type: 'teamShuffle' },
	{ type: 'askTwist' },
	{ type: 'dropTwist' },
	{ type: 'talk', on: true }
];

describe('client messages', () => {
	it.each(EXAMPLES.map((message) => [message.type, message] as const))('reads a well-formed %s back as sent', (_type, message) => {
		expect(parse(message)).toEqual(message);
	});

	it('turns away text that is not a message', () => {
		expect(parseClientMessage('not json')).toBeNull();
		expect(parseClientMessage('null')).toBeNull();
		expect(parseClientMessage('[]')).toBeNull();
		expect(parse({ type: 'no-such-message' })).toBeNull();
		expect(parse({})).toBeNull();
	});

	it('turns away fields of the wrong kind', () => {
		expect(parse({ type: 'remove', entryId: 7 })).toBeNull();
		expect(parse({ type: 'move', entryId: 'e1', toIndex: 'top' })).toBeNull();
		expect(parse({ type: 'volunteer', on: 'yes' })).toBeNull();
		expect(parse({ type: 'enqueue', song: { ...song, title: 42 }, singer: 'Ana' })).toBeNull();
		expect(parse({ type: 'removeGuest', deviceId: 'abcdefgh12' })).toBeNull();
	});

	it('gives the Soundstage its delay and the song controls only, and guests no host controls', () => {
		expect([...ALLOWED.stage].sort()).toEqual(['next', 'pause', 'ping', 'resume', 'seek', 'stageDelay']);
		for (const type of ['next', 'stop', 'closeRoom', 'removeGuest', 'mix', 'seek', 'pause', 'resume'] as const) expect(ALLOWED.guest).not.toContain(type);
	});
});

describe('songs sent by a screen', () => {
	it('keeps a well-formed song and turns away a bad one', () => {
		expect(parseSong(song)).toEqual(song);
		expect(parseSong({ ...song, duration: -1 })).toBeNull();
		expect(parseSong({ ...song, id: '' })).toBeNull();
		expect(parseSong(null)).toBeNull();
	});
});
