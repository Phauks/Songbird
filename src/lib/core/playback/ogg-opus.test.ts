import { describe, expect, it } from 'vitest';
import { firstPacketFor, isOggOpus, packetSamples, PRE_ROLL, readOggOpus } from './ogg-opus.ts';

/** One Ogg page holding these packets whole (RFC 3533), with this granule position. */
function page(packets: Uint8Array[], granule: number): Uint8Array {
	const lacing: number[] = [];
	for (const p of packets) {
		let left = p.length;
		while (left >= 255) {
			lacing.push(255);
			left -= 255;
		}
		lacing.push(left);
	}
	const body = packets.reduce((sum, p) => sum + p.length, 0);
	const out = new Uint8Array(27 + lacing.length + body);
	out.set([0x4f, 0x67, 0x67, 0x53]);
	new DataView(out.buffer).setBigInt64(6, BigInt(granule), true);
	out[26] = lacing.length;
	out.set(lacing, 27);
	let at = 27 + lacing.length;
	for (const p of packets) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

const head = (preSkip: number) => {
	const bytes = new Uint8Array(19);
	bytes.set([...'OpusHead'].map((c) => c.charCodeAt(0)));
	bytes[8] = 1;
	bytes[9] = 2;
	bytes[10] = preSkip & 0xff;
	bytes[11] = preSkip >> 8;
	return bytes;
};
const tags = new Uint8Array([...'OpusTags'].map((c) => c.charCodeAt(0)));
/** A CELT fullband 20 ms packet (config 31, one frame): 960 samples. */
const frame20 = (size = 10) => new Uint8Array(size).fill(1).map((v, i) => (i === 0 ? (31 << 3) | 0 : v));

function file(packets: Uint8Array[], preSkip = 312) {
	const audio = packets.length * 960;
	const parts = [page([head(preSkip)], 0), page([tags], 0), page(packets.slice(0, 2), 2 * 960), page(packets.slice(2), audio)];
	const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

describe('packetSamples', () => {
	it('reads the frame size and count from the TOC byte', () => {
		expect(packetSamples(new Uint8Array([(31 << 3) | 0]))).toBe(960);
		expect(packetSamples(new Uint8Array([(31 << 3) | 1]))).toBe(1920);
		expect(packetSamples(new Uint8Array([(16 << 3) | 0]))).toBe(120);
		expect(packetSamples(new Uint8Array([(3 << 3) | 3, 3]))).toBe(3 * 2880);
		expect(packetSamples(new Uint8Array([]))).toBe(0);
	});
});

describe('readOggOpus', () => {
	it('gives every audio packet with its start after pre-skip, and the song length', () => {
		const packets = [frame20(), frame20(300), frame20(), frame20()];
		const ogg = readOggOpus(file(packets, 312));
		expect(ogg.channels).toBe(2);
		expect(ogg.preSkip).toBe(312);
		expect(ogg.packets.map((p) => [p.start, p.samples, p.data.length])).toEqual([
			[-312, 960, 10],
			[648, 960, 300],
			[1608, 960, 10],
			[2568, 960, 10]
		]);
		// The last granule (4 x 960) less pre-skip.
		expect(ogg.length).toBe(4 * 960 - 312);
	});

	it('knows an Ogg Opus file from anything else', () => {
		expect(isOggOpus(file([frame20()]))).toBe(true);
		expect(isOggOpus(new Uint8Array(40))).toBe(false);
		expect(() => readOggOpus(new Uint8Array(40))).toThrow();
	});
});

describe('firstPacketFor', () => {
	it('starts decoding at least 80 ms before the wanted sample', () => {
		const packets = Array.from({ length: 100 }, (_, i) => ({ data: new Uint8Array(1), start: i * 960 - 312, samples: 960 }));
		const first = firstPacketFor(packets, 20_000);
		expect(packets[first].start).toBeLessThanOrEqual(20_000 - PRE_ROLL);
		expect(packets[first + 1].start).toBeGreaterThan(20_000 - PRE_ROLL);
		expect(firstPacketFor(packets, 0)).toBe(0);
	});
});
