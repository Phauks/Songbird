import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlainTransport, positionOf, schedule } from './stem-player.ts';

describe('schedule', () => {
	it('starts a song in its countdown at the exact future time, from the top', () => {
		expect(schedule(10_000, 7_000, 100)).toEqual({ contextTime: 103, songSeconds: 0 });
	});
	it('joins a song already playing a moment ahead, at the matching offset', () => {
		const at = schedule(10_000, 40_000, 100, 0.05);
		expect(at.contextTime).toBeCloseTo(100.05);
		expect(at.songSeconds).toBeCloseTo(30.05);
	});
	it('counts song seconds at the tempo', () => {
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
});

/** Just enough of Web Audio to see what the transport schedules. */
function fakeContext(now: number) {
	const started: { stem: string; when: number; offset: number; rate: number }[] = [];
	const context = {
		currentTime: now,
		createBufferSource() {
			const source = {
				buffer: null as { duration: number; stem: string } | null,
				playbackRate: { value: 1 },
				connect() {},
				disconnect() {},
				start(when: number, offset: number) {
					started.push({ stem: source.buffer!.stem, when, offset, rate: source.playbackRate.value });
				},
				stop() {}
			};
			return source;
		}
	};
	return { context, started };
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
		expect(started[0]).toEqual({ stem: 'vocals', when: 50, offset: 12, rate: 1 });
	});
	it('falls back to a plain speed change for tempo, carrying on from the same point', () => {
		const { context, started } = fakeContext(50);
		const transport = new PlainTransport(context as never, buffers as never, outputs as never);
		transport.start(40, 0);
		expect(transport.setRate(0.5)).toBe(true);
		expect(started.at(-1)).toEqual({ stem: 'other', when: 50, offset: 10, rate: 0.5 });
		context.currentTime = 52;
		expect(transport.songTime()).toBe(11);
	});
	it('starts a countdown later, from the top', () => {
		const { context, started } = fakeContext(50);
		const transport = new PlainTransport(context as never, buffers as never, outputs as never);
		transport.setRate(0.5);
		transport.start(50, -2);
		expect(started[0]).toEqual({ stem: 'vocals', when: 54, offset: 0, rate: 0.5 });
		expect(transport.songTime()).toBe(-2);
	});
	it('reports nothing once stopped and cannot change key', () => {
		const { context } = fakeContext(50);
		const transport = new PlainTransport(context as never, buffers as never, outputs as never);
		transport.start(50, 0);
		transport.stop();
		expect(transport.songTime()).toBeNull();
		expect(transport.setKey()).toBe(false);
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
				node('limiter', { threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() })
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
		const { DEFAULT_KEY_TEMPO } = await import('#lib/core/key-tempo.ts');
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
		const { DEFAULT_KEY_TEMPO } = await import('#lib/core/key-tempo.ts');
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
