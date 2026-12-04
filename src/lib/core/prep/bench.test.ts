import { describe, expect, it } from 'vitest';
import {
	agreementDb,
	bandwidthDollars,
	busySeconds,
	compare,
	decodeWav,
	median,
	mergeReports,
	nightDollars,
	parseReport,
	sdrDb,
	songDollars,
	speedFactor,
	splitModelTag,
	summarize,
	type BenchReport,
	type BenchRun,
	type RentedPrice
} from './bench.ts';

const PRICE: RentedPrice = { dollarsPerHour: 0.088, dollarsPerTbUp: 6.67, dollarsPerTbDown: 6.67 };

function run(over: Partial<BenchRun>): BenchRun {
	return {
		songId: 'song',
		songSeconds: 240,
		set: 'timing',
		device: 'laptop',
		place: 'local',
		order: 0,
		totalSeconds: 480,
		steps: { separate: 480 },
		bytesUp: 0,
		bytesDown: 0,
		modelTag: 'audio.cpp@v0.9.7/htdemucs@b0f532ac',
		...over
	};
}

describe('median', () => {
	it('takes the middle, or the mean of the middle two', () => {
		expect(median([3, 1, 2])).toBe(2);
		expect(median([4, 1, 3, 2])).toBe(2.5);
		expect(median([])).toBeNaN();
	});
});

describe('sdrDb', () => {
	it('is 20 dB when the error is a tenth of the signal', () => {
		const s = Float32Array.from([1, -1, 1, -1]);
		const e = Float32Array.from([1.1, -1.1, 1.1, -1.1]);
		expect(sdrDb([s], [e])).toBeCloseTo(20, 4);
	});

	it('adds every channel and compares only the shorter length', () => {
		const left = Float32Array.from([1, 1]);
		const right = Float32Array.from([1, 1]);
		const estimate = [Float32Array.from([1, 1, 5]), Float32Array.from([0.9, 0.9])];
		// signal 4, error 0.02
		expect(sdrDb([left, right], estimate)).toBeCloseTo(10 * Math.log10(4 / 0.02), 3);
	});

	it('is infinite for identical stems and NaN for a silent reference', () => {
		const s = Float32Array.from([0.5, -0.25]);
		expect(agreementDb([s], [s])).toBe(Number.POSITIVE_INFINITY);
		expect(sdrDb([new Float32Array(4)], [s])).toBeNaN();
	});
});

describe('cost', () => {
	it('counts busy seconds and bytes for a rented song, nothing for a local one', () => {
		const rented = run({ place: 'remote-gpu', steps: { upload: 2, wait: 1, separate: 15, download: 2 }, bytesUp: 4e6, bytesDown: 168e6 });
		expect(busySeconds(rented.steps)).toBe(20);
		expect(bandwidthDollars(4e6, 168e6, PRICE)).toBeCloseTo(0.00115, 5);
		expect(songDollars(rented, PRICE)).toBeCloseTo((20 * 0.088) / 3600 + 0.00115, 5);
		expect(songDollars(run({}), PRICE)).toBe(0);
	});

	it('prices a night both ways, matching the design doc', () => {
		const night = nightDollars({ busySeconds: 20, bandwidthDollars: 0.00115 }, { startSeconds: 300, price: PRICE });
		expect(night.whilePreparing).toBeCloseTo(0.07, 2);
		expect(night.keptOn).toBeCloseTo(0.4, 2);
	});
});

describe('summarize and compare', () => {
	const report: BenchReport = {
		version: 1,
		runs: [
			run({ order: 0, totalSeconds: 400 }),
			run({ order: 1, totalSeconds: 480 }),
			run({ order: 2, totalSeconds: 560 }),
			run({ order: 3, set: 'quality', songSeconds: 8, totalSeconds: 20, vocalSdrDb: 7 }),
			run({ order: 4, error: 'audiocpp_cli failed' }),
			run({ place: 'remote-gpu', order: 0, totalSeconds: 30, agreementDb: 82, steps: { upload: 3, separate: 20, download: 7 }, bytesUp: 4e6, bytesDown: 168e6 }),
			run({ place: 'remote-gpu', order: 1, totalSeconds: 30, steps: { upload: 3, separate: 20, download: 7 }, bytesUp: 4e6, bytesDown: 168e6 }),
			run({ place: 'remote-gpu', order: 2, set: 'quality', songSeconds: 8, totalSeconds: 6, vocalSdrDb: 7.2, steps: { separate: 4 }, modelTag: 'audio.cpp@5cfb72a-cuda12/htdemucs@b0f532ac' })
		],
		sessions: [{ device: 'laptop', place: 'remote-gpu', startSeconds: 300, price: PRICE, gpu: 'RTX 3060' }]
	};

	it('gives one row per device and place, with failures counted apart', () => {
		const [local, rented] = summarize(report);
		expect(local).toMatchObject({ device: 'laptop', place: 'local', songs: 4, failed: 1, totalSeconds: 480, vocalSdrDb: 7, startSeconds: 0, songDollars: 0 });
		expect(local.speedFactor).toBe(2);
		expect(local.slowdown).toBeCloseTo(560 / 400);
		expect(local.night).toEqual({ whilePreparing: 0, keptOn: 0 });
		expect(rented).toMatchObject({ place: 'remote-gpu', songs: 3, totalSeconds: 30, startSeconds: 300, gpu: 'RTX 3060', agreementDb: 82 });
		expect(local.agreementDb).toBeNaN();
		expect(rented.night.whilePreparing).toBeGreaterThan(0);
		expect(rented.modelTags).toHaveLength(2);
	});

	it('reports the speed-up, seconds saved and an engine build difference', () => {
		const [delta] = compare(summarize(report));
		expect(delta.device).toBe('laptop');
		expect(delta.speedup).toBe(16);
		expect(delta.secondsSaved).toBe(450);
		expect(delta.sdrDifferenceDb).toBeCloseTo(0.2);
		expect(delta.enginesDiffer).toBe(true);
		expect(delta.modelsDiffer).toBe(false);
	});

	it('splits a model tag into engine and model', () => {
		expect(splitModelTag('audio.cpp@v0.9.7/htdemucs@b0f532ac')).toEqual({ engine: 'audio.cpp@v0.9.7', model: 'htdemucs@b0f532ac' });
		expect(splitModelTag('bare')).toEqual({ engine: '', model: 'bare' });
	});

	it('leaves out a device with only one place', () => {
		expect(compare(summarize({ version: 1, runs: [run({ device: 'phone' })], sessions: [] }))).toEqual([]);
	});

	it('speed factor is NaN for a zero-length song', () => {
		expect(speedFactor({ totalSeconds: 3, songSeconds: 0 })).toBeNaN();
	});
});

describe('parseReport', () => {
	const good = {
		version: 1,
		runs: [run({ vocalSdrDb: 6.5, agreementDb: 80.5, batteryStart: 90, batteryEnd: 88 })],
		sessions: [{ device: 'phone', place: 'remote-gpu', startSeconds: 210, price: PRICE }]
	};

	it('reads a saved report back as it was', () => {
		expect(parseReport(JSON.parse(JSON.stringify(good)))).toEqual(good);
	});

	it('refuses a bad place, a negative time or a missing price', () => {
		expect(parseReport({ ...good, runs: [{ ...good.runs[0], place: 'moon' }] })).toBeNull();
		expect(parseReport({ ...good, runs: [{ ...good.runs[0], totalSeconds: -1 }] })).toBeNull();
		expect(parseReport({ ...good, sessions: [{ ...good.sessions[0], price: undefined }] })).toBeNull();
		expect(parseReport({ ...good, version: 2 })).toBeNull();
	});

	it('merges reports from the phone and the laptop', () => {
		const merged = mergeReports([good as BenchReport, good as BenchReport]);
		expect(merged.runs).toHaveLength(2);
		expect(merged.sessions).toHaveLength(2);
	});
});

/** A WAV file with one fmt chunk and one data chunk. */
function wav(format: number, bits: number, channels: number, samples: number[], extensible = false): Uint8Array {
	const width = bits / 8;
	const fmtSize = extensible ? 40 : 16;
	const dataSize = samples.length * width;
	const bytes = new Uint8Array(12 + 8 + fmtSize + 8 + dataSize);
	const v = new DataView(bytes.buffer);
	const put = (at: number, text: string) => [...text].forEach((ch, i) => (bytes[at + i] = ch.charCodeAt(0)));
	put(0, 'RIFF');
	v.setUint32(4, bytes.length - 8, true);
	put(8, 'WAVE');
	put(12, 'fmt ');
	v.setUint32(16, fmtSize, true);
	v.setUint16(20, extensible ? 0xfffe : format, true);
	v.setUint16(22, channels, true);
	v.setUint32(24, 44100, true);
	v.setUint16(34, bits, true);
	if (extensible) v.setUint16(20 + 24, format, true);
	const data = 20 + fmtSize;
	put(data, 'data');
	v.setUint32(data + 4, dataSize, true);
	samples.forEach((s, i) => {
		const at = data + 8 + i * width;
		if (format === 3) v.setFloat32(at, s, true);
		else if (bits === 16) v.setInt16(at, Math.round(s * 32767), true);
		else {
			const n = Math.round(s * 8388607);
			v.setUint8(at, n & 0xff);
			v.setUint8(at + 1, (n >> 8) & 0xff);
			v.setInt8(at + 2, n >> 16);
		}
	});
	return bytes;
}

describe('decodeWav', () => {
	it('reads 32-bit float, plain and extensible, splitting the channels', () => {
		for (const extensible of [false, true]) {
			const pcm = decodeWav(wav(3, 32, 2, [0.5, -0.5, 0.25, -0.25], extensible));
			expect(pcm?.rate).toBe(44100);
			expect(Array.from(pcm!.channels[0])).toEqual([0.5, 0.25]);
			expect(Array.from(pcm!.channels[1])).toEqual([-0.5, -0.25]);
		}
	});

	it('reads 16 and 24-bit integers', () => {
		expect(decodeWav(wav(1, 16, 1, [0.5]))!.channels[0][0]).toBeCloseTo(0.5, 3);
		expect(decodeWav(wav(1, 24, 1, [-0.5]))!.channels[0][0]).toBeCloseTo(-0.5, 5);
	});

	it('refuses what is not a WAV it can read', () => {
		expect(decodeWav(new Uint8Array([1, 2, 3]))).toBeNull();
		expect(decodeWav(wav(2, 16, 1, [0]))).toBeNull();
	});
});
