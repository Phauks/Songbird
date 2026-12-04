import { describe, expect, it } from 'vitest';
import { emptyRoom, hasNoSinger, singersOf, type RoomState } from './queue.ts';
import { parseClientMessage, type ClientMessage } from './protocol.ts';
import { applyMessage } from './room.ts';
import type { Role } from './protocol.ts';
import { DEMO_SONGS } from '../songs/songs.ts';

// Songs with no singer yet (approved mockup 2026-12-04): the host adds them, a phone takes one.
const song = DEMO_SONGS[0];
let n = 0;
const context = (sender?: string, deviceId?: string) => ({ now: 0, newId: () => `id${++n}`, sender, deviceId });

function apply(state: RoomState, message: ClientMessage, role: Role, ctx = context()): RoomState {
	const out = applyMessage(state, message, role, ctx);
	if (out.kind !== 'state') throw new Error(`expected state, got ${out.kind === 'error' ? out.reason : out.kind}`);
	return out.state;
}

describe('songs with no singer yet', () => {
	it('lets the host add a song with no singer, and not a phone', () => {
		const room = apply(emptyRoom('ABCD'), { type: 'enqueue', song, singer: '' }, 'admin');
		expect(hasNoSinger(room.queue[0])).toBe(true);
		expect(singersOf(room.queue[0])).toEqual([]);
		const guest = applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song, singer: '' }, 'guest', context('Ana'));
		expect(guest.kind === 'error' && guest.reason).toBe('name-first');
	});

	it('reads an empty singer and a claim from the wire', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'enqueue', song, singer: '' }))).toMatchObject({ type: 'enqueue', singer: '' });
		expect(parseClientMessage(JSON.stringify({ type: 'claimSong', entryId: 'e1' }))).toEqual({ type: 'claimSong', entryId: 'e1' });
		expect(parseClientMessage(JSON.stringify({ type: 'claimSong', entryId: '' }))).toBeNull();
	});

	it('gives the song to the first phone that takes it, in the same place', () => {
		let room = apply(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Ana' }, 'guest', context('Ana', 'phone-ana'));
		room = apply(room, { type: 'enqueue', song: DEMO_SONGS[1], singer: '' }, 'admin');
		const open = room.queue[1].id;
		room = apply(room, { type: 'claimSong', entryId: open }, 'guest', context('Ben', 'phone-ben'));
		expect(room.queue[1]).toMatchObject({ id: open, singer: 'Ben', deviceId: 'phone-ben', addedBy: 'Host' });
		const late = applyMessage(room, { type: 'claimSong', entryId: open }, 'guest', context('Cleo', 'phone-cleo'));
		expect(late.kind === 'error' && late.reason).toBe('song-taken');
		// The phone that took it can remove it like its own.
		expect(applyMessage(room, { type: 'remove', entryId: open }, 'guest', context('Ben', 'phone-ben')).kind).toBe('state');
	});

	it('needs a name to take a song', () => {
		const room = apply(emptyRoom('ABCD'), { type: 'enqueue', song, singer: '' }, 'admin');
		const out = applyMessage(room, { type: 'claimSong', entryId: room.queue[0].id }, 'guest', context());
		expect(out.kind === 'error' && out.reason).toBe('name-first');
	});

	it('lets a phone take the song while the stage counts in', () => {
		let room = apply(emptyRoom('ABCD'), { type: 'enqueue', song, singer: '' }, 'admin');
		room = apply(room, { type: 'next' }, 'admin');
		expect(room.nowPlaying && hasNoSinger(room.nowPlaying)).toBe(true);
		room = apply(room, { type: 'claimSong', entryId: room.nowPlaying!.id }, 'guest', context('Ben', 'phone-ben'));
		expect(room.nowPlaying?.singer).toBe('Ben');
	});

	it('lets the host pick a singer for it', () => {
		let room = apply(emptyRoom('ABCD'), { type: 'enqueue', song, singer: '' }, 'admin');
		room = apply(room, { type: 'setSingers', entryId: room.queue[0].id, singer: 'Ana', partners: [] }, 'admin');
		expect(room.queue[0].singer).toBe('Ana');
	});
});
