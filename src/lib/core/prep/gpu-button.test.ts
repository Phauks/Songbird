import { describe, expect, it } from 'vitest';
import { waiting, type SongPrep } from './prep.ts';
import { gpuButton, speedVs3060, SWITCH_WINDOW_MS } from './gpu-button.ts';
import type { RentedGpuStatus } from './rented-gpu.ts';
import type { RentalStatus } from './rental-log.ts';

type Status = Parameters<typeof gpuButton>[0];
const base: Status = { keySaved: true, phase: 'none' };
const prep = (step: SongPrep['step']): SongPrep => ({ ...waiting('a', 0), step });
const rental = (since: number, index = 3, percent?: number): RentalStatus => ({
	since,
	now: since,
	machines: [{ id: 'm', gpu: 'RTX 4070', place: 'US', dollarsPerHour: 0.1, startedAt: since, stage: 'bundle', index, ...(percent === undefined ? {} : { percent }) }],
	usualSeconds: null,
	cost: 0,
	events: []
});
const account = (balance: number): RentedGpuStatus['account'] => ({ email: 'a@b.c', balance, canDeleteKey: true, checkedAt: 0 }) as RentedGpuStatus['account'];

describe("the top bar's GPU button", () => {
	it('asks to sign in when there is no working key', () => {
		expect(gpuButton({ ...base, keySaved: false }, [], 0).state).toBe('sign-in');
		expect(gpuButton({ ...base, problem: { code: 'key-refused', at: 0 } }, [], 0).state).toBe('sign-in');
	});

	it('is off with nothing rented, and shows a problem when none can be had', () => {
		expect(gpuButton(base, [], 0).state).toBe('off');
		expect(gpuButton({ ...base, problem: { code: 'no-offer', at: 0 } }, [], 0).state).toBe('problem');
		expect(gpuButton({ ...base, phase: 'failed' }, [], 0).state).toBe('problem');
	});

	it('shows the start-up, filling with the machine closest to ready', () => {
		const starting = gpuButton({ ...base, phase: 'starting', rental: rental(1000, 3, 50) }, [], 5000);
		expect(starting.state).toBe('starting');
		// Stage 3 of 6, half its download: (2 + 0.5) / 5.
		expect(starting.startShare).toBeCloseTo(0.5);
	});

	it('calls a start right after a failed machine a switch', () => {
		const lastStop = { reason: 'failed' as const, at: 10_000 };
		expect(gpuButton({ ...base, phase: 'starting', lastStop, rental: rental(12_000) }, [], 13_000).state).toBe('switching');
		expect(gpuButton({ ...base, phase: 'starting', lastStop, rental: rental(10_000 + SWITCH_WINDOW_MS + 1) }, [], 0).state).toBe('starting');
		expect(gpuButton({ ...base, lastStop, problem: { code: 'unreachable', at: 10_000 } }, [], 11_000).state).toBe('switching');
		expect(gpuButton({ ...base, lastStop: { reason: 'idle', at: 10_000 }, phase: 'starting', rental: rental(12_000) }, [], 13_000).state).toBe('starting');
	});

	it('counts the songs being prepared while the machine works', () => {
		const working = gpuButton({ ...base, phase: 'ready' }, [prep('separating'), prep('files'), prep('ready'), prep('waiting'), undefined], 0);
		expect(working).toMatchObject({ state: 'working', songs: 2 });
		expect(gpuButton({ ...base, phase: 'ready' }, [prep('ready')], 0).state).toBe('ready');
	});

	it('adds the credit left when it runs low, in any state', () => {
		expect(gpuButton({ ...base, phase: 'ready', account: account(0.84) }, [], 0).lowCredit).toBe(0.84);
		expect(gpuButton({ ...base, phase: 'ready', account: account(2.87) }, [], 0).lowCredit).toBeNull();
		expect(gpuButton({ ...base, keySaved: true }, [], 0).lowCredit).toBeNull();
	});
});

describe('card speed', () => {
	it('reads the speed against a 3060 from the worker profile', () => {
		expect(speedVs3060('RTX 3060')).toBe(1);
		expect(speedVs3060('Not a card')).toBeNull();
		expect(speedVs3060(undefined)).toBeNull();
	});
});
