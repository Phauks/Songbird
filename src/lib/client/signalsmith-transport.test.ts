import { describe, expect, it } from 'vitest';
import type { PlayPlan } from '#lib/core/ports.ts';
import { AHEAD, keptStems, LIVE_CONFIG, SignalsmithTransport, stretcherSpecs } from './signalsmith-transport.ts';
import { RESTART_FADE } from '#lib/core/playback/voices.ts';
import { AHEAD_SECONDS, BEHIND_SECONDS } from './song-engine.ts';

const STEMS = ['vocals', 'drums', 'bass', 'other'];

describe('keptStems', () => {
	it('keeps the drums in key', () => {
		expect(keptStems(STEMS)).toEqual(['drums']);
		expect(keptStems(['vocals', 'other'])).toEqual([]);
	});
});

type Change = Record<string, unknown>;

/** Records what the engine's stretchers and the plain stems are told to do. */
function rig(now = 10, stretchFailure: string | null = null) {
	/** Every change sent to each stretcher (shared, then keeper), in order. */
	const changes: Change[][] = [[], []];
	/** Each schedule call, per stretcher. */
	const calls: Change[][][] = [[], []];
	const direct: string[] = [];
	const fades: string[] = [];
	const context = { currentTime: now, sampleRate: 48000 };
	const ramp = () => ({
		cancelScheduledValues() {},
		setValueAtTime(v: number, t: number) {
			fades.push(`${v}@${t}`);
		},
		linearRampToValueAtTime(v: number, t: number) {
			fades.push(`ramp ${v}@${t}`);
		}
	});
	const engine = {
		context,
		stems: STEMS,
		length: 200 * 48000,
		stretchFailure,
		onStretchFailure: null as unknown,
		follower: null as unknown,
		stretcher: (name: string) => {
			const i = name === 'shared' ? 0 : 1;
			return {
				schedule(list: Change[]) {
					changes[i].push(...list);
					calls[i].push(list);
				},
				fade: ramp(),
				gate: ramp()
			};
		}
	};
	const makeDirect = (kept: string[]) => ({
		start(when: number, from: number, plan?: PlayPlan, joining?: boolean) {
			direct.push(`start ${kept} at ${when} from ${from}${plan ? ' with plan' : ''}${joining ? ' joining' : ''}`);
		},
		stop(when?: number) {
			direct.push(when === undefined ? `stop ${kept}` : `stop ${kept} at ${when}`);
		},
		setKey: () => false,
		setRate: () => false,
		songTime: () => null
	});
	const create = async () => SignalsmithTransport.create(engine as never, makeDirect);
	return { context, create, changes, calls, direct, fades, engine };
}

/** A change as sent. */
const sent = (change: Change) => change;

describe('stretcherSpecs', () => {
	it('gives the engine one stretcher for every stem and one for the drums alone, with the work spread over time', () => {
		expect(stretcherSpecs(STEMS)).toEqual([
			{ name: 'shared', stems: STEMS, gated: ['drums'], config: LIVE_CONFIG },
			{ name: 'keeper', stems: ['drums'], gated: [], config: LIVE_CONFIG }
		]);
		expect(stretcherSpecs(['vocals', 'other'])).toHaveLength(1);
		expect(LIVE_CONFIG).toEqual({ blockMs: 120, intervalMs: 30, splitComputation: true });
	});
});

describe('SignalsmithTransport', () => {
	it('plays the song as it is when the stretchers would not load', async () => {
		const r = rig(10, 'no WebAssembly');
		const t = await r.create();
		t.setKey(2);
		t.start(10, 30);
		expect(t.failure).toBe('no WebAssembly');
		expect(r.direct.at(-1)).toBe('start vocals,drums,bass,other at 10 from 30');
	});

	it('goes back to the song as it is if the stretchers fail once they are asked to play', async () => {
		const r = rig();
		const t = await r.create();
		t.setKey(2);
		t.start(10, 30);
		r.context.currentTime = 11;
		r.engine.stretchFailure = 'no WebAssembly' as never;
		(r.engine.onStretchFailure as unknown as () => void)();
		expect(r.direct.at(-1)).toMatch(/^start vocals,drums,bass,other at 11 from 31/);
	});

	it('tells the engine what to keep decoded while it stretches, and where it is', async () => {
		const r = rig();
		const t = await r.create();
		const follower = r.engine.follower as { ranges(): [number, number][]; songTime(): number | null };
		t.start(10, 30);
		// At the song's own key and tempo the plain stems ask for what they need.
		expect(follower.ranges()).toEqual([]);
		expect(follower.songTime()).toBeNull();
		t.setRate(1.5);
		r.context.currentTime = 11;
		expect(follower.songTime()).toBeCloseTo(30 + AHEAD + (11 - 10 - AHEAD) * 1.5);
		const [[from, to]] = follower.ranges();
		expect(from / 48000).toBeCloseTo(follower.songTime()! - BEHIND_SECONDS);
		expect(to / 48000).toBeCloseTo(follower.songTime()! + AHEAD_SECONDS);
		t.dispose();
		expect(r.engine.follower).toBeNull();
	});

	it('shifts the key and plays the drums as they are at 1.00x, all from the same moment', async () => {
		const r = rig();
		const t = await r.create();
		t.setKey(3);
		t.start(10, 30);
		const when = 10 + AHEAD;
		const from = 30 + AHEAD;
		expect(r.changes[0]).toEqual([
			sent({ output: when, input: from, rate: 1, semitones: 3, active: true })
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
			sent({ output: when, input: at, rate: 0.8, semitones: 0, active: true })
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
			sent({ output: when, input: from, rate: 1.2, semitones: -2, active: true })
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
		// The engine keeps the whole list, so it goes at once.
		const sentNow = () => r.changes[0].map((c) => [c.output, c.input, c.active]);
		expect(r.calls[0]).toHaveLength(1);
		expect(sentNow()).toEqual([
			[10.2, 10, true],
			[20.1, 40.1, true],
			[40, undefined, false]
		]);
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

	it('plays every stem as it is at the song key and tempo, at once, with both stretchers off', async () => {
		const r = rig();
		const t = await r.create();
		t.start(10, 30);
		// No wait for the stretcher: a play tap is heard as soon as the plain sources can start.
		expect(r.direct).toEqual(['stop drums at 10', 'start vocals,drums,bass,other at 10 from 30']);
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
		expect(r.direct).toEqual([`stop drums at ${when}`, `start vocals,drums,bass,other at ${when} from ${at} joining`]);
		expect(r.changes[0]).toEqual([sent({ output: when + RESTART_FADE, active: false })]);
		expect(r.fades).toContain(`ramp 0@${when + RESTART_FADE}`);
	});

	it('fades in what takes over while the song plays, so the two are never both at full level', async () => {
		const r = rig();
		const t = await r.create();
		t.start(10, 30);
		r.direct.length = 0;
		r.fades.length = 0;
		t.setKey(2);
		const when = 10 + AHEAD;
		expect(r.fades).toContain(`0@${when}`);
		expect(r.fades).toContain(`ramp 1@${when + RESTART_FADE}`);
		expect(r.direct.at(-1)).toBe(`start drums at ${when} from ${30 + AHEAD} joining`);
		// Key and tempo changed together: still one fade in, not a jump to full.
		r.fades.length = 0;
		t.setRate(0.9);
		expect(r.fades).not.toContain(`1@${when}`);
		// Once it is in, another key change keeps it at full level.
		r.context.currentTime = 12;
		r.fades.length = 0;
		t.setKey(3);
		expect(r.fades[0]).toBe(`1@${12 + AHEAD}`);
		// Back at the song's own key and tempo, the plain stems fade in.
		t.setRate(1);
		t.setKey(0);
		expect(r.direct.at(-1)).toMatch(/^start vocals,drums,bass,other .* joining$/);
	});

	it('carries on at the level of a faded ending when started again inside it', async () => {
		const r = rig();
		const t = await r.create();
		const plan: PlayPlan = { segments: [{ from: 0, to: 20 }], fade: 0.5, fadeOut: 4 };
		t.setKey(2);
		t.start(10, 10, plan);
		// Half way through the fade (it ends at 20 s, at audio time 20).
		r.context.currentTime = 18 - AHEAD;
		r.fades.length = 0;
		t.start(18, 18, plan);
		expect(r.fades[0]).toMatch(/^0\.(5|49999|50000)\d*@18$/);
		expect(r.fades).toContain('ramp 0@20');
	});

	it('drops the changes still waiting when the song is started again', async () => {
		const r = rig();
		const t = await r.create();
		const plan: PlayPlan = { segments: [{ from: 0, to: 20 }, { from: 40, to: 60 }], fade: 0.2 };
		t.setKey(2);
		t.start(10.2, 10, plan);
		t.setKey(3);
		// The second start (the same song point, new key) sends its own whole list, which replaces
		// what was waiting (stretch-timeline.ts set).
		expect(r.calls[0]).toHaveLength(2);
		expect(r.calls[0][1].map((c) => [c.semitones, c.input])).toEqual([
			[3, 10],
			[3, 40.1],
			[undefined, undefined]
		]);
	});

	it('fades out from the time given, so a pause does not click', async () => {
		const r = rig();
		const t = await r.create();
		t.setKey(2);
		t.start(10, 0);
		r.fades.length = 0;
		t.stop(11);
		expect(r.direct.slice(-2)).toEqual(['stop drums at 11', 'stop vocals,drums,bass,other at 11']);
		expect(r.fades).toContain(`ramp 0@${11 + RESTART_FADE}`);
		expect(r.changes[0].at(-1)).toEqual({ output: 11 + RESTART_FADE, active: false });
		expect(t.songTime()).toBeNull();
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
