import { describe, expect, it } from 'vitest';
import { emptyRoom } from './queue.ts';
import { newRoomCode, isRoomCode, parseClientMessage, type ClientMessage } from './protocol.ts';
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
		expect(applyMessage(room, { type: 'mix', mix: { vocals: 0 } }, 'guest', context()).kind).toBe('error');
		const mixed = applyMessage(room, { type: 'mix', mix: { vocals: 0 } }, 'admin', context());
		expect(mixed.kind === 'state' && mixed.state.mix).toEqual({ ...room.mix, vocals: 0 });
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
		expect(parseClientMessage(JSON.stringify({ type: 'display', display: { laneStyle: 'ribbon' } }))).toEqual({
			type: 'display',
			display: { laneStyle: 'ribbon' }
		});
		expect(parseClientMessage(JSON.stringify({ type: 'display', display: { laneStyle: 'confetti' } }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'next' }))).toEqual({ type: 'next' });
	});

	it('makes valid room codes', () => {
		for (let i = 0; i < 50; i++) expect(isRoomCode(newRoomCode())).toBe(true);
		expect(isRoomCode('ABCI')).toBe(false);
	});
});

describe('choosing who sings', () => {
	const start = () => {
		let room = emptyRoom('ABCD');
		for (const singer of ['Maya', 'Jonah']) {
			const result = applyMessage(room, { type: 'enqueue', song, singer }, 'admin', context());
			if (result.kind !== 'state') throw new Error('expected state');
			room = result.state;
		}
		return room;
	};

	it('lets the host change the singers of a queued song, keeping its place', () => {
		const room = start();
		const id = room.queue[1].id;
		const result = applyMessage(room, { type: 'setSingers', entryId: id, singer: 'Priya', partners: ['Sam', 'priya', ''] }, 'admin', context());
		if (result.kind !== 'state') throw new Error('expected state');
		expect(result.state.queue[1]).toMatchObject({ id, singer: 'Priya', partners: ['Sam'] });
		expect(applyMessage(room, { type: 'setSingers', entryId: id, singer: 'X', partners: [] }, 'guest', context()).kind).toBe('error');
	});

	it('gives the mics to the singers when a song starts', () => {
		let room = start();
		const set = applyMessage(room, { type: 'setSingers', entryId: room.queue[0].id, singer: 'Maya', partners: ['Sam'] }, 'admin', context());
		if (set.kind !== 'state') throw new Error('expected state');
		const started = applyMessage(set.state, { type: 'next' }, 'admin', context());
		if (started.kind !== 'state') throw new Error('expected state');
		expect(started.state.mics.map((mic) => mic.singer)).toEqual(['Maya', 'Sam']);
		room = started.state;
		const solo = applyMessage(room, { type: 'next' }, 'admin', context());
		if (solo.kind !== 'state') throw new Error('expected state');
		expect(solo.state.mics.map((mic) => mic.singer)).toEqual(['Jonah', null]);
	});

	it('lets the host move a mic to someone else, or to nobody', () => {
		const room = emptyRoom('ABCD');
		const given = applyMessage(room, { type: 'assignMic', micId: 'mic2', singer: 'Lee' }, 'admin', context());
		expect(given.kind === 'state' && given.state.mics[1].singer).toBe('Lee');
		const cleared = applyMessage(room, { type: 'assignMic', micId: 'mic2', singer: null }, 'admin', context());
		expect(cleared.kind === 'state' && cleared.state.mics[1].singer).toBeNull();
		expect(applyMessage(room, { type: 'assignMic', micId: 'mic9', singer: 'Lee' }, 'admin', context()).kind).toBe('error');
	});

	it('gives each singer one mic: handing someone a mic frees the one they had', () => {
		const room = { ...emptyRoom('ABCD'), mics: emptyRoom('ABCD').mics.map((mic, index) => ({ ...mic, singer: ['Maya', 'Jonah'][index] })) };
		const moved = applyMessage(room, { type: 'assignMic', micId: 'mic2', singer: 'maya' }, 'admin', context());
		expect(moved.kind === 'state' && moved.state.mics.map((mic) => mic.singer)).toEqual([null, 'maya']);
	});

	it('swaps two mics between their singers', () => {
		const room = { ...emptyRoom('ABCD'), mics: emptyRoom('ABCD').mics.map((mic, index) => ({ ...mic, singer: ['Maya', 'Jonah'][index] })) };
		const swapped = applyMessage(room, { type: 'swapMics', a: 'mic1', b: 'mic2' }, 'admin', context());
		expect(swapped.kind === 'state' && swapped.state.mics.map((mic) => mic.singer)).toEqual(['Jonah', 'Maya']);
		expect(applyMessage(room, { type: 'swapMics', a: 'mic1', b: 'mic1' }, 'admin', context()).kind).toBe('error');
		expect(applyMessage(room, { type: 'swapMics', a: 'mic1', b: 'mic2' }, 'guest', context()).kind).toBe('error');
		expect(parseClientMessage(JSON.stringify({ type: 'swapMics', a: 'mic1', b: 'mic2' }))).toEqual({ type: 'swapMics', a: 'mic1', b: 'mic2' });
		expect(parseClientMessage(JSON.stringify({ type: 'swapMics', a: 'mic1' }))).toBeNull();
	});

	it('stores the measured mic delay from the beep check', () => {
		const room = emptyRoom('ABCD');
		const checked = applyMessage(room, { type: 'setMicDelay', micId: 'mic1', delay: 0.085 }, 'admin', context());
		expect(checked.kind === 'state' && checked.state.mics[0].delay).toBe(0.085);
		expect(parseClientMessage(JSON.stringify({ type: 'setMicDelay', micId: 'mic1', delay: 5 }))).toBeNull();
	});

	it('keeps the singer on their mic and gives a new duet partner the free one', () => {
		const room = start();
		const started = applyMessage(room, { type: 'next' }, 'admin', context());
		if (started.kind !== 'state') throw new Error('expected state');
		const id = started.state.nowPlaying!.id;
		const changed = applyMessage(started.state, { type: 'setSingers', entryId: id, singer: 'Lee', partners: ['Maya'] }, 'admin', context());
		expect(started.state.mics.map((mic) => mic.singer)).toEqual(['Maya', null]);
		expect(changed.kind === 'state' && changed.state.mics.map((mic) => mic.singer)).toEqual(['Maya', 'Lee']);
	});

	it('keeps mic choices the host made when the singers of the current song change', () => {
		const room = start();
		const started = applyMessage(room, { type: 'next' }, 'admin', context());
		if (started.kind !== 'state') throw new Error('expected state');
		const id = started.state.nowPlaying!.id;
		const duet = applyMessage(started.state, { type: 'setSingers', entryId: id, singer: 'Lee', partners: ['Maya'] }, 'admin', context());
		if (duet.kind !== 'state') throw new Error('expected state');
		const swapped = applyMessage(duet.state, { type: 'swapMics', a: 'mic1', b: 'mic2' }, 'admin', context());
		if (swapped.kind !== 'state') throw new Error('expected state');
		expect(swapped.state.mics.map((mic) => mic.singer)).toEqual(['Lee', 'Maya']);
		// Adding a third singer leaves Lee and Maya on the mics they swapped to; Sam has none free.
		const trio = applyMessage(swapped.state, { type: 'setSingers', entryId: id, singer: 'Lee', partners: ['Maya', 'Sam'] }, 'admin', context());
		expect(trio.kind === 'state' && trio.state.mics.map((mic) => mic.singer)).toEqual(['Lee', 'Maya']);
	});
	it('lets singers pick their part and the host set anyone\'s', () => {
		const room = start();
		const id = room.queue[0].id;
		const duet = applyMessage(room, { type: 'setSingers', entryId: id, singer: 'Maya', partners: ['Jonah'] }, 'admin', context());
		if (duet.kind !== 'state') throw new Error('expected state');
		const mine = applyMessage(duet.state, { type: 'setPart', entryId: id, singer: 'jonah', parts: ['A', 'A'] }, 'guest', context('Jonah'));
		if (mine.kind !== 'state') throw new Error('expected state');
		expect(mine.state.queue[0].cast).toEqual([null, ['A']]);
		expect(applyMessage(mine.state, { type: 'setPart', entryId: id, singer: 'Maya', parts: ['B'] }, 'guest', context('Jonah')).kind).toBe('error');
		expect(applyMessage(mine.state, { type: 'setPart', entryId: id, singer: 'Priya', parts: ['B'] }, 'admin', context()).kind).toBe('error');
		const host = applyMessage(mine.state, { type: 'setPart', entryId: id, singer: 'Maya', parts: [] }, 'admin', context());
		expect(host.kind === 'state' && host.state.queue[0].cast).toEqual([[], ['A']]);
		expect(parseClientMessage(JSON.stringify({ type: 'setPart', entryId: id, singer: 'Maya', parts: null }))).toEqual({ type: 'setPart', entryId: id, singer: 'Maya', parts: null });
		expect(parseClientMessage(JSON.stringify({ type: 'setPart', entryId: id, singer: 'Maya', parts: ['Z'] }))).toBeNull();
	});

	it('moves parts with people when the host changes who sings', () => {
		const room = start();
		const started = applyMessage(room, { type: 'next' }, 'admin', context());
		if (started.kind !== 'state') throw new Error('expected state');
		const id = started.state.nowPlaying!.id;
		let state = started.state;
		for (const message of [
			{ type: 'setSingers', entryId: id, singer: 'Maya', partners: ['Jonah', 'Priya'] },
			{ type: 'setPart', entryId: id, singer: 'Jonah', parts: ['B'] },
			{ type: 'setPart', entryId: id, singer: 'Priya', parts: [] },
			// Sam takes Jonah's place, so Sam sings Part B; Priya keeps singing Everyone lines only.
			{ type: 'setSingers', entryId: id, singer: 'Maya', partners: ['Sam', 'Priya'] }
		] satisfies ClientMessage[]) {
			const result = applyMessage(state, message, 'admin', context());
			if (result.kind !== 'state') throw new Error(`expected state after ${message.type}`);
			state = result.state;
		}
		expect(state.nowPlaying!.cast).toEqual([null, ['B'], []]);
	});
});
