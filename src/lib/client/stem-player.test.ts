import { describe, expect, it } from 'vitest';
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
});

describe('positionOf', () => {
	it('is silent while paused or held', () => {
		expect(positionOf(null)).toEqual({ playing: false });
		expect(positionOf({ startedAt: 1, pausedAt: 5 })).toEqual({ playing: false });
		expect(positionOf({ startedAt: 1, pausedAt: 1, held: true })).toEqual({ playing: false });
		expect(positionOf({ startedAt: 1, pausedAt: null })).toEqual({ playing: true, startedAt: 1 });
	});
});

/** Just enough of Web Audio to see what the transport schedules. */
function fakeContext(now: number) {
	const started: { stem: string; when: number; offset: number }[] = [];
	const context = {
		currentTime: now,
		createBufferSource() {
			const source = {
				buffer: null as { duration: number; stem: string } | null,
				connect() {},
				disconnect() {},
				start(when: number, offset: number) {
					started.push({ stem: source.buffer!.stem, when, offset });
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
		expect(started[0]).toEqual({ stem: 'vocals', when: 50, offset: 12 });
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
