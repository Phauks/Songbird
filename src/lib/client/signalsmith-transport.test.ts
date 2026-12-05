import { describe, expect, it } from 'vitest';
import { DEFAULT_KEY_TEMPO } from '#lib/core/playback/key-tempo.ts';
import type { PlayPlan } from '#lib/core/ports.ts';
import { AHEAD, keptStems, LIVE_CONFIG, SignalsmithTransport } from './signalsmith-transport.ts';
import { SETTLE, type FeedClock } from './stretch-feed.ts';
import { RESTART_FADE } from './voices.ts';

const STEMS = ['vocals', 'drums', 'bass', 'other'];

describe('keptStems', () => {
	it('keeps the drums in key', () => {
		expect(keptStems(STEMS, DEFAULT_KEY_TEMPO)).toEqual(['drums']);
	});
	it('keeps none when the host turns that off', () => {
		expect(keptStems(STEMS, { ...DEFAULT_KEY_TEMPO, keepDrums: false })).toEqual([]);
	});
});

type Change = Record<string, unknown>;

/** Records what the stretchers and the plain drums are told to do. */
function rig(now = 10) {
	const changes: Change[][] = [];
	const direct: string[] = [];
	const fades: string[] = [];
	const node = () => ({ connect() {}, disconnect() {} });
	const context = {
		currentTime: now,
		createChannelSplitter: node,
		createChannelMerger: node,
		createGain: () => ({
			...node(),
			gain: {
				cancelScheduledValues() {},
				setValueAtTime(v: number, t: number) {
					fades.push(`${v}@${t}`);
				},
				linearRampToValueAtTime(v: number, t: number) {
					fades.push(`ramp ${v}@${t}`);
				}
			}
		})
	};
	const made: { channels: number; inputs: number | undefined; configured: unknown[]; buffers: number }[] = [];
	const factory = async (_context: unknown, options: AudioWorkletNodeOptions) => {
		const info = { channels: options.outputChannelCount![0], inputs: options.numberOfInputs, configured: [] as unknown[], buffers: 0 };
		const log: Change[] = [];
		made.push(info);
		changes.push(log);
		return {
			...node(),
			async configure(c: unknown) {
				info.configured.push(c);
			},
			async addBuffers(channels: unknown[]) {
				info.buffers = channels.length;
				return 0;
			},
			async dropBuffers() {},
			async schedule(change: Change) {
				log.push(change);
			}
		};
	};
	const makeDirect = (kept: ReadonlyMap<string, unknown>) => ({
		start(when: number, from: number, plan?: PlayPlan) {
			direct.push(`start ${[...kept.keys()]} at ${when} from ${from}${plan ? ' with plan' : ''}`);
		},
		stop(when?: number) {
			direct.push(when === undefined ? `stop ${[...kept.keys()]}` : `stop ${[...kept.keys()]} at ${when}`);
		},
		setKey: () => false,
		setRate: () => false,
		songTime: () => null
	});
	const channel = new Float32Array(4);
	const buffers = new Map(
		STEMS.map((stem) => [stem, { duration: 200, numberOfChannels: 2, getChannelData: () => channel }] as const)
	);
	const outputs = new Map(STEMS.map((stem) => [stem, node()]));
	// Timers on the audio clock: `tick(t)` moves the clock to t and runs what is due.
	let timers: { at: number; run: () => void }[] = [];
	const clock: FeedClock = {
		now: () => context.currentTime,
		after(seconds, run) {
			const timer = { at: context.currentTime + seconds, run };
			timers.push(timer);
			return () => (timers = timers.filter((t) => t !== timer));
		}
	};
	const tick = (t: number) => {
		context.currentTime = t;
		for (let due = timers.find((x) => x.at <= t); due; due = timers.find((x) => x.at <= t)) {
			timers = timers.filter((x) => x !== due);
			due.run();
		}
	};
	const create = (settings = DEFAULT_KEY_TEMPO) =>
		SignalsmithTransport.create(context as never, buffers as never, outputs as never, settings, makeDirect, factory as never, clock);
	return { context, create, changes, direct, fades, made, tick };
}

/** A change as sent: no `outputTime`, which would drop the change playing now (stretch-feed.ts). */
const sent = (change: Change) => change;

describe('SignalsmithTransport', () => {
	it('loads one stretcher for every stem and one for the drums alone', async () => {
		const r = rig();
		await r.create();
		expect(r.made.map((m) => [m.channels, m.buffers])).toEqual([
			[8, 8],
			[2, 2]
		]);
	});

	it('loads only the shared stretcher when the drums may be shifted', async () => {
		const r = rig();
		await r.create({ ...DEFAULT_KEY_TEMPO, keepDrums: false });
		expect(r.made.map((m) => m.channels)).toEqual([8]);
	});

	it('spreads the stretcher work over time with the default sound', async () => {
		const r = rig();
		await r.create();
		expect(r.made[0].configured).toEqual([LIVE_CONFIG]);
		expect(LIVE_CONFIG).toEqual({ blockMs: 120, intervalMs: 30, splitComputation: true });
	});

	it('gives each stretcher an input, since signalsmith-stretch 1.3.2 stops with an error without one', async () => {
		const r = rig();
		await r.create();
		expect(r.made.every((m) => m.inputs === 1)).toBe(true);
	});

	it('uses the cheaper preset for the light engine', async () => {
		const r = rig();
		await r.create({ ...DEFAULT_KEY_TEMPO, engine: 'live-light' });
		expect(r.made[0].configured).toEqual([{ blockMs: null, preset: 'cheaper' }]);
	});

	it('shifts the key and plays the drums as they are at 1.00x, all from the same moment', async () => {
		const r = rig();
		const t = await r.create();
		t.setKey(3);
		t.start(10, 30);
		const when = 10 + AHEAD;
		const from = 30 + AHEAD;
		expect(r.changes[0]).toEqual([
			sent({ output: when, input: from, rate: 1, semitones: 3, formantCompensation: false, active: true })
		]);
		expect(r.changes[1]).toEqual([sent({ output: when + RESTART_FADE, active: false })]);
		expect(r.direct).toEqual([`stop vocals,drums,bass,other at ${when}`, `start drums at ${when} from ${from}`]);
		// The shared stretcher's drums fade out before it takes the new key.
		expect(r.fades).toContain(`1@${when - RESTART_FADE}`);
		expect(r.fades).toContain(`ramp 0@${when}`);
		expect(t.songTime()).toBeCloseTo(30);
	});

	it('stretches the drums with every other part when only the tempo changes', async () => {
		const r = rig();
		const t = await r.create();
		t.start(10, 30);
		r.changes.forEach((log) => (log.length = 0));
		r.fades.length = 0;
		t.setRate(0.8);
		const when = 10 + AHEAD;
		const at = 30 + AHEAD;
		expect(r.changes[0]).toEqual([
			sent({ output: when, input: at, rate: 0.8, semitones: 0, formantCompensation: false, active: true })
		]);
		expect(r.changes[1]).toEqual([sent({ output: when + RESTART_FADE, active: false })]);
		expect(r.direct.slice(-2)).toEqual([`stop vocals,drums,bass,other at ${when}`, `stop drums at ${when}`]);
		expect(r.fades).not.toContain(`ramp 0@${when}`);
		r.context.currentTime = when + 1;
		expect(t.songTime()).toBeCloseTo(at + 0.8);
	});

	it('stretches the drums on their own at 0 semitones when key and tempo both change', async () => {
		const r = rig();
		const t = await r.create();
		t.setKey(-2);
		t.setRate(1.2);
		t.start(10, 30);
		const when = 10 + AHEAD;
		const from = 30 + AHEAD * 1.2;
		expect(r.changes[0]).toEqual([
			sent({ output: when, input: from, rate: 1.2, semitones: -2, formantCompensation: false, active: true })
		]);
		expect(r.changes[1]).toEqual([sent({ output: when, input: from, rate: 1.2, semitones: 0, active: true })]);
		expect(r.direct).toEqual([`stop vocals,drums,bass,other at ${when}`, `stop drums at ${when}`]);
		expect(r.fades).toContain(`ramp 0@${when}`);
	});

	it('brings the drums back into the shared stretcher when the key returns to 0', async () => {
		const r = rig();
		const t = await r.create();
		t.setKey(2);
		t.setRate(1.2);
		t.start(10, 30);
		r.fades.length = 0;
		r.changes.forEach((log) => (log.length = 0));
		t.setKey(0);
		const when = 10 + AHEAD;
		expect(r.fades).toContain(`0@${when}`);
		expect(r.fades).toContain(`ramp 1@${when + RESTART_FADE}`);
		expect(r.changes[0][0]).toMatchObject({ semitones: 0, rate: 1.2, active: true });
		expect(r.changes[1]).toEqual([sent({ output: when + RESTART_FADE, active: false })]);
	});

	it('jumps over a skipped break in the middle of the crossfade, and fades a faded ending', async () => {
		const r = rig();
		const t = await r.create();
		const plan: PlayPlan = { segments: [{ from: 0, to: 20 }, { from: 40, to: 60 }], fade: 0.2, fadeOut: 2 };
		t.setKey(2);
		t.start(10.2, 10, plan);
		// First piece from 10 s at 10.2; the second piece starts 0.2 s before the first ends at 20.2.
		// Each later change goes once the one before it plays, or the worklet would drop it.
		const sentNow = () => r.changes[0].map((c) => [c.output, c.input, c.active]);
		expect(sentNow()).toEqual([[10.2, 10, true]]);
		r.tick(10.2 + SETTLE / 2);
		expect(sentNow()).toHaveLength(1);
		r.tick(10.2 + SETTLE);
		expect(sentNow()).toEqual([
			[10.2, 10, true],
			[20.1, 40.1, true]
		]);
		r.tick(20.1 + SETTLE);
		expect(sentNow()).toEqual([
			[10.2, 10, true],
			[20.1, 40.1, true],
			[40, undefined, false]
		]);
		expect(r.changes[0].every((c) => !('outputTime' in c))).toBe(true);
		expect(r.fades).toContain('1@38');
		expect(r.fades).toContain('ramp 0@40');
		expect(r.direct.at(-1)).toBe('start drums at 10.2 from 10 with plan');
		r.context.currentTime = 25;
		expect(t.songTime()).toBeCloseTo(45);
	});

	it('waits out a countdown, then starts from the top', async () => {
		const r = rig();
		const t = await r.create();
		t.setKey(-1);
		t.start(12, -2);
		expect(r.changes[0][0]).toMatchObject({ output: 14, input: 0, active: true });
		expect(r.direct.at(-1)).toBe('start drums at 14 from 0');
		expect(t.songTime()).toBeCloseTo(-4);
	});

	it('plays every stem as it is at the song key and tempo, with both stretchers off', async () => {
		const r = rig();
		const t = await r.create();
		t.start(10, 30);
		const when = 10 + AHEAD;
		const from = 30 + AHEAD;
		expect(r.direct).toEqual([`stop drums at ${when}`, `start vocals,drums,bass,other at ${when} from ${from}`]);
		expect(r.changes.map((log) => log.map((c) => c.active))).toEqual([[false], [false]]);
		expect(t.songTime()).toBeCloseTo(30);
	});

	it('hands over from the stretchers to the plain stems when the key comes back to 0', async () => {
		const r = rig();
		const t = await r.create();
		t.setKey(2);
		t.start(10, 30);
		r.direct.length = 0;
		r.changes.forEach((log) => (log.length = 0));
		r.fades.length = 0;
		t.setKey(0);
		const when = 10 + AHEAD;
		const at = 30 + AHEAD;
		expect(r.direct).toEqual([`stop drums at ${when}`, `start vocals,drums,bass,other at ${when} from ${at}`]);
		expect(r.changes[0]).toEqual([sent({ output: when + RESTART_FADE, active: false })]);
		expect(r.fades).toContain(`ramp 0@${when + RESTART_FADE}`);
	});

	it('drops the changes still waiting when the song is started again', async () => {
		const r = rig();
		const t = await r.create();
		const plan: PlayPlan = { segments: [{ from: 0, to: 20 }, { from: 40, to: 60 }], fade: 0.2 };
		t.setKey(2);
		t.start(10.2, 10, plan);
		t.setKey(3);
		r.tick(30);
		// The first start's jump and stop never go: the second start (the same song point, new key)
		// replaced them with its own.
		expect(r.changes[0].map((c) => [c.semitones, c.input])).toEqual([
			[2, 10],
			[3, 10],
			[3, 40.1],
			[undefined, undefined]
		]);
	});

	it('goes quiet on stop and reports no song time', async () => {
		const r = rig();
		const t = await r.create();
		t.start(10, 0);
		t.stop();
		expect(r.changes[0].at(-1)).toEqual({ active: false });
		expect(r.direct.slice(-2)).toEqual(['stop drums', 'stop vocals,drums,bass,other']);
		expect(t.songTime()).toBeNull();
	});
});
