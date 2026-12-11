import { describe, expect, it } from 'vitest';
import { firstPacketFor, isOggOpus, packetData, packetLength, packetSamples, PRE_ROLL, readOggOpus } from './ogg-opus.ts';

/**
 * One Ogg page holding these packets whole (RFC 3533), with this granule position. With `open`,
 * the last packet carries on into the next page: its lacing ends on 255 with no value after it.
 */
function page(packets: Uint8Array[], granule: number, open = false): Uint8Array {
	const lacing: number[] = [];
	for (const p of packets) {
		let left = p.length;
		while (left >= 255) {
			lacing.push(255);
			left -= 255;
		}
		lacing.push(left);
	}
	if (open && lacing.at(-1) === 0) lacing.pop();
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
	return join([page([head(preSkip)], 0), page([tags], 0), page(packets.slice(0, 2), 2 * 960), page(packets.slice(2), audio)]);
}

function join(parts: Uint8Array[]): Uint8Array {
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
		const table = Array.from({ length: ogg.count }, (_, i) => [ogg.starts[i], packetLength(ogg, i), packetData(ogg, i).length]);
		expect(table).toEqual([
			[-312, 960, 10],
			[648, 960, 300],
			[1608, 960, 10],
			[2568, 960, 10]
		]);
		// Views into the file, not copies.
		expect(packetData(ogg, 1).buffer).toBe(ogg.bytes.buffer);
		expect(ogg.joined.size).toBe(0);
		// The last granule (4 x 960) less pre-skip.
		expect(ogg.length).toBe(4 * 960 - 312);
	});

	it('joins a packet that carries on into the next page', () => {
		const long = frame20(300);
		// The first page ends inside the packet: a lacing value of 255 with no smaller one after it.
		const first = page([long.subarray(0, 255)], -1, true);
		const rest = page([long.subarray(255)], 960);
		const ogg = readOggOpus(join([page([head(0)], 0), page([tags], 0), first, rest, page([frame20()], 1920)]));
		expect(ogg.count).toBe(2);
		expect([...packetData(ogg, 0)]).toEqual([...long]);
		expect(ogg.starts[1]).toBe(960);
	});

	it('knows an Ogg Opus file from anything else', () => {
		expect(isOggOpus(file([frame20()]))).toBe(true);
		expect(isOggOpus(new Uint8Array(40))).toBe(false);
		expect(() => readOggOpus(new Uint8Array(40))).toThrow();
	});
});

describe('firstPacketFor', () => {
	it('starts decoding at least 80 ms before the wanted sample', () => {
		const table = { count: 100, starts: Int32Array.from({ length: 101 }, (_, i) => i * 960 - 312) };
		const first = firstPacketFor(table, 20_000);
		expect(table.starts[first]).toBeLessThanOrEqual(20_000 - PRE_ROLL);
		expect(table.starts[first + 1]).toBeGreaterThan(20_000 - PRE_ROLL);
		expect(firstPacketFor(table, 0)).toBe(0);
	});
});
