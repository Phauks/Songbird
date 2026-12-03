import { describe, expect, it } from 'vitest';
import { DEFAULT_KEY_TEMPO } from '#lib/core/key-tempo.ts';
import { AHEAD, SignalsmithTransport, splitStems } from './signalsmith-transport.ts';

const STEMS = ['vocals', 'drums', 'bass', 'other'];

describe('splitStems', () => {
	it('keeps the drums in key and shifts the rest', () => {
		expect(splitStems(STEMS, DEFAULT_KEY_TEMPO)).toEqual({ shifted: ['vocals', 'bass', 'other'], kept: ['drums'] });
	});
	it('shifts the drums too when the host turns that off', () => {
		expect(splitStems(STEMS, { ...DEFAULT_KEY_TEMPO, keepDrums: false })).toEqual({ shifted: STEMS, kept: [] });
	});
});

/** Records what the stretchers and the plain drum sources are told to do. */
function rig(now = 10) {
	const log: string[] = [];
	const node = (name: string) => ({ name, connect() {}, disconnect() {} });
	const context = {
		currentTime: now,
		createChannelSplitter: () => node('split'),
		createChannelMerger: () => node('merge'),
		createBufferSource() {
			return {
				...node('source'),
				buffer: null as { stem: string } | null,
				onended: null,
				start(when: number, offset: number) {
					log.push(`direct ${this.buffer!.stem} at ${when} from ${offset}`);
				},
				stop(when: number) {
					log.push(`direct stop at ${when}`);
				}
			};
		}
	};
	const made: { channels: number; configured: unknown[]; buffers: number }[] = [];
	const factory = async (_context: unknown, options: AudioWorkletNodeOptions) => {
		const index = made.length;
		const info = { channels: options.outputChannelCount![0], configured: [] as unknown[], buffers: 0 };
		made.push(info);
		return {
			...node(`n${index}`),
			async configure(c: unknown) {
				info.configured.push(c);
			},
			async addBuffers(channels: unknown[]) {
				info.buffers = channels.length;
				return 0;
			},
			async dropBuffers() {},
			async schedule(change: Record<string, unknown>) {
				log.push(`n${index} ${JSON.stringify(change)}`);
			}
		};
	};
	const channel = new Float32Array(4);
	const buffers = new Map(
		STEMS.map((stem) => [stem, { stem, duration: 200, numberOfChannels: 2, getChannelData: () => channel }] as const)
	);
	const outputs = new Map(STEMS.map((stem) => [stem, node(stem)]));
	return { context, factory, buffers, outputs, log, made };
}

async function transport(r: ReturnType<typeof rig>, settings = DEFAULT_KEY_TEMPO) {
	return SignalsmithTransport.create(r.context as never, r.buffers as never, r.outputs as never, settings, r.factory as never);
}

describe('SignalsmithTransport', () => {
	it('loads one stretcher for three stereo stems and one for the drums', async () => {
		const r = rig();
		await transport(r);
		expect(r.made.map((m) => [m.channels, m.buffers])).toEqual([
			[6, 6],
			[2, 2]
		]);
	});

	it('uses the cheaper preset for the light engine', async () => {
		const r = rig();
		await transport(r, { ...DEFAULT_KEY_TEMPO, engine: 'live-light' });
		expect(r.made[0].configured).toEqual([{ blockMs: null, preset: 'cheaper' }]);
	});

	it('shifts the key and plays the drums as they are at 1.00x, all from the same moment', async () => {
		const r = rig();
		const t = await transport(r);
		t.setKey(3);
		t.start(r.context.currentTime, 30);
		const when = 10 + AHEAD;
		expect(r.log).toContain(`n0 ${JSON.stringify({ output: when, input: 30 + AHEAD, rate: 1, semitones: 3, formantCompensation: false, active: true })}`);
		expect(r.log).toContain(`direct drums at ${when} from ${30 + AHEAD}`);
		expect(t.songTime()).toBeCloseTo(30);
	});

	it('stretches the drums at 0 semitones when the tempo changes, with no gap', async () => {
		const r = rig();
		const t = await transport(r);
		t.start(10, 30);
		r.log.length = 0;
		t.setRate(0.8);
		const when = 10 + AHEAD;
		const at = 30 + AHEAD;
		expect(r.log).toEqual([
			`direct stop at ${when}`,
			`n0 ${JSON.stringify({ output: when, input: at, rate: 0.8, semitones: 0, formantCompensation: false, active: true })}`,
			`n1 ${JSON.stringify({ output: when, input: at, rate: 0.8, semitones: 0, active: true })}`
		]);
		r.context.currentTime = when + 1;
		expect(t.songTime()).toBeCloseTo(at + 0.8);
	});

	it('waits out a countdown, then starts from the top', async () => {
		const r = rig();
		const t = await transport(r);
		t.start(12, -2);
		expect(r.log).toContain(`n0 ${JSON.stringify({ output: 12, active: false })}`);
		expect(r.log).toContain(`direct drums at 14 from 0`);
		expect(t.songTime()).toBeCloseTo(-4);
	});

	it('goes quiet on stop and reports no song time', async () => {
		const r = rig();
		const t = await transport(r);
		t.start(10, 0);
		t.stop();
		expect(r.log.at(-1)).toBe(`n1 ${JSON.stringify({ active: false })}`);
		expect(t.songTime()).toBeNull();
	});
});
