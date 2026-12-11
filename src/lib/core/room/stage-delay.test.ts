import { describe, expect, it } from 'vitest';
import { handleSocketText } from './hub.ts';
import { emptyRoom, largestStageDelay, MAX_STAGE_DELAY, parseStageDelay, stageDelayDue, STAGE_DELAY_EVERY_MS, stageHoldBack, steadyStageDelay, upgradeRoom } from './queue.ts';

const context = { now: 0, newId: () => 'x', listeners: 0 };
const send = (role: 'stage' | 'admin' | 'guest', body: unknown, state = emptyRoom('ABCD')) =>
	handleSocketText(state, JSON.stringify(body), { role }, context);

describe('Soundstage delay', () => {
	it('is kept by the room when the Soundstage sends it, in hundredths', () => {
		const result = send('stage', { type: 'stageDelay', seconds: 0.1234 });
		expect(result.state?.stageDelay).toBe(0.12);
		expect(result.broadcast[0]).toMatchObject({ type: 'state' });
	});

	it('sends nothing to the screens when it did not change', () => {
		const state = { ...emptyRoom('ABCD'), stageDelay: 0.12 };
		const result = send('stage', { type: 'stageDelay', seconds: 0.12 }, state);
		expect(result.state).toBeUndefined();
		expect(result.broadcast).toEqual([]);
	});

	it('comes from a Soundstage or a host screen that plays the song, never a phone', () => {
		expect(send('admin', { type: 'stageDelay', seconds: 0.1 }).state?.stageDelay).toBe(0.1);
		expect(send('guest', { type: 'stageDelay', seconds: 0.1 }).reply).toMatchObject({ type: 'error', reason: 'not-allowed' });
	});

	it('is all a Soundstage may change: it cannot skip or stop a song', () => {
		expect(send('stage', { type: 'next' }).reply).toMatchObject({ type: 'error', reason: 'not-allowed' });
		expect(send('stage', { type: 'stop' }).reply).toMatchObject({ type: 'error', reason: 'not-allowed' });
	});

	it('stays between 0 and the most the Soundstage believes', () => {
		expect(parseStageDelay(-1)).toBe(0);
		expect(parseStageDelay(9)).toBe(MAX_STAGE_DELAY);
		expect(parseStageDelay('0.1')).toBeNull();
		expect(parseStageDelay(Number.NaN)).toBeNull();
		expect(send('stage', { type: 'stageDelay', seconds: 'x' }).reply).toMatchObject({ type: 'error', reason: 'not-understood' });
	});

	it('starts at 0 and is read back from a saved room', () => {
		expect(emptyRoom('ABCD').stageDelay).toBe(0);
		expect(upgradeRoom({ code: 'ABCD' }).stageDelay).toBe(0);
		expect(upgradeRoom({ code: 'ABCD', stageDelay: 0.3 }).stageDelay).toBe(0.3);
		expect(upgradeRoom({ code: 'ABCD', stageDelay: 'x' as never }).stageDelay).toBe(0);
	});

	it('is sent first, then when it moved a step, at most every two seconds', () => {
		expect(stageDelayDue(0.01, null, 0, -Infinity, 0)).toBe(true);
		expect(stageDelayDue(0.05, 0, 0.05, -Infinity, 0)).toBe(true);
		expect(stageDelayDue(0.06, 0.05, 0.05, -Infinity, 0)).toBe(false);
		expect(stageDelayDue(0.05, null, 0, 1000, 1000 + STAGE_DELAY_EVERY_MS - 1)).toBe(false);
		expect(stageDelayDue(0.05, null, 0, 1000, 1000 + STAGE_DELAY_EVERY_MS)).toBe(true);
	});

	it('is sent again when the room keeps less than this Soundstage, not when another Soundstage is slower', () => {
		expect(stageDelayDue(0.1, 0.1, 0, -Infinity, 0)).toBe(true);
		expect(stageDelayDue(0.1, 0.1, 0.3, -Infinity, 0)).toBe(false);
	});

	it('lines several Soundstages up on the slowest', () => {
		expect(largestStageDelay([])).toBe(0);
		expect(largestStageDelay([0.04, 0.25, 0.1])).toBe(0.25);
		expect(largestStageDelay([9])).toBe(MAX_STAGE_DELAY);
		expect(stageHoldBack(0.25, 0.04)).toBe(0.21);
		expect(stageHoldBack(0.25, 0.25)).toBe(0);
		// A Soundstage slower than the room knows yet holds nothing back.
		expect(stageHoldBack(0.1, 0.3)).toBe(0);
	});
});

describe('steadyStageDelay', () => {
	it('takes the middle reading, so one that comes and goes does not count', () => {
		expect(steadyStageDelay([0.04, 0.09, 0.05, 0.041, 0.06])).toBe(0.05);
		expect(steadyStageDelay([0.04, 0.08])).toBeCloseTo(0.06);
		expect(steadyStageDelay([])).toBe(0);
		expect(steadyStageDelay([Number.NaN, 0.03])).toBe(0.03);
	});

	it('moves no song on a lone device whose readings wobble', () => {
		// The room keeps the steady value this device sent; holding back from it is 0 however the readings move.
		const sent = parseStageDelay(steadyStageDelay([0.05, 0.09, 0.06, 0.05, 0.07]))!;
		expect(stageHoldBack(sent, sent)).toBe(0);
	});
});
