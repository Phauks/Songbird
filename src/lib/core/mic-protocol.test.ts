import { describe, expect, it } from 'vitest';
import { delayFromReport, framesToMessage, parseMicMessage, songFrames } from './mic-protocol.ts';
import { planBeeps } from './mic-sync.ts';

describe('mic messages', () => {
	it('round-trips detector frames through a message onto the song', () => {
		const frames = Array.from({ length: 10 }, (_, i) => ({
			time: 2 + i * 0.01,
			midi: i === 3 ? null : 60.25,
			clarity: i === 5 ? 0.2 : 0.9,
			level: 0.1
		}));
		// Device clock + 1000 s = server clock.
		const msg = framesToMessage('mic1', frames, (s) => (s + 1000) * 1000)!;
		expect(msg.t0).toBe(1002000);
		expect(msg.hop).toBeCloseTo(10);
		expect(msg.cents[0]).toBe(6025);
		expect(msg.cents[3]).toBe(0);
		expect(msg.cents[5]).toBe(0); // unclear frames are sent as silence

		const parsed = parseMicMessage(JSON.parse(JSON.stringify(msg)));
		expect(parsed).toEqual(msg);

		// The song started at server 1001.5 s; this mic hears the stage 0.2 s late.
		const song = songFrames(msg as never, { startedAt: 1001500, pausedAt: null }, 0.2);
		expect(song[0].t).toBeCloseTo(0.3);
		expect(song[0].midi).toBeCloseTo(60.25);
		expect(song[3].midi).toBeNull();
	});

	it('drops frames from before the song and while paused', () => {
		const msg = { type: 'pitchFrames' as const, micId: 'p', t0: 1000, hop: 10, cents: [6000, 6000, 6000, 6000] };
		expect(songFrames(msg, { startedAt: 1015, pausedAt: null }, 0).length).toBe(2);
		expect(songFrames(msg, { startedAt: 0, pausedAt: 1020 }, 0).length).toBe(2);
	});

	it('places frames in original song time after a skipped intro', () => {
		const msg = { type: 'pitchFrames' as const, micId: 'p', t0: 1000, hop: 1000, cents: [6000, 6000] };
		const plan = { segments: [{ from: 20, to: 100 }], fade: 0 };
		const frames = songFrames(msg, { startedAt: 0, pausedAt: null, plan }, 0);
		expect(frames.map((f) => f.t)).toEqual([21, 22]);
	});

	it('refuses malformed messages', () => {
		const good = { type: 'pitchFrames', micId: 'mic1', t0: 1, hop: 10, cents: [6000] };
		expect(parseMicMessage(good)).not.toBeNull();
		expect(parseMicMessage({ ...good, micId: '../x' })).toBeNull();
		expect(parseMicMessage({ ...good, cents: [] })).toBeNull();
		expect(parseMicMessage({ ...good, cents: Array(101).fill(6000) })).toBeNull();
		expect(parseMicMessage({ ...good, cents: [60.5] })).toBeNull();
		expect(parseMicMessage({ ...good, hop: 0 })).toBeNull();
		expect(parseMicMessage({ type: 'delayHeard', micId: 'mic1', heard: ['x'] })).toBeNull();
		expect(parseMicMessage({ type: 'other', micId: 'mic1' })).toBeNull();
	});

	it('turns a delay report into a delay', () => {
		const plan = planBeeps(50);
		const r = delayFromReport(plan, { type: 'delayHeard', micId: 'mic1', heard: plan.times.map((t) => t + 0.1) });
		expect(r.delay).toBeCloseTo(0.1);
	});
});

describe('songFrames at a tempo change', () => {
	it('places sung frames on the song clock, stepping back by the mic delay in real time', async () => {
		const { songFrames } = await import('./mic-protocol.ts');
		const message = { type: 'pitchFrames' as const, micId: 'm', t0: 20_000, hop: 10, cents: [6000] };
		const [frame] = songFrames(message, { startedAt: 0, pausedAt: null, rate: 0.5 }, 0.2);
		expect(frame.t).toBeCloseTo(9.9);
		const [plain] = songFrames(message, { startedAt: 0, pausedAt: null }, 0.2);
		expect(plain.t).toBeCloseTo(19.8);
	});
});
