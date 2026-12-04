import { describe, expect, it } from 'vitest';
import { dropPhoneSongs, MAX_BLOCKED, phoneList, phoneRows, withBlocked } from './phones.ts';
import { emptyRoom, type RoomState } from './queue.ts';
import { parseClientMessage, type ClientMessage } from './protocol.ts';
import { applyMessage } from './room.ts';
import { DEMO_SONGS } from '../songs/songs.ts';

let n = 0;
const context = (sender?: string, deviceId?: string) => ({ now: 0, newId: () => `id${++n}`, sender, deviceId });
function apply(state: RoomState, message: ClientMessage, role: 'admin' | 'guest', ctx = context()): RoomState {
	const out = applyMessage(state, message, role, ctx);
	if (out.kind !== 'state') throw new Error(`expected state, got ${out.kind === 'error' ? out.reason : out.kind}`);
	return out.state;
}

describe('phone list', () => {
	it('shows each phone once, earliest first, and leaves out sockets with no device id', () => {
		expect(
			phoneList([
				{ deviceId: 'phone-ben-1', name: 'Ben', joinedAt: 30 },
				{ deviceId: 'phone-ana-1', name: '', joinedAt: 20 },
				{ deviceId: 'phone-ana-1', name: 'Ana', joinedAt: 10 },
				{ name: 'Nobody', joinedAt: 5 }
			])
		).toEqual([
			{ deviceId: 'phone-ana-1', name: 'Ana', joinedAt: 10 },
			{ deviceId: 'phone-ben-1', name: 'Ben', joinedAt: 30 }
		]);
	});

	it('keeps a block list with no repeats and a limit', () => {
		expect(withBlocked(['a', 'b'], 'a')).toEqual(['b', 'a']);
		const many = Array.from({ length: MAX_BLOCKED }, (_, i) => `p${i}`);
		expect(withBlocked(many, 'new')).toHaveLength(MAX_BLOCKED);
		expect(withBlocked(many, 'new').at(-1)).toBe('new');
	});
});

describe('removing a phone', () => {
	const two = () => {
		let room = apply(emptyRoom('ABCD'), { type: 'enqueue', song: DEMO_SONGS[0], singer: 'Ana' }, 'guest', context('Ana', 'phone-ana-1'));
		room = apply(room, { type: 'enqueue', song: DEMO_SONGS[1], singer: 'Ben' }, 'guest', context('Ben', 'phone-ben-1'));
		return apply(room, { type: 'enqueue', song: DEMO_SONGS[2], singer: 'Ana' }, 'guest', context('Ana', 'phone-ana-1'));
	};

	it('drops that phone’s songs when asked, and keeps them otherwise', () => {
		const room = two();
		expect(apply(room, { type: 'removeGuest', deviceId: 'phone-ana-1', block: false, dropSongs: true }, 'admin').queue.map((e) => e.singer)).toEqual(['Ben']);
		expect(apply(room, { type: 'removeGuest', deviceId: 'phone-ana-1', block: true, dropSongs: false }, 'admin').queue).toHaveLength(3);
		expect(dropPhoneSongs(room, 'phone-nobody')).toBe(room);
	});

	it('is for the host only, with a real device id', () => {
		expect(applyMessage(two(), { type: 'removeGuest', deviceId: 'phone-ana-1', block: true, dropSongs: true }, 'guest', context('Ben', 'phone-ben-1')).kind).toBe('error');
		expect(parseClientMessage(JSON.stringify({ type: 'removeGuest', deviceId: 'phone-ana-1', block: true, dropSongs: false }))).toEqual({
			type: 'removeGuest',
			deviceId: 'phone-ana-1',
			block: true,
			dropSongs: false
		});
		expect(parseClientMessage(JSON.stringify({ type: 'removeGuest', deviceId: 'x', block: true, dropSongs: false }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'removeGuest', deviceId: 'phone-ana-1', block: 'yes', dropSongs: false }))).toBeNull();
	});
});

describe('phone rows for the host', () => {
	it('lists newest first with what each phone is doing', () => {
		let state = emptyRoom('ABCD');
		state = apply(state, { type: 'enqueue', song: DEMO_SONGS[0], singer: 'Ana' }, 'guest', context('Ana', 'phone-ana'));
		state = apply(state, { type: 'enqueue', song: DEMO_SONGS[1], singer: 'Ana' }, 'guest', context('Ana', 'phone-ana'));
		state = apply(state, { type: 'enqueue', song: DEMO_SONGS[2], singer: 'Ben' }, 'guest', context('Ben', 'phone-ben'));
		state = { ...state, nowPlaying: state.queue.find((entry) => entry.deviceId === 'phone-ben') ?? null, queue: state.queue.filter((entry) => entry.deviceId !== 'phone-ben') };
		const rows = phoneRows(
			[
				{ deviceId: 'phone-ana', name: 'Ana', joinedAt: 10 },
				{ deviceId: 'phone-ben', name: 'Ben', joinedAt: 20 },
				{ deviceId: 'phone-cy', name: '', joinedAt: 30 }
			],
			state
		);
		expect(rows.map((row) => [row.name, row.singing, row.queued])).toEqual([
			['', false, 0],
			['Ben', true, 0],
			['Ana', false, 2]
		]);
	});
});

describe('close room', () => {
	it('lets only the host close the room, and leaves the room to the room server to end', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'closeRoom' }))).toEqual({ type: 'closeRoom' });
		expect(applyMessage(emptyRoom('ABCD'), { type: 'closeRoom' }, 'admin', context()).kind).toBe('broadcast-only');
		expect(applyMessage(emptyRoom('ABCD'), { type: 'closeRoom' }, 'guest', context('Ben', 'phone-ben-1')).kind).toBe('error');
		expect(applyMessage(emptyRoom('ABCD'), { type: 'closeRoom' }, 'stage', context()).kind).toBe('error');
	});
});
