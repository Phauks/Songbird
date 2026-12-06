import { describe, expect, it } from 'vitest';
import { handleSocketText } from './hub.ts';
import { emptyRoom, MAX_STAGE_DELAY, parseStageDelay, stageDelayDue, STAGE_DELAY_EVERY_MS, upgradeRoom } from './queue.ts';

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

	it('comes only from the Soundstage', () => {
		expect(send('admin', { type: 'stageDelay', seconds: 0.1 }).reply).toMatchObject({ type: 'error', reason: 'not-allowed' });
		expect(send('guest', { type: 'stageDelay', seconds: 0.1 }).reply).toMatchObject({ type: 'error', reason: 'not-allowed' });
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

	it('is sent when it moved a step from the room value, at most every two seconds', () => {
		expect(stageDelayDue(0.05, 0, -Infinity, 0)).toBe(true);
		expect(stageDelayDue(0.01, 0, -Infinity, 0)).toBe(false);
		expect(stageDelayDue(0.05, 0, 1000, 1000 + STAGE_DELAY_EVERY_MS - 1)).toBe(false);
		expect(stageDelayDue(0.05, 0, 1000, 1000 + STAGE_DELAY_EVERY_MS)).toBe(true);
	});
});
