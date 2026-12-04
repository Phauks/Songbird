import { describe, expect, it } from 'vitest';
import { afterRelayTry, chooseSavedRoom, newRelayWatch, relayStep, resumeAfterCrash } from './recovery.ts';
import { emptyRoom, type QueueEntry, type RoomState } from '../room/queue.ts';

const parse = (text: string): RoomState | null => {
	const data = JSON.parse(text);
	return typeof data?.code === 'string' ? emptyRoom(data.code) : null;
};

const entry: QueueEntry = {
	id: 'e1',
	song: { id: 's1', title: 'Valerie', artist: 'Amy Winehouse', duration: 233, colors: ['#000000', '#ffffff'] },
	singer: 'Sam',
	round: 0,
	addedAt: 0
};

describe('choosing the saved room', () => {
	it('uses the saved room when it reads', () => {
		const loaded = chooseSavedRoom({ main: '{"code":"KMBT"}', backup: '{"code":"WXYZ"}', uncleanExit: false }, parse);
		expect(loaded).toMatchObject({ from: 'main', damaged: false, uncleanExit: false });
		expect(loaded.state?.code).toBe('KMBT');
	});

	it('falls back to the copy before the last save when the room file is damaged', () => {
		const loaded = chooseSavedRoom({ main: '{"code":"KM', backup: '{"code":"WXYZ"}', uncleanExit: true }, parse);
		expect(loaded).toMatchObject({ from: 'backup', damaged: true, uncleanExit: true });
		expect(loaded.state?.code).toBe('WXYZ');
	});

	it('uses the backup without calling it damaged when a crash hit between renames', () => {
		const loaded = chooseSavedRoom({ main: null, backup: '{"code":"WXYZ"}', uncleanExit: true }, parse);
		expect(loaded).toMatchObject({ from: 'backup', damaged: false });
	});

	it('starts fresh when nothing reads, and says so if something was there', () => {
		expect(chooseSavedRoom({ main: null, backup: null, uncleanExit: false }, parse)).toMatchObject({ from: 'fresh', damaged: false });
		expect(chooseSavedRoom({ main: 'x', backup: '{}', uncleanExit: false }, parse)).toMatchObject({ from: 'fresh', damaged: true });
	});
});

describe('resuming after a crash', () => {
	it('pauses the song on stage at its start and keeps the rest', () => {
		const room: RoomState = {
			...emptyRoom('KMBT'),
			nowPlaying: entry,
			playback: { startedAt: 1_000, pausedAt: null },
			queue: [{ ...entry, id: 'e2' }]
		};
		const resumed = resumeAfterCrash(room, 50_000);
		expect(resumed.playback).toEqual({ startedAt: 50_000, pausedAt: 50_000 });
		expect(resumed.nowPlaying).toBe(entry);
		expect(resumed.queue).toBe(room.queue);
		expect(resumed.mix).toBe(room.mix);
	});

	it('clears stray playback when nothing is on stage', () => {
		const room: RoomState = { ...emptyRoom('KMBT'), playback: { startedAt: 1, pausedAt: null } };
		expect(resumeAfterCrash(room, 5).playback).toBeNull();
		const idle = emptyRoom('KMBT');
		expect(resumeAfterCrash(idle, 5)).toBe(idle);
	});
});

describe('keeping the room open through the relay', () => {
	const A = 'https://songbird.example.com/join/KXPTRM';
	const B = 'https://songbird.example.com/join/QWERTY';

	it('connects again only while down and once the wait has passed', () => {
		const watch = newRelayWatch(A);
		expect(relayStep(watch, null, 0)).toBe('reopen');
		expect(relayStep(watch, A, 0)).toBe('none');
		expect(relayStep({ ...watch, nextTryAt: 10 }, null, 5)).toBe('none');
	});

	it('says the address changed when the relay gives a new code', () => {
		const watch = newRelayWatch(A);
		expect(afterRelayTry(watch, { publicUrl: B }, 0)).toMatchObject({ tell: 'relay-changed', watch: { lastUrl: B, failures: 0 } });
		expect(afterRelayTry(watch, { publicUrl: A }, 0).tell).toBe('tool-restarted');
		expect(afterRelayTry(newRelayWatch(), { publicUrl: A }, 0).tell).toBe('tool-restarted');
	});

	it('waits longer after each failure and tells the host on the second', () => {
		let watch = newRelayWatch(A);
		const tells: (string | null)[] = [];
		const waits: number[] = [];
		for (let index = 0; index < 5; index++) {
			const next = afterRelayTry(watch, { error: new Error('offline') }, 1000);
			tells.push(next.tell);
			waits.push(next.watch.nextTryAt - 1000);
			watch = next.watch;
		}
		expect(tells).toEqual([null, 'relay-failed', null, null, null]);
		expect(waits).toEqual([5_000, 15_000, 45_000, 120_000, 120_000]);
	});
});
