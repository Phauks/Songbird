import { describe, expect, it } from 'vitest';
import { emptyRoom } from './queue.ts';
import { newRoomCode, isRoomCode, parseClientMessage } from './protocol.ts';
import { applyMessage } from './room.ts';
import { DEMO_SONGS } from './songs.ts';

const song = DEMO_SONGS[0];

let n = 0;
const context = (sender?: string) => ({ now: 0, newId: () => `id${++n}`, sender });

describe('room messages', () => {
	it('lets a guest queue a song and only remove their own', () => {
		const queued = applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Ana' }, 'guest', context('Ana'));
		if (queued.kind !== 'state') throw new Error('expected state');
		const id = queued.state.queue[0].id;
		expect(applyMessage(queued.state, { type: 'remove', entryId: id }, 'guest', context('Ben')).kind).toBe('error');
		expect(applyMessage(queued.state, { type: 'remove', entryId: id }, 'guest', context('ana')).kind).toBe('state');
	});

	it('refuses host actions from guests', () => {
		expect(applyMessage(emptyRoom('ABCD'), { type: 'next' }, 'guest', context()).kind).toBe('error');
	});

	it('refuses a song copy with a bad shape', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'enqueue', song: { ...song, duration: -1 }, singer: 'Ana' }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'enqueue', song, singer: 'Ana' }))).not.toBeNull();
	});
});

describe('protocol', () => {
	it('drops malformed messages', () => {
		expect(parseClientMessage('not json')).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'move', entryId: 'x', toIndex: 1.5 }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'react', reaction: '💩', from: 'A' }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'next' }))).toEqual({ type: 'next' });
	});

	it('makes valid room codes', () => {
		for (let i = 0; i < 50; i++) expect(isRoomCode(newRoomCode())).toBe(true);
		expect(isRoomCode('ABCI')).toBe(false);
	});
});
