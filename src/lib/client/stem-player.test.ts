import { afterEach, describe, expect, it, vi } from 'vitest';
import { gainAt } from './voices.ts';
import { easeHeardDelay, heardDelaySeconds, MAX_HEARD_DELAY, PlainTransport, positionOf, RESTART_FADE, schedule, voicesFor } from './stem-player.ts';

describe('schedule', () => {
	it('starts a song in its countdown at the exact future time, from the top', () => {
		expect(schedule(10_000, 7_000, 100)).toEqual({ contextTime: 103, songSeconds: 0 });
	});
	it('joins a song already playing a moment ahead, at the matching offset', () => {
		const at = schedule(10_000, 40_000, 100, 0.05);
		expect(at.contextTime).toBeCloseTo(100.05);
		expect(at.songSeconds).toBeCloseTo(30.05);
	});
	it('counts seconds played at the tempo', () => {
		const at = schedule(10_000, 40_000, 100, 0.05, 0.5);
		expect(at.songSeconds).toBeCloseTo(15.025);
	});
});

describe('positionOf', () => {
	it('is silent while paused or held', () => {
		expect(positionOf(null)).toEqual({ playing: false });
		expect(positionOf({ startedAt: 1, pausedAt: 5 })).toEqual({ playing: false });
		expect(positionOf({ startedAt: 1, pausedAt: 1, held: true })).toEqual({ playing: false });
		expect(positionOf({ startedAt: 1, pausedAt: null })).toEqual({ playing: true, startedAt: 1, rate: 1 });
		expect(positionOf({ startedAt: 1, pausedAt: null, rate: 0.9 })).toEqual({ playing: true, startedAt: 1, rate: 0.9 });
	});
	it('carries the play plan when there is one', () => {
		const plan = { segments: [{ from: 20, to: 100 }], fade: 0.5 };
		expect(positionOf({ startedAt: 1, pausedAt: null, plan })).toEqual({ playing: true, startedAt: 1, rate: 1, plan });
	});
});

describe('gainAt', () => {
	it('follows a voice through its fade in, its full level and its fade out', () => {
		const voice = { at: 10, offset: 0, stop: 20, fadeIn: 1, fadeOut: 2 };
		expect(gainAt(voice, 9)).toBe(0);
		expect(gainAt(voice, 10)).toBe(0);
		expect(gainAt(voice, 10.5)).toBeCloseTo(Math.SQRT1_2, 2);
		expect(gainAt(voice, 15)).toBe(1);
		expect(gainAt(voice, 19)).toBeCloseTo(Math.SQRT1_2, 2);
		expect(gainAt(voice, 20)).toBe(0);
		expect(gainAt({ ...voice, fadeIn: 0, stop: null }, 9)).toBe(1);
		expect(gainAt({ ...voice, smooth: true }, 10.25)).toBeCloseTo(0.25);
	});
	it('takes a fade out that begins inside the fade in straight down from its end', () => {
		expect(gainAt({ at: 0, offset: 0, stop: 3, fadeIn: 1, fadeOut: 2.5 }, 2)).toBeCloseTo(0.5);
	});
});

describe('voicesFor (skipped intros and breaks)', () => {
	const plan = { segments: [{ from: 20, to: 38 }, { from: 56, to: 78 }], fade: 0.5, fadeOut: 2 };

	it('plays straight through without a plan', () => {
		expect(voicesFor(undefined, 10, 5)).toEqual([{ at: 10, offset: 5, stop: null, fadeIn: 0, fadeOut: 0 }]);
	});

	it('starts the next piece one crossfade before the last one stops', () => {
		expect(voicesFor(plan, 100, 20)).toEqual([
			{ at: 100, offset: 20, stop: 118, fadeIn: 0, fadeOut: 0.5 },
			{ at: 117.5, offset: 56, stop: 139.5, fadeIn: 0.5, fadeOut: 2 }
		]);
	});

	it('starts in the right piece, and past a skipped part moves on to the next', () => {
		expect(voicesFor(plan, 100, 60)).toEqual([{ at: 100, offset: 60, stop: 118, fadeIn: 0, fadeOut: 2 }]);
		expect(voicesFor(plan, 100, 45)[0]).toMatchObject({ at: 100, offset: 56.25 });
		expect(voicesFor(plan, 100, 90)).toEqual([]);
	});

	it('a hard cut joins end to start with no overlap', () => {
		const hard = { segments: [{ from: 0, to: 10 }, { from: 30, to: 40 }], fade: 0 };
		expect(voicesFor(hard, 0, 0).map((v) => [v.at, v.stop])).toEqual([[0, 10], [10, 20]]);
	});
});

type ParamEvent = { kind: 'set' | 'ramp'; time: number; value: number } | { kind: 'curve'; time: number; values: Float32Array; duration: number };

/**
 * An AudioParam that keeps its events and answers its value at a time, by the Web Audio rules for
 * the calls the transport makes: a ramp runs from the event before it, a curve is straight lines
 * between its points, and cancelScheduledValues drops events at or after its time
 * (https://webaudio.github.io/web-audio-api/#AudioParam). No cancelAndHoldAtTime, like Firefox.
 */
function timelineParam() {
	const events: ParamEvent[] = [];
	const add = (event: ParamEvent) => {
		events.push(event);
		events.sort((a, b) => a.time - b.time);
	};
	return {
		value: 1,
		events,
		setValueAtTime(value: number, time: number) {
			add({ kind: 'set', time, value });
		},
		linearRampToValueAtTime(value: number, time: number) {
			add({ kind: 'ramp', time, value });
		},
		setValueCurveAtTime(values: Float32Array, time: number, duration: number) {
			add({ kind: 'curve', time, values, duration });
		},
		cancelScheduledValues(time: number) {
			for (let i = events.length - 1; i >= 0; i--) if (events[i].time >= time) events.splice(i, 1);
		},
		setTargetAtTime() {},
		at(t: number): number {
			let value = 1;
			let since = 0;
			for (const event of events) {
				if (event.kind === 'curve') {
					if (t < event.time) break;
					const x = Math.min(1, (t - event.time) / event.duration) * (event.values.length - 1);
					const k = Math.min(event.values.length - 2, Math.floor(x));
					value = event.values[k] + (event.values[k + 1] - event.values[k]) * (x - k);
					since = event.time + event.duration;
					if (t < since) return value;
				} else if (event.time <= t) {
					value = event.value;
					since = event.time;
				} else {
					return event.kind === 'ramp' ? value + ((event.value - value) * (t - since)) / (event.time - since) : value;
				}
			}
			return value;
		}
	};
}

/** Just enough of Web Audio to see what the transport schedules. */
function fakeContext(now: number) {
	const started: { stem: string; when: number; offset: number }[] = [];
	const stops: number[] = [];
	const rates: number[] = [];
	const gains: ReturnType<typeof timelineParam>[] = [];
	const context = {
		currentTime: now,
		createGain() {
			const gain = timelineParam();
			gains.push(gain);
			return { gain, connect() {}, disconnect() {} };
		},
		createBufferSource() {
			const source = {
				buffer: null as { duration: number; stem: string } | null,
				playbackRate: { value: 1 },
				connect() {},
				disconnect() {},
				start(when: number, offset: number) {
					started.push({ stem: source.buffer!.stem, when, offset });
					rates.push(source.playbackRate.value);
				},
				stop(when?: number) {
					if (when !== undefined) stops.push(when);
				}
			};
			return source;
		}
	};
	return { context, started, stops, rates, gains };
}

describe('PlainTransport', () => {
	const buffers = new Map(
		['vocals', 'drums', 'bass', 'other'].map((stem) => [stem, { duration: 200, stem }] as const)
	);
	const outputs = new Map([...buffers.keys()].map((stem) => [stem, {}]));

	it('starts every stem at the same clock time and offset', () => {
		const { context, started } = fakeContext(50);
		const transport = new PlainTransport(context as never, buffers as never, outputs as never);
		transport.start(52, 10);
		expect(started).toHaveLength(4);
		expect(new Set(started.map((s) => `${s.when}:${s.offset}`))).toEqual(new Set(['52:10']));
		expect(transport.songTime()).toBe(8);
	});
	it('moves the offset forward when asked to start in the past', () => {
		const { context, started } = fakeContext(50);
		new PlainTransport(context as never, buffers as never, outputs as never).start(48, 10);
		expect(started[0]).toEqual({ stem: 'vocals', when: 50, offset: 12 });
	});
	it('schedules every piece of a plan and reports original song time', () => {
		const { context, started } = fakeContext(100);
		const transport = new PlainTransport(context as never, buffers as never, outputs as never);
		const plan = { segments: [{ from: 20, to: 38 }, { from: 56, to: 78 }], fade: 0.5 };
		transport.start(100, 20, plan);
		expect(started.filter((s) => s.stem === 'vocals')).toEqual([
			{ stem: 'vocals', when: 100, offset: 20 },
			{ stem: 'vocals', when: 117.5, offset: 56 }
		]);
		context.currentTime = 110;
		expect(transport.songTime()).toBeCloseTo(30);
		context.currentTime = 118;
		expect(transport.songTime()).toBeCloseTo(56.5); // the second piece started at 117.5 from 56
	});
	it('a new start fades the old sources out over a moment instead of cutting them', () => {
		const { context, stops } = fakeContext(100);
		const transport = new PlainTransport(context as never, buffers as never, outputs as never);
		transport.start(100, 20);
		transport.start(100.05, 25);
		expect(stops.slice(0, 4)).toEqual(Array(4).fill(100.05 + RESTART_FADE));
	});
	it('a start ahead keeps the old sources at full level until then, then crossfades', () => {
		// A key change is heard 0.2 s after it is made (signalsmith-transport.ts AHEAD): the drums
		// played as they are must carry on until then. They dropped out for those 0.2 s before.
		const { context, gains } = fakeContext(100);
		const transport = new PlainTransport(context as never, buffers as never, outputs as never);
		transport.start(100, 20);
		context.currentTime = 102;
		transport.start(102.2, 22.2);
		const [old, fresh] = [gains[0], gains[4]];
		for (const t of [102, 102.1, 102.19, 102.2]) expect(old.at(t)).toBeCloseTo(1);
		expect(old.at(102.2 + RESTART_FADE / 2)).toBeCloseTo(0.5);
		expect(old.at(102.2 + RESTART_FADE)).toBe(0);
		for (const t of [102.2, 102.21, 102.22, 102.23]) expect(old.at(t) + fresh.at(t)).toBeCloseTo(1);
	});
	it('a start in the middle of a crossfade takes the old sources down from where they are', () => {
		const { context, gains } = fakeContext(100);
		const transport = new PlainTransport(context as never, buffers as never, outputs as never);
		transport.start(100, 20);
		transport.start(101, 21);
		// The second set is half faded in when a third start comes.
		transport.start(101 + RESTART_FADE / 2, 21 + RESTART_FADE / 2);
		const second = gains[4];
		expect(second.at(101 + RESTART_FADE / 2)).toBeCloseTo(0.5);
		expect(second.at(101 + RESTART_FADE)).toBeCloseTo(0.25);
	});
	it('reports nothing once stopped and cannot change key', () => {
		const { context } = fakeContext(50);
		const transport = new PlainTransport(context as never, buffers as never, outputs as never);
		transport.start(50, 0);
		transport.stop();
		expect(transport.songTime()).toBeNull();
		expect(transport.setKey()).toBe(false);
	});
	it('falls back to a plain speed change for tempo, carrying on from the same point', () => {
		const { context, started, rates } = fakeContext(50);
		const transport = new PlainTransport(context as never, buffers as never, outputs as never);
		transport.start(40, 0);
		expect(transport.setRate(0.5)).toBe(true);
		expect(started.at(-1)).toEqual({ stem: 'other', when: 50, offset: 10 });
		expect(rates.at(-1)).toBe(0.5);
		context.currentTime = 52;
		expect(transport.songTime()).toBe(11);
	});
	it('starts a countdown later, from the top', () => {
		const { context, started } = fakeContext(50);
		const transport = new PlainTransport(context as never, buffers as never, outputs as never);
		transport.setRate(0.5);
		transport.start(50, -2);
		expect(started[0]).toEqual({ stem: 'vocals', when: 54, offset: 0 });
		expect(transport.songTime()).toBe(-2);
	});
	it('lays out the pieces of a plan at the tempo', () => {
		const plan = { segments: [{ from: 0, to: 20 }, { from: 40, to: 60 }], fade: 0.2 };
		const voices = voicesFor(plan, 100, 10, 0.5);
		expect(voices.map((v) => [v.at, v.offset, v.stop])).toEqual([
			[100, 10, 120],
			[119.6, 40, 159.6]
		]);
	});
});

describe('StemPlayer level and limiter', () => {
	/** Records what connects to what, so the chain can be read back. */
	function graph() {
		const edges = new Set<string>();
		let next = 0;
		const node = (name: string, extra: object = {}) => {
			const self = {
				name,
				connect(to: { name: string }) {
					edges.add(`${name}>${to.name}`);
				},
				disconnect() {
					for (const edge of [...edges]) if (edge.startsWith(`${name}>`)) edges.delete(edge);
				},
				...extra
			};
			return self;
		};
		const param = () => ({ value: 0, target: 0, setTargetAtTime(v: number) { this.target = v; } });
		const context = {
			currentTime: 0,
			destination: { name: 'speakers' },
			createGain: () => node(`gain${next++}`, { gain: param() }),
			createDynamicsCompressor: () =>
				node('limiter', { threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }),
			createBiquadFilter: () => node(`shelf${next++}`, { type: '', frequency: param(), gain: param() })
		};
		return { context, edges };
	}

	it('sets the song level, with the limiter always last before the speakers', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const { context, edges } = graph();
		const player = new StemPlayer(() => 0, context as never);
		player.setSongLevel(0.5);
		expect((player.songLevel.gain as unknown as { target: number }).target).toBe(0.5);
		expect(new Set(edges)).toEqual(new Set(['gain0>limiter', 'limiter>speakers']));
	});

	it('puts Speaker tone in only while it is not flat, before the limiter', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const { context, edges } = graph();
		const player = new StemPlayer(() => 0, context as never);
		player.setTone({ bass: 0, treble: 0 });
		expect(new Set(edges)).toEqual(new Set(['gain0>limiter', 'limiter>speakers']));
		player.setTone({ bass: 3, treble: 0 });
		expect(new Set(edges)).toEqual(new Set(['gain0>shelf1', 'shelf1>shelf2', 'shelf2>limiter', 'limiter>speakers']));
		player.setTone({ bass: 0, treble: 0 });
		expect(new Set(edges)).toEqual(new Set(['gain0>limiter', 'limiter>speakers']));
	});

	it('lowers the song for speech on top of its level', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const { context } = graph();
		const player = new StemPlayer(() => 0, context as never);
		const target = () => (player.songLevel.gain as unknown as { target: number }).target;
		player.setSongLevel(0.5);
		player.setDuck(0.25);
		expect(target()).toBe(0.125);
		player.setSongLevel(0.8);
		expect(target()).toBeCloseTo(0.2);
		player.setDuck(1);
		expect(target()).toBe(0.8);
	});
});

describe('StemPlayer key and tempo', () => {
	afterEach(() => vi.unstubAllGlobals());
	/** A context good enough to load two stems and play them, plain or stretched. */
	function stage() {
		const node = () => ({ connect() {}, disconnect() {}, gain: { value: 1, setTargetAtTime() {} } });
		const context = {
			currentTime: 0,
			destination: node(),
			createGain: node,
			createChannelSplitter: node,
			createChannelMerger: node,
			createDynamicsCompressor: () => ({ ...node(), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} }),
			createBufferSource: () => ({ ...node(), playbackRate: { value: 1 }, start() {}, stop() {} }),
			decodeAudioData: async () => ({ duration: 100, numberOfChannels: 1, getChannelData: () => new Float32Array(1) })
		};
		vi.stubGlobal('fetch', async () => new Response(new ArrayBuffer(4)));
		return context;
	}
	const audio = { stems: { vocals: 'v.wav', drums: 'd.wav' } } as never;
	const stretcher = async () =>
		({
			connect() {},
			disconnect() {},
			async configure() {},
			async addBuffers() {
				return 0;
			},
			async dropBuffers() {},
			async schedule() {}
		}) as never;

	it('plays with the stretcher as soon as a song loads, with no settings to wait for', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const player = new StemPlayer(() => 0, stage() as never, stretcher);
		await player.load(audio);
		expect(player.engine).toBe('live');
		player.setKey(2);
		expect(player.engine).toBe('live');
	});

	it('falls back to plain playback when the stretcher will not load', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const broken = async () => {
			throw new Error('no AudioWorklet');
		};
		const player = new StemPlayer(() => 0, stage() as never, broken as never);
		await player.load(audio);
		expect(player.engine).toBe('plain');
		expect(player.fallback).toBe('no AudioWorklet');
	});
});

describe('heard delay', () => {
	it('adds the context and device latency, and ignores missing or odd values', () => {
		expect(heardDelaySeconds(0.01, 0.04)).toBeCloseTo(0.05);
		expect(heardDelaySeconds(undefined, undefined)).toBe(0);
		expect(heardDelaySeconds(0.01, Number.NaN)).toBeCloseTo(0.01);
		expect(heardDelaySeconds(-1, 0)).toBe(0);
		expect(heardDelaySeconds(0, 5)).toBe(MAX_HEARD_DELAY);
	});
	it('eases toward a new reading instead of jumping', () => {
		expect(easeHeardDelay(null, 0.2)).toBe(0.2);
		expect(easeHeardDelay(0.1, 0.2)).toBeCloseTo(0.11);
		let delay: number | null = 0;
		for (let i = 0; i < 60; i++) delay = easeHeardDelay(delay, 0.2);
		expect(delay).toBeGreaterThan(0.199);
	});
});

describe('StemPlayer and the room clock', () => {
	afterEach(() => vi.unstubAllGlobals());
	/** A context that records each buffer source started and each one stopped, with every gain step. */
	function stage() {
		const param = () => ({
			value: 1,
			setTargetAtTime() {},
			setValueAtTime() {},
			linearRampToValueAtTime() {},
			setValueCurveAtTime() {},
			cancelScheduledValues() {},
			cancelAndHoldAtTime() {}
		});
		const node = () => ({ connect() {}, disconnect() {}, gain: param() });
		const started: number[] = [];
		const stopped: (number | undefined)[] = [];
		const context = {
			currentTime: 0,
			destination: node(),
			createGain: node,
			createDynamicsCompressor: () => ({ ...node(), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} }),
			createBufferSource: () => ({
				...node(),
				playbackRate: { value: 1 },
				start(at: number) {
					started.push(at);
				},
				stop(at?: number) {
					stopped.push(at);
				}
			}),
			decodeAudioData: async () => ({ duration: 100, numberOfChannels: 1, getChannelData: () => new Float32Array(1) })
		};
		vi.stubGlobal('fetch', async () => new Response(new ArrayBuffer(4)));
		return { context, started, stopped };
	}
	const audio = { stems: { vocals: 'v.wav' } } as never;
	const noStretcher = async () => {
		throw new Error('plain');
	};

	it('lets one odd reading of the clocks go, and starts again only when the drift lasts', async () => {
		const { StemPlayer, DRIFT_CONFIRM_SECONDS } = await import('./stem-player.ts');
		const { context, started } = stage();
		let server = 10_000;
		const player = new StemPlayer(() => server, context as never, noStretcher as never);
		await player.load(audio);
		const playing = { playing: true, startedAt: 10_000, rate: 1 } as const;
		player.follow(playing);
		expect(started).toHaveLength(1);
		// The room's clock reads 0.2 s further on than the audio has played: once is let go.
		context.currentTime = 1;
		server = 11_250;
		player.follow(playing);
		expect(started).toHaveLength(1);
		// Back in step: nothing to do.
		server = 11_000;
		context.currentTime = 1.25;
		server = 11_250;
		player.follow(playing);
		expect(started).toHaveLength(1);
		// Off for longer than DRIFT_CONFIRM_SECONDS: started again at the room's point.
		server = 11_550;
		context.currentTime = 1.3;
		player.follow(playing);
		context.currentTime = 1.3 + DRIFT_CONFIRM_SECONDS;
		server = 11_550 + DRIFT_CONFIRM_SECONDS * 1000;
		player.follow(playing);
		expect(started).toHaveLength(2);
	});

	it('fades the song out on a pause instead of cutting it', async () => {
		const { StemPlayer, RESTART_FADE } = await import('./stem-player.ts');
		const { context, stopped } = stage();
		const player = new StemPlayer(() => 10_000, context as never, noStretcher as never);
		await player.load(audio);
		player.follow({ playing: true, startedAt: 10_000, rate: 1 });
		context.currentTime = 5;
		player.follow({ playing: false });
		expect(stopped.at(-1)).toBeCloseTo(5 + RESTART_FADE);
		expect(player.songTime()).toBeNull();
	});
});
