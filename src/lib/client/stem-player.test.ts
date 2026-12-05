import { afterEach, describe, expect, it, vi } from 'vitest';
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

/** Just enough of Web Audio to see what the transport schedules. */
function fakeContext(now: number) {
	const started: { stem: string; when: number; offset: number }[] = [];
	const stops: number[] = [];
	const rates: number[] = [];
	const param = () => ({
		value: 1,
		setValueAtTime() {},
		linearRampToValueAtTime() {},
		setValueCurveAtTime() {},
		cancelScheduledValues() {},
		setTargetAtTime() {}
	});
	const context = {
		currentTime: now,
		createGain() {
			return { gain: param(), connect() {}, disconnect() {} };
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
	return { context, started, stops, rates };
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

	it('sets the song level and puts the limiter in and out of the chain', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const { context, edges } = graph();
		const player = new StemPlayer(() => 0, context as never);
		player.setSongLevel(0.5);
		expect((player.songLevel.gain as unknown as { target: number }).target).toBe(0.5);
		expect([...edges]).toEqual(['gain0>speakers']);
		player.setLimiter(true);
		expect(new Set(edges)).toEqual(new Set(['gain0>limiter', 'limiter>speakers']));
		player.setLimiter(false);
		expect([...edges]).toEqual(['gain0>speakers']);
	});

	it('puts Speaker tone in only while it is not flat, before the limiter', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const { context, edges } = graph();
		const player = new StemPlayer(() => 0, context as never);
		player.setTone({ bass: 0, treble: 0 });
		expect([...edges]).toEqual(['gain0>speakers']);
		player.setTone({ bass: 3, treble: 0 });
		expect(new Set(edges)).toEqual(new Set(['gain0>shelf1', 'shelf1>shelf2', 'shelf2>speakers']));
		player.setLimiter(true);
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

	it('plays plain until the room asks for key and tempo, then switches engine', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const { DEFAULT_KEY_TEMPO } = await import('#lib/core/playback/key-tempo.ts');
		const player = new StemPlayer(() => 0, stage() as never, stretcher);
		await player.load(audio);
		expect(player.engine).toBe('plain');
		player.setKeyTempo({ ...DEFAULT_KEY_TEMPO, engine: 'live-light' }, 2);
		await new Promise((r) => setTimeout(r, 0));
		expect(player.engine).toBe('live-light');
		player.setKeyTempo({ ...DEFAULT_KEY_TEMPO, enabled: false }, 0);
		await new Promise((r) => setTimeout(r, 0));
		expect(player.engine).toBe('plain');
	});

	it('falls back to plain playback when the stretcher will not load', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const { DEFAULT_KEY_TEMPO } = await import('#lib/core/playback/key-tempo.ts');
		const broken = async () => {
			throw new Error('no AudioWorklet');
		};
		const player = new StemPlayer(() => 0, stage() as never, broken as never);
		player.setKeyTempo(DEFAULT_KEY_TEMPO, 0);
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
