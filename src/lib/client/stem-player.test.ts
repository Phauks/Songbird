import { afterEach, describe, expect, it, vi } from 'vitest';
import { gainAt } from '#lib/core/playback/voices.ts';
import { easeHeardDelay, heardDelaySeconds, MAX_HEARD_DELAY, positionOf, schedule, voicesFor } from './stem-player.ts';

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
	it('carries on at the level of a fade out it is started again inside', () => {
		// The same ending heard from its start, and started again 2 s before it ends.
		const whole = { at: 0, offset: 0, stop: 10, fadeIn: 0, fadeOut: 4 };
		const again = { at: 8, offset: 8, stop: 10, fadeIn: 0.03, fadeOut: 4, smooth: true };
		for (const t of [8.03, 8.5, 9, 9.9]) expect(gainAt(again, t)).toBeCloseTo(gainAt(whole, t), 5);
		expect(gainAt(again, 8.015)).toBeCloseTo(gainAt(whole, 8.015) / 2, 5);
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
describe('StemPlayer level and limiter', () => {
	/** Records what connects to what, so the chain can be read back. */
	function graph() {
		const edges = new Set<string>();
		let next = 0;
		const node = <T extends object>(name: string, extra: T = {} as T) => {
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
			createBiquadFilter: () => node(`shelf${next++}`, { type: '', frequency: param(), gain: param() }),
			createAnalyser: () =>
				node('meter', {
					fftSize: 0,
					samples: [] as number[],
					getFloatTimeDomainData(into: Float32Array) {
						into.fill(0);
						into.set(this.samples.slice(0, into.length));
					}
				})
		};
		return { context, edges };
	}

	it('sets the song level, with the limiter always last before the speakers', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const { context, edges } = graph();
		const player = new StemPlayer(() => 0, context as never);
		player.setSongLevel(0.5);
		expect((player.songLevel.gain as unknown as { target: number }).target).toBe(0.5);
		expect(new Set(edges)).toEqual(new Set(['gain0>limiter', 'limiter>speakers', 'limiter>meter']));
	});

	it('puts Speaker tone in the first time it is not flat, before the limiter, and keeps it there', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const { context, edges } = graph();
		const player = new StemPlayer(() => 0, context as never);
		player.setTone({ bass: 0, treble: 0 });
		expect(new Set(edges)).toEqual(new Set(['gain0>limiter', 'limiter>speakers', 'limiter>meter']));
		player.setTone({ bass: 3, treble: 0 });
		expect(new Set(edges)).toEqual(new Set(['gain0>shelf1', 'shelf1>shelf2', 'shelf2>limiter', 'limiter>speakers', 'limiter>meter']));
		// Flat again, the shelves pass the sound on as it is: nothing is unplugged mid-song.
		player.setTone({ bass: 0, treble: 0 });
		expect(new Set(edges)).toEqual(new Set(['gain0>shelf1', 'shelf1>shelf2', 'shelf2>limiter', 'limiter>speakers', 'limiter>meter']));
	});

	it('reports the loudest sound sent to the speakers since it was last asked', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const { context } = graph();
		const made = context.createAnalyser;
		let meter: ReturnType<typeof made> | null = null;
		context.createAnalyser = () => (meter = made());
		const player = new StemPlayer(() => 0, context as never);
		expect(player.takePeak()).toBe(0);
		meter!.samples = [0.1, -0.5, 0.2];
		player.notePeak();
		meter!.samples = [0.05];
		expect(player.takePeak()).toBe(0.5);
		expect(player.takePeak()).toBeCloseTo(0.05);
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

/** A context good enough to load stems: gains, a limiter, and decodeAudioData for the whole-song path. */
function stage() {
	const param = () => ({ value: 1, setTargetAtTime() {} });
	const node = () => ({ connect() {}, disconnect() {}, gain: param() });
	const context = {
		currentTime: 0,
		destination: node(),
		createGain: node,
		createDynamicsCompressor: () => ({ ...node(), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} }),
		createAnalyser: () => ({ ...node(), fftSize: 0, getFloatTimeDomainData() {} }),
		decodeAudioData: async () => ({ length: 4800, duration: 0.1, numberOfChannels: 1, getChannelData: () => new Float32Array(4800) })
	};
	vi.stubGlobal('fetch', async () => new Response(new ArrayBuffer(4)));
	return context;
}

/**
 * A song engine that records what its plain voices are told; `failure` is why its stretchers did not
 * load. The voices keep their own song time, as the engine's do.
 */
function fakeEngine(failure: string | null = null) {
	const started: number[] = [];
	const stopped: (number | undefined)[] = [];
	const made: { source: { stems: string[] } }[] = [];
	const factory = async (context: { currentTime: number; sampleRate?: number }, source: { stems: string[]; length: number }) => {
		made.push({ source });
		const ramp = { cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} };
		return {
			context,
			stems: source.stems,
			length: source.length,
			stretchFailure: failure,
			follower: null,
			stretcher: () => ({ schedule() {}, fade: ramp, gate: ramp }),
			voices(name: string) {
				let from: { at: number; song: number } | null = null;
				return {
					start(at: number, song: number) {
						if (name === 'whole') started.push(at);
						from = { at: Math.max(at, context.currentTime), song: song + Math.max(0, context.currentTime - at) };
					},
					stop(at?: number) {
						if (name === 'whole') stopped.push(at);
						from = null;
					},
					setKey: () => false,
					setRate: (rate: number) => rate === 1,
					songTime: () => (from ? from.song + context.currentTime - from.at : null)
				};
			}
		};
	};
	return { factory: factory as never, started, stopped, made };
}

describe('StemPlayer key and tempo', () => {
	afterEach(() => vi.unstubAllGlobals());
	const audio = { stems: { vocals: 'v.wav', drums: 'd.wav' } } as never;

	it('plays with the stretchers as soon as a song loads, with no settings to wait for', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const player = new StemPlayer(() => 0, stage() as never, fakeEngine().factory);
		await player.load(audio);
		expect(player.engine).toBe('live');
		player.setKey(2);
		expect(player.engine).toBe('live');
		expect(player.fallback).toBeNull();
	});

	it('tries a song again after its download failed once, and ends a cancelled download quietly', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const player = new StemPlayer(() => 0, stage() as never, fakeEngine().factory);
		vi.stubGlobal('fetch', async () => new Response('gone', { status: 503 }));
		await expect(player.load(audio)).rejects.toThrow(/HTTP 503/);
		expect(player.loaded).toBeNull();
		vi.stubGlobal('fetch', async () => new Response(new ArrayBuffer(4)));
		await player.load(audio);
		expect(player.loaded).toBe(JSON.stringify((audio as { stems: object }).stems));
		// A skip cancels a download in flight: no error comes out of it.
		player.unload();
		vi.stubGlobal('fetch', (_url: string, init: { signal: AbortSignal }) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))));
		const loading = player.load(audio);
		player.unload();
		await expect(loading).resolves.toBeUndefined();
	});

	it('plays the song as it is when the stretchers will not load', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const player = new StemPlayer(() => 0, stage() as never, fakeEngine('no WebAssembly').factory);
		await player.load(audio);
		expect(player.engine).toBe('plain');
		expect(player.fallback).toBe('no WebAssembly');
	});

	it('decodes Opus stems whole where the browser has no AudioDecoder', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		// The first Ogg page of an Opus file: one segment holding the OpusHead packet.
		const head = new Uint8Array(27 + 1 + 19);
		head.set([...'OggS'].map((c) => c.charCodeAt(0)));
		head[26] = 1;
		head[27] = 19;
		head.set([...'OpusHead'].map((c) => c.charCodeAt(0)), 28);
		const context = { ...stage(), sampleRate: 48000 };
		vi.stubGlobal('fetch', async () => new Response(head.slice()));
		vi.stubGlobal('AudioDecoder', undefined);
		const engine = fakeEngine();
		const player = new StemPlayer(() => 0, context as never, engine.factory);
		await player.load(audio);
		expect(player.streamed).toBe(false);
		expect(engine.made[0].source.stems).toEqual(['vocals', 'drums']);
		expect(player.engine).toBe('live');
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
	const audio = { stems: { vocals: 'v.wav' } } as never;

	it('lets one odd reading of the clocks go, and starts again only when the drift lasts', async () => {
		const { StemPlayer, DRIFT_CONFIRM_SECONDS } = await import('./stem-player.ts');
		const context = stage();
		const { factory, started } = fakeEngine();
		let server = 10_000;
		const player = new StemPlayer(() => server, context as never, factory);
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

	it('moves at once when the room seeks, with no wait for the drift check', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const context = stage();
		const { factory, started } = fakeEngine();
		const player = new StemPlayer(() => 10_000, context as never, factory);
		await player.load(audio);
		player.follow({ playing: true, startedAt: 10_000, rate: 1 });
		player.follow({ playing: true, startedAt: 10_000 - 150_000, rate: 1 });
		expect(started).toHaveLength(2);
		expect(player.songTime()).toBeCloseTo(150, 0);
	});

	it('carries on from its own place when an ending is set, and moves to the next piece on a skip', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const context = stage();
		const { factory, started } = fakeEngine();
		let server = 10_000;
		const player = new StemPlayer(() => server, context as never, factory);
		await player.load(audio);
		const playing = { playing: true, startedAt: 10_000, rate: 1 } as const;
		player.follow(playing);
		// 30 s on, the two clocks read 20 ms apart: let go as drift, so an ending must not jump by it.
		context.currentTime = 30;
		server = 40_020;
		const before = player.songTime()!;
		player.follow({ ...playing, plan: { segments: [{ from: 0, to: 40 }], fade: 0.5, fadeOut: 2 } });
		expect(started).toHaveLength(2);
		context.currentTime = 31;
		expect(player.songTime()).toBeCloseTo(before + 1, 6);
		// A plan that puts the song somewhere else takes the room's place.
		server = 41_000;
		player.follow({ ...playing, plan: { segments: [{ from: 0, to: 20 }, { from: 60, to: 100 }], fade: 0 } });
		context.currentTime = 32;
		expect(player.songTime()).toBeCloseTo(72, 1);
	});

	it('fades the song out on a pause instead of cutting it', async () => {
		const { StemPlayer } = await import('./stem-player.ts');
		const context = stage();
		const { factory, stopped } = fakeEngine();
		const player = new StemPlayer(() => 10_000, context as never, factory);
		await player.load(audio);
		player.follow({ playing: true, startedAt: 10_000, rate: 1 });
		context.currentTime = 5;
		player.follow({ playing: false });
		// The transport is told to fade from now (the engine fades over RESTART_FADE from there).
		expect(stopped.at(-1)).toBe(5);
		expect(player.songTime()).toBeNull();
	});
});
