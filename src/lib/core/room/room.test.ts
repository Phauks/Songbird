import { describe, expect, it } from 'vitest';
import { emptyRoom, upgradeRoom, type RoomState } from './queue.ts';
import { parseClientMessage, type ClientMessage } from './protocol.ts';
import { applyMessage, MAX_PHONE_MICS } from './room.ts';
import { playedSecondsAt } from '../playback/key-tempo.ts';
import { DEFAULT_SCORING_SETTINGS } from '../singing/live-score.ts';
import { DEMO_SONGS } from '../songs/songs.ts';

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

	it('lets only the host add a song to the front of the queue', () => {
		let state = emptyRoom('ABCD');
		for (const singer of ['Ana', 'Ben']) {
			const out = applyMessage(state, { type: 'enqueue', song, singer }, 'guest', context(singer));
			if (out.kind !== 'state') throw new Error('expected state');
			state = out.state;
		}
		const front = applyMessage(state, { type: 'enqueue', song: DEMO_SONGS[1], singer: 'Cy', front: true }, 'admin', context());
		if (front.kind !== 'state') throw new Error('expected state');
		expect(front.state.queue.map((entry) => entry.singer)).toEqual(['Cy', 'Ana', 'Ben']);
		expect(applyMessage(state, { type: 'enqueue', song, singer: 'Cy', front: true }, 'guest', context('Cy'))).toMatchObject({ kind: 'error', reason: 'not-allowed' });
		expect(parseClientMessage(JSON.stringify({ type: 'enqueue', song, singer: 'Ana', front: true }))).toMatchObject({ front: true });
		expect(parseClientMessage(JSON.stringify({ type: 'enqueue', song, singer: 'Ana', front: false }))).not.toHaveProperty('front');
		expect(parseClientMessage(JSON.stringify({ type: 'enqueue', song, singer: 'Ana', front: 'yes' }))).toBeNull();
	});

	it('ties a song to the phone that queued it, not just the name', () => {
		const queued = applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Ana' }, 'guest', context('Ana', 'phone-ana-1'));
		if (queued.kind !== 'state') throw new Error('expected state');
		const id = queued.state.queue[0].id;
		expect(applyMessage(queued.state, { type: 'remove', entryId: id }, 'guest', context('Ana', 'phone-other')).kind).toBe('error');
		expect(applyMessage(queued.state, { type: 'remove', entryId: id }, 'guest', context('Ana', 'phone-ana-1')).kind).toBe('state');
		expect(applyMessage(queued.state, { type: 'remove', entryId: id }, 'admin', context()).kind).toBe('state');
	});

	it('queues a suggestion as a duet at its key, and moves the key only for that song', () => {
		let state = emptyRoom('ABCD');
		const add = (message: Parameters<typeof applyMessage>[1]) => {
			const out = applyMessage(state, message, 'guest', context('Ana'));
			if (out.kind !== 'state') throw new Error('expected state');
			state = out.state;
		};
		add({ type: 'enqueue', song, singer: 'Ana', partners: ['Sam', 'ana'], key: -2 });
		add({ type: 'enqueue', song: DEMO_SONGS[1], singer: 'Ana' });
		expect(state.queue[0]).toMatchObject({ singer: 'Ana', partners: ['Sam'], key: -2 });
		const first = applyMessage(state, { type: 'next' }, 'admin', context());
		if (first.kind !== 'state') throw new Error('expected state');
		expect(first.state.mix.key).toBe(-2);
		const second = applyMessage(first.state, { type: 'next' }, 'admin', context());
		if (second.kind !== 'state') throw new Error('expected state');
		expect(second.state.mix.key).toBe(0);
		expect(parseClientMessage(JSON.stringify({ type: 'enqueue', song, singer: 'Ana', key: 9 }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'enqueue', song, singer: 'Ana', key: 2, partners: ['Sam'] }))).toMatchObject({ key: 2, partners: ['Sam'] });
	});

	it('plays a saved key with no setting to turn key changes off (Trevor, 2026-12-06)', () => {
		const out = applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Ana', key: -2 }, 'guest', context('Ana'));
		if (out.kind !== 'state') throw new Error('expected state');
		const next = applyMessage(out.state, { type: 'next' }, 'admin', context());
		if (next.kind !== 'state') throw new Error('expected state');
		expect(next.state.mix.key).toBe(-2);
		expect(emptyRoom('ABCD')).not.toHaveProperty('keyTempo');
	});

	it('leaves the host key alone for songs added without one', () => {
		let state = { ...emptyRoom('ABCD'), mix: { ...emptyRoom('ABCD').mix, key: 3 } };
		const out = applyMessage(state, { type: 'enqueue', song, singer: 'Ana' }, 'guest', context('Ana'));
		if (out.kind !== 'state') throw new Error('expected state');
		state = out.state;
		const next = applyMessage(state, { type: 'next' }, 'admin', context());
		if (next.kind !== 'state') throw new Error('expected state');
		expect(next.state.mix.key).toBe(3);
	});

	it('pauses, resumes and restarts the song', () => {
		const queued = applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Ana' }, 'admin', context());
		if (queued.kind !== 'state') throw new Error('expected state');
		const started = applyMessage(queued.state, { type: 'next' }, 'admin', context(undefined, undefined, 1_000));
		if (started.kind !== 'state') throw new Error('expected state');
		// The next song starts after the get ready countdown.
		expect(started.state.playback).toEqual({ startedAt: 11_000, pausedAt: null });
		const paused = applyMessage(started.state, { type: 'pause' }, 'admin', context(undefined, undefined, 15_000));
		if (paused.kind !== 'state') throw new Error('expected state');
		expect(paused.state.playback).toEqual({ startedAt: 11_000, pausedAt: 15_000 });
		const resumed = applyMessage(paused.state, { type: 'resume' }, 'admin', context(undefined, undefined, 19_000));
		if (resumed.kind !== 'state') throw new Error('expected state');
		expect(resumed.state.playback).toEqual({ startedAt: 15_000, pausedAt: null });
		const restarted = applyMessage(resumed.state, { type: 'restart' }, 'admin', context(undefined, undefined, 30_000));
		if (restarted.kind !== 'state') throw new Error('expected state');
		expect(restarted.state.playback).toEqual({ startedAt: 30_000, pausedAt: null });
		expect(applyMessage(resumed.state, { type: 'resume' }, 'admin', context()).kind).toBe('error');
	});

	it('keeps a song held for its stems paused when the host presses play', () => {
		const queued = applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Ana' }, 'admin', context());
		if (queued.kind !== 'state') throw new Error('expected state');
		const started = applyMessage(queued.state, { type: 'next' }, 'admin', context(undefined, undefined, 1_000));
		if (started.kind !== 'state') throw new Error('expected state');
		const held: RoomState = { ...started.state, playback: { startedAt: 2_000, pausedAt: 2_000, held: true } };
		expect(applyMessage(held, { type: 'resume' }, 'admin', context(undefined, undefined, 5_000))).toEqual({ kind: 'error', reason: 'nothing-paused' });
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
		expect(parseClientMessage(JSON.stringify({ type: 'display', display: { partsView: 'sides' } }))).toEqual({ type: 'display', display: { partsView: 'sides' } });
		expect(parseClientMessage(JSON.stringify({ type: 'display', display: { partsView: 'circle' } }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'display', display: { togetherLane: 'each' } }))).toEqual({ type: 'display', display: { togetherLane: 'each' } });
		expect(parseClientMessage(JSON.stringify({ type: 'display', display: { togetherLane: 'stacked' } }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'next' }))).toEqual({ type: 'next' });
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

	it('adds a group song in one step, dropping repeated and blank partners', () => {
		const result = applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Maya', partners: ['Sam', 'maya', ' ', 'sam'] }, 'admin', context());
		if (result.kind !== 'state') throw new Error('expected state');
		expect(result.state.queue[0]).toMatchObject({ singer: 'Maya', partners: ['Sam'], addedBy: 'Host' });
		const solo = applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Maya', partners: [] }, 'admin', context());
		if (solo.kind !== 'state') throw new Error('expected state');
		expect(solo.state.queue[0].partners).toBeUndefined();
	});

	it('reads partners on enqueue and drops bad ones', () => {
		const text = (partners: unknown) => JSON.stringify({ type: 'enqueue', song, singer: 'Maya', partners });
		expect(parseClientMessage(text(['Sam']))).toMatchObject({ partners: ['Sam'] });
		expect(parseClientMessage(text(['a', 'b', 'c', 'd']))).toBeNull();
		expect(parseClientMessage(text('Sam'))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'enqueue', song, singer: 'Maya' }))).not.toHaveProperty('partners');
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

describe('scoring and phone mics', () => {
	it('lets the host change scoring settings, and checks them', () => {
		const room = emptyRoom('ABCD');
		expect(room.scoring).toEqual(DEFAULT_SCORING_SETTINGS);
		expect(applyMessage(room, { type: 'scoring', scoring: { strictness: 'strict' } }, 'guest', context()).kind).toBe('error');
		const set = applyMessage(room, { type: 'scoring', scoring: { strictness: 'strict', enabled: false } }, 'admin', context());
		expect(set.kind === 'state' && set.state.scoring).toEqual({ ...DEFAULT_SCORING_SETTINGS, enabled: false, strictness: 'strict' });
		expect(parseClientMessage(JSON.stringify({ type: 'scoring', scoring: { strictness: 'harsh' } }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'scoring', scoring: { octaveFree: false } }))).toEqual({
			type: 'scoring',
			scoring: { octaveFree: false }
		});
		// Every step can be switched off (Trevor, 2026-12-03).
		expect(
			parseClientMessage(JSON.stringify({ type: 'scoring', scoring: { tune: false, phoneMics: false, timing: false, steadiness: false, bonus: false } }))
		).toEqual({ type: 'scoring', scoring: { tune: false, phoneMics: false, timing: false, steadiness: false, bonus: false } });
		expect(parseClientMessage(JSON.stringify({ type: 'scoring', scoring: { tune: 'no' } }))).toBeNull();
	});

	it('takes phones out and refuses new ones while phone mics are off', () => {
		const on = applyMessage(emptyRoom('ABCD'), { type: 'micOn' }, 'guest', context('Maya', 'abcdef123456'));
		if (on.kind !== 'state') throw new Error('expected state');
		const off = applyMessage(on.state, { type: 'scoring', scoring: { phoneMics: false } }, 'admin', context());
		if (off.kind !== 'state') throw new Error('expected state');
		expect(off.state.mics.map((m) => m.kind)).toEqual(['wired', 'wired']);
		expect(applyMessage(off.state, { type: 'micOn' }, 'guest', context('Maya', 'abcdef123456'))).toMatchObject({ kind: 'error' });
	});

	it('fills new scoring settings into a room saved before they existed', () => {
		const saved = { ...emptyRoom('ABCD'), scoring: { enabled: false, strictness: 'strict', octaveFree: true } };
		expect(upgradeRoom(saved as unknown as Parameters<typeof upgradeRoom>[0]).scoring).toEqual({ ...DEFAULT_SCORING_SETTINGS, enabled: false, strictness: 'strict' });
	});

	it("drops a removed guest's phone mic, and lets absent guests' mics make way at the cap", () => {
		let state = emptyRoom('ABCD');
		const names = Array.from({ length: MAX_PHONE_MICS }, (_, i) => `Guest ${i}`);
		names.forEach((name, i) => {
			const on = applyMessage(state, { type: 'micOn' }, 'guest', context(name, `device${String(i).padStart(6, '0')}`));
			if (on.kind !== 'state') throw new Error('expected state');
			state = on.state;
		});
		const phones = (room: RoomState) => room.mics.filter((m) => m.kind === 'phone').map((m) => m.singer);
		// Everyone is still here: no room for one more.
		const full = applyMessage(state, { type: 'micOn' }, 'guest', { ...context('Zed', 'devicezzzzzz'), present: () => [...names, 'Zed'] });
		expect(full).toMatchObject({ kind: 'error', reason: 'enough-phone-mics' });
		// Guest 0 left: their mic makes way.
		const room = applyMessage(state, { type: 'micOn' }, 'guest', { ...context('Zed', 'devicezzzzzz'), present: () => [...names.slice(1), 'Zed'] });
		expect(room.kind === 'state' && phones(room.state)).toEqual([...names.slice(1), 'Zed']);
		// The host removes Guest 1: their mic goes with them.
		const removed = applyMessage(state, { type: 'removeGuest', deviceId: 'device000001', block: false, dropSongs: false }, 'admin', context());
		expect(removed.kind === 'state' && phones(removed.state)).toEqual(names.filter((name) => name !== 'Guest 1'));
	});

	it('turns a guest phone into their mic and back, keeping its delay', () => {
		const on = applyMessage(emptyRoom('ABCD'), { type: 'micOn' }, 'guest', context('Maya', 'abcdef123456'));
		if (on.kind !== 'state') throw new Error('expected state');
		const mic = on.state.mics.find((m) => m.kind === 'phone');
		expect(mic).toMatchObject({ id: 'phone-abcdef123456', singer: 'Maya', deviceId: 'abcdef123456', delay: null });
		const measured = { ...on.state, mics: on.state.mics.map((m) => (m.kind === 'phone' ? { ...m, delay: 0.18 } : m)) };
		const again = applyMessage(measured, { type: 'micOn' }, 'guest', context('Maya', 'abcdef123456'));
		expect(again.kind === 'state' && again.state.mics.filter((m) => m.kind === 'phone')).toEqual([{ ...mic, delay: 0.18 }]);
		const off = applyMessage(measured, { type: 'micOff' }, 'guest', context('Maya', 'abcdef123456'));
		expect(off.kind === 'state' && off.state.mics.some((m) => m.kind === 'phone')).toBe(false);
		expect(applyMessage(emptyRoom('ABCD'), { type: 'micOn' }, 'guest', context(undefined, 'abcdef123456')).kind).toBe('error');
		// One mic per singer: the phone frees the wired mic Maya had.
		const wired = { ...emptyRoom('ABCD'), mics: emptyRoom('ABCD').mics.map((m, i) => (i === 0 ? { ...m, singer: 'Maya' } : m)) };
		const swapped = applyMessage(wired, { type: 'micOn' }, 'guest', context('Maya', 'abcdef123456'));
		expect(swapped.kind === 'state' && swapped.state.mics.filter((m) => m.singer === 'Maya').map((m) => m.kind)).toEqual(['phone']);
		expect(applyMessage(emptyRoom('ABCD'), { type: 'micOn' }, 'admin', context('Host', 'abcdef123456')).kind).toBe('error');
	});

	it('waits longer before the next song when the last one has a score to show', () => {
		const queued = applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song, singer: 'Ana' }, 'admin', context());
		if (queued.kind !== 'state') throw new Error('expected state');
		const twice = applyMessage(queued.state, { type: 'enqueue', song, singer: 'Ben' }, 'admin', context());
		if (twice.kind !== 'state') throw new Error('expected state');
		const first = applyMessage(twice.state, { type: 'next' }, 'admin', context(undefined, undefined, 0));
		if (first.kind !== 'state') throw new Error('expected state');
		const scored = {
			...first.state,
			scores: [{ entryId: first.state.nowPlaying!.id, title: song.title, artist: song.artist, at: 0, singers: [] }]
		};
		const second = applyMessage(scored, { type: 'next' }, 'admin', context(undefined, undefined, 100_000));
		expect(second.kind === 'state' && second.state.playback?.startedAt).toBe(120_000);
	});
});

describe('song facts settings', () => {
	it('lets the host change where facts show and hide one, but not guests', () => {
		const room = emptyRoom('ABCD');
		const message = parseClientMessage(JSON.stringify({ type: 'factSettings', facts: { strip: 'always', sources: { wikipedia: false } } }));
		if (!message) throw new Error('expected a message');
		expect(applyMessage(room, message, 'guest', context('Ana')).kind).toBe('error');
		const changed = applyMessage(room, message, 'admin', context());
		if (changed.kind !== 'state') throw new Error('expected state');
		expect(changed.state.facts.strip).toBe('always');
		expect(changed.state.facts.sources).toEqual({ musicbrainz: true, wikidata: true, wikipedia: false, stories: true });
		const hidden = applyMessage(changed.state, { type: 'hideFact', factId: 'wikipedia:abc', hidden: true }, 'admin', context());
		if (hidden.kind !== 'state') throw new Error('expected state');
		expect(hidden.state.hiddenFacts).toEqual(['wikipedia:abc']);
		expect(parseClientMessage(JSON.stringify({ type: 'hideFact', factId: 'x', hidden: 'yes' }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'factSettings', facts: { interval: 7 } }))).toBeNull();
	});

	it('gives an older saved room the default fact settings', () => {
		const upgraded = upgradeRoom({ code: 'ABCD' } as never);
		expect(upgraded.facts.strip).toBe('intro');
		expect(upgraded.hiddenFacts).toEqual([]);
	});
});

describe('key and tempo', () => {
	const ctx = (now: number) => ({ now, newId: () => 'id', deviceId: undefined });
	const playing = (): RoomState => {
		const room = emptyRoom('ABCD');
		return { ...room, nowPlaying: { id: 'e', song: { duration: 200 } as never, singer: 'Ana', addedAt: 0, round: 0 }, playback: { startedAt: 0, pausedAt: null } };
	};
	const state = (o: ReturnType<typeof applyMessage>) => {
		if (o.kind !== 'state') throw new Error(o.kind);
		return o.state;
	};

	it('slows the song without jumping', () => {
		const room = state(applyMessage(playing(), { type: 'mix', mix: { tempo: 0.9 } }, 'admin', ctx(30_000)));
		expect(room.mix.tempo).toBe(0.9);
		expect(playedSecondsAt(room.playback!, 30_000)).toBeCloseTo(30);
		expect(playedSecondsAt(room.playback!, 40_000)).toBeCloseTo(39);
	});

	it('keeps key and tempo inside their widest range', () => {
		const room = state(applyMessage(playing(), { type: 'mix', mix: { key: 9, tempo: 0.3 } }, 'admin', ctx(0)));
		expect(room.mix.key).toBe(9);
		expect(state(applyMessage(playing(), { type: 'mix', mix: { key: -12 } }, 'admin', ctx(0))).mix.key).toBe(-12);
		expect(room.mix.tempo).toBe(0.5);
		const fast = state(applyMessage(playing(), { type: 'mix', mix: { tempo: 1.8 } }, 'admin', ctx(0)));
		expect(fast.mix.tempo).toBe(1.5);
	});

	it('keeps the tempo through a pause and starts the next song at it', () => {
		let room = state(applyMessage(playing(), { type: 'mix', mix: { tempo: 0.9 } }, 'admin', ctx(0)));
		room = state(applyMessage(room, { type: 'pause' }, 'admin', ctx(10_000)));
		room = state(applyMessage(room, { type: 'resume' }, 'admin', ctx(15_000)));
		expect(room.playback!.rate).toBe(0.9);
		expect(playedSecondsAt(room.playback!, 15_000)).toBeCloseTo(9);
		room = state(applyMessage(room, { type: 'restart' }, 'admin', ctx(20_000)));
		expect(room.playback!.rate).toBe(0.9);
	});

	it('has no settings message', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'keyTempo', keyTempo: { tempo: false } }))).toBeNull();
	});
});
