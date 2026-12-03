import { describe, expect, it } from 'vitest';
import { emptyRoom } from './queue.ts';
import { newRoomCode, isRoomCode, parseClientMessage } from './protocol.ts';
import { applyMessage } from './room.ts';
import { DEMO_SONGS } from './songs.ts';

const song = DEMO_SONGS[0];

let n = 0;
const context = (sender?: string, deviceId?: string, now = 0) => ({ now, newId: () => `id${++n}`, sender, deviceId });

describe('room messages', () => {
	it('lets a guest queue a song and only remove their own', () => {
		const queued = applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Ana' }, 'guest', context('Ana'));
		if (queued.kind !== 'state') throw new Error('expected state');
		const id = queued.state.queue[0].id;
		expect(applyMessage(queued.state, { type: 'remove', entryId: id }, 'guest', context('Ben')).kind).toBe('error');
		expect(applyMessage(queued.state, { type: 'remove', entryId: id }, 'guest', context('ana')).kind).toBe('state');
	});

	it('ties a song to the phone that queued it, not just the name', () => {
		const queued = applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Ana' }, 'guest', context('Ana', 'phone-ana-1'));
		if (queued.kind !== 'state') throw new Error('expected state');
		const id = queued.state.queue[0].id;
		expect(applyMessage(queued.state, { type: 'remove', entryId: id }, 'guest', context('Ana', 'phone-other')).kind).toBe('error');
		expect(applyMessage(queued.state, { type: 'remove', entryId: id }, 'guest', context('Ana', 'phone-ana-1')).kind).toBe('state');
		expect(applyMessage(queued.state, { type: 'remove', entryId: id }, 'admin', context()).kind).toBe('state');
	});

	it('pauses, resumes and restarts the song', () => {
		const queued = applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Ana' }, 'admin', context());
		if (queued.kind !== 'state') throw new Error('expected state');
		const started = applyMessage(queued.state, { type: 'next' }, 'admin', context(undefined, undefined, 1_000));
		if (started.kind !== 'state') throw new Error('expected state');
		const paused = applyMessage(started.state, { type: 'pause' }, 'admin', context(undefined, undefined, 5_000));
		if (paused.kind !== 'state') throw new Error('expected state');
		expect(paused.state.playback).toEqual({ startedAt: 1_000, pausedAt: 5_000 });
		const resumed = applyMessage(paused.state, { type: 'resume' }, 'admin', context(undefined, undefined, 9_000));
		if (resumed.kind !== 'state') throw new Error('expected state');
		expect(resumed.state.playback).toEqual({ startedAt: 5_000, pausedAt: null });
		const restarted = applyMessage(resumed.state, { type: 'restart' }, 'admin', context(undefined, undefined, 20_000));
		if (restarted.kind !== 'state') throw new Error('expected state');
		expect(restarted.state.playback).toEqual({ startedAt: 20_000, pausedAt: null });
		expect(applyMessage(resumed.state, { type: 'resume' }, 'admin', context()).kind).toBe('error');
	});

	it('lets only the host change the mix and the TV display', () => {
		const room = emptyRoom('ABCD');
		expect(applyMessage(room, { type: 'mix', mix: { guide: 0 } }, 'guest', context()).kind).toBe('error');
		const mixed = applyMessage(room, { type: 'mix', mix: { guide: 0 } }, 'admin', context());
		expect(mixed.kind === 'state' && mixed.state.mix).toEqual({ ...room.mix, guide: 0 });
		const shown = applyMessage(room, { type: 'display', display: { video: true } }, 'admin', context());
		expect(shown.kind === 'state' && shown.state.display.video).toBe(true);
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
		expect(parseClientMessage(JSON.stringify({ type: 'react', reaction: 'boo', from: 'A' }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'react', reaction: 'fire', from: 'A' }))).not.toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'mix', mix: { music: 101 } }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'mix', mix: { key: -2 } }))).toEqual({ type: 'mix', mix: { key: -2 } });
		expect(parseClientMessage(JSON.stringify({ type: 'display', display: { size: 'tiny' } }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'next' }))).toEqual({ type: 'next' });
	});

	it('makes valid room codes', () => {
		for (let i = 0; i < 50; i++) expect(isRoomCode(newRoomCode())).toBe(true);
		expect(isRoomCode('ABCI')).toBe(false);
	});
});
