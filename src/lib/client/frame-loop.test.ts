import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Frames the test runs by hand: each `tick` runs the callbacks waiting for the next frame. */
let waiting = new Map<number, FrameRequestCallback>();
let next = 1;
let now = 0;
function tick(gap = 1000 / 60) {
	now += gap;
	const callbacks = [...waiting.values()];
	waiting = new Map();
	for (const callback of callbacks) callback(now);
}

beforeEach(() => {
	vi.resetModules();
	waiting = new Map();
	now = 0;
	vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
		waiting.set(next, callback);
		return next++;
	});
	vi.stubGlobal('cancelAnimationFrame', (id: number) => waiting.delete(id));
	vi.stubGlobal('reportError', vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

describe('frame loop', () => {
	it('runs every read before any write, in one frame callback', async () => {
		const { everyFrame } = await import('./frame-loop.ts');
		const order: string[] = [];
		const stopA = everyFrame({ read: () => order.push('read a'), write: () => order.push('write a') });
		const stopB = everyFrame({ read: () => order.push('read b'), write: () => order.push('write b') });
		expect(waiting.size).toBe(1);
		tick();
		expect(order).toEqual(['read a', 'read b', 'write a', 'write b']);
		stopA();
		stopB();
		expect(waiting.size).toBe(0);
	});

	it('runs a job with a wait only that often', async () => {
		const { everyFrame } = await import('./frame-loop.ts');
		let runs = 0;
		const stop = everyFrame(() => runs++, { every: 100 });
		for (let i = 0; i < 30; i++) tick();
		expect(runs).toBe(5);
		stop();
	});

	it('holds extra work while frames run behind, and keeps work that keeps the song in step', async () => {
		const { everyFrame } = await import('./frame-loop.ts');
		let extra = 0;
		let song = 0;
		const stopExtra = everyFrame(() => extra++, { extra: true });
		const stopSong = everyFrame(() => song++);
		for (let i = 0; i < 10; i++) tick();
		await Promise.resolve();
		expect([extra, song]).toEqual([10, 10]);
		for (let i = 0; i < 3; i++) tick(1000 / 30);
		expect(song).toBe(13);
		expect(extra).toBeLessThan(13);
		stopExtra();
		stopSong();
	});

	it('keeps running the other jobs when one fails', async () => {
		const { everyFrame } = await import('./frame-loop.ts');
		let ran = 0;
		const stopBad = everyFrame(() => {
			throw new Error('broken');
		});
		const stopGood = everyFrame(() => ran++);
		tick();
		tick();
		expect(ran).toBe(2);
		expect(reportError).toHaveBeenCalledTimes(2);
		stopBad();
		stopGood();
	});

	it('runs a next-frame job once', async () => {
		const { nextFrame } = await import('./frame-loop.ts');
		let runs = 0;
		nextFrame(() => runs++);
		tick();
		tick();
		expect(runs).toBe(1);
		expect(waiting.size).toBe(0);
	});
});
