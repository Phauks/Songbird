import { describe, expect, it } from 'vitest';
import { pausePlayback, resumePlayback, TAP_WINDOW_MS, tapShown, tapTime } from './pause.ts';
import { emptyRoom } from '../room/queue.ts';
import { parseClientMessage } from '../room/protocol.ts';
import { applyMessage } from '../room/room.ts';
import { songSecondsAt } from '../room/queue.ts';
import { DEMO_SONGS } from '../songs/songs.ts';

describe('tapTime', () => {
	it('takes the moment of the tap, as far back as the window and never later than now', () => {
		expect(tapTime(9_900, 10_000)).toBe(9_900);
		expect(tapTime(10_000 - TAP_WINDOW_MS - 500, 10_000)).toBe(10_000 - TAP_WINDOW_MS);
		expect(tapTime(10_400, 10_000)).toBe(10_000);
		expect(tapTime(undefined, 10_000)).toBe(10_000);
		expect(tapTime(Number.NaN, 10_000)).toBe(10_000);
	});
});

describe('pausePlayback and resumePlayback', () => {
	it('pause at a time, and carry on from the same song point', () => {
		const paused = pausePlayback({ startedAt: 1_000, pausedAt: null }, 5_000);
		expect(paused).toEqual({ startedAt: 1_000, pausedAt: 5_000 });
		expect(resumePlayback(paused, 9_000)).toEqual({ startedAt: 5_000, pausedAt: null });
	});

	it('refuse when there is nothing to pause or resume', () => {
		expect(pausePlayback(null, 5_000)).toBeNull();
		expect(pausePlayback({ startedAt: 1_000, pausedAt: 2_000 }, 5_000)).toBeNull();
		expect(resumePlayback({ startedAt: 1_000, pausedAt: null }, 5_000)).toBeNull();
	});

	it('never resume from before the pause', () => {
		expect(resumePlayback({ startedAt: 1_000, pausedAt: 5_000 }, 4_000)).toEqual({ startedAt: 1_000, pausedAt: null });
	});
});

describe('tapShown', () => {
	it('is true once the room shows the pause or play, or nothing plays', () => {
		expect(tapShown({ startedAt: 0, pausedAt: 10 }, true)).toBe(true);
		expect(tapShown({ startedAt: 0, pausedAt: null }, true)).toBe(false);
		expect(tapShown({ startedAt: 0, pausedAt: null }, false)).toBe(true);
		expect(tapShown(null, false)).toBe(true);
	});
});

describe('the room and the tap time', () => {
	const context = (now: number) => ({ now, newId: () => 'id1', deviceId: 'host', playable: () => true }) as never;
	const playing = () => {
		const queued = applyMessage(emptyRoom('ABCD'), { type: 'enqueue', song: DEMO_SONGS[0], singer: 'Ana' }, 'admin', context(0));
		if (queued.kind !== 'state') throw new Error('expected state');
		const started = applyMessage(queued.state, { type: 'next' }, 'admin', context(1_000));
		if (started.kind !== 'state') throw new Error('expected state');
		return started.state;
	};

	it('pauses and resumes at the moment of the tap, so the tapping device and the room agree', () => {
		const state = playing();
		const startedAt = state.playback!.startedAt;
		const paused = applyMessage(state, { type: 'pause', at: startedAt + 4_900 }, 'admin', context(startedAt + 5_000));
		if (paused.kind !== 'state') throw new Error('expected state');
		expect(paused.state.playback?.pausedAt).toBe(startedAt + 4_900);
		const resumed = applyMessage(paused.state, { type: 'resume', at: startedAt + 8_900 }, 'admin', context(startedAt + 9_000));
		if (resumed.kind !== 'state') throw new Error('expected state');
		// 4.9 s played, then 0.1 s more since the tap.
		expect(songSecondsAt(resumed.state, startedAt + 9_000)).toBeCloseTo(5);
	});

	it('reads the tap time from a message, and ignores one that is not a number', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'pause', at: 123 }))).toEqual({ type: 'pause', at: 123 });
		expect(parseClientMessage(JSON.stringify({ type: 'resume', at: 'soon' }))).toEqual({ type: 'resume' });
		expect(parseClientMessage(JSON.stringify({ type: 'resume' }))).toEqual({ type: 'resume' });
	});
});
