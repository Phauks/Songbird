import { describe, expect, it } from 'vitest';
import { connectionResult, gpuResult, LOW_CREDIT_DOLLARS, micLevel, readyCount, SLOW_CONNECTION_MS } from './ready.ts';

describe('Ready to host?', () => {
	it('counts the parts that are ready', () => {
		expect(readyCount({ sound: 'ready', mic: 'waiting', connection: 'ready', gpu: 'not-set-up' })).toBe(2);
	});

	it('takes the best round trip to the room', () => {
		expect(connectionResult([120.4, null, 48.2])).toEqual({ state: 'ready', ms: 48, slow: false });
		expect(connectionResult([SLOW_CONNECTION_MS + 10])).toMatchObject({ slow: true });
		expect(connectionResult([null, null])).toEqual({ state: 'problem' });
	});

	it('reads the rented GPU account', () => {
		const signedIn = { keySaved: true, account: { balance: 2.95, canDeleteKey: true, checkedAt: 0 } };
		expect(gpuResult(signedIn, 5)).toEqual({ state: 'ready', reason: 'ready', credit: 2.95 });
		expect(gpuResult({ keySaved: false }, null)).toEqual({ state: 'not-set-up', reason: 'not-signed-in' });
		expect(gpuResult({ ...signedIn, problem: { code: 'key-refused', at: 0 } }, null)).toMatchObject({ state: 'problem', reason: 'key-refused' });
		expect(gpuResult(signedIn, 0)).toMatchObject({ state: 'problem', reason: 'no-machines' });
		expect(gpuResult(signedIn, null)).toMatchObject({ state: 'problem', reason: 'no-answer' });
		expect(gpuResult(null, null)).toEqual({ state: 'problem', reason: 'no-answer' });
		const low = { keySaved: true, account: { balance: LOW_CREDIT_DOLLARS / 2, canDeleteKey: true, checkedAt: 0 } };
		expect(gpuResult(low, 3)).toEqual({ state: 'problem', reason: 'low-credit', credit: LOW_CREDIT_DOLLARS / 2 });
		expect(gpuResult({ keySaved: true }, 3)).toEqual({ state: 'ready', reason: 'ready' });
	});

	it('turns mic samples into a level from 0 to 1', () => {
		expect(micLevel(new Float32Array(128))).toBe(0);
		expect(micLevel(new Float32Array())).toBe(0);
		expect(micLevel(new Float32Array(128).fill(1))).toBe(1);
		expect(micLevel(new Float32Array(128).fill(0.001))).toBeCloseTo(0, 5);
		expect(micLevel(new Float32Array(128).fill(0.1))).toBeCloseTo(2 / 3, 5);
	});
});
