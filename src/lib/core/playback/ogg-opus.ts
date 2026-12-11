/**
 * Reads an Ogg Opus stem file (the rented GPU writes every stem as Ogg Opus, docs/rented-gpu.md)
 * into its Opus packets, each with the sample it starts at, so a device can decode just the part
 * of a song it is about to play instead of the whole file (thread "Fix slow, choppy playback on
 * phone", 2026-12-11: one 4:24 song decoded whole took about 1.6 GB in the tab).
 *
 * Ogg pages and lacing: RFC 3533 (https://www.rfc-editor.org/rfc/rfc3533). Opus in Ogg, the
 * OpusHead header and pre-skip: RFC 7845 (https://www.rfc-editor.org/rfc/rfc7845). A packet's
 * length in samples comes from its first byte, the TOC: RFC 6716 section 3.1
 * (https://www.rfc-editor.org/rfc/rfc6716#section-3.1). Opus always decodes at 48 kHz.
 */

/** Opus decodes at 48 kHz whatever the original rate was (RFC 7845 section 5.1). */
export const OPUS_RATE = 48000;

/**
 * A stem's packets as a table over the file's own bytes: no copy of a packet and no object per
 * packet. A 4:24 stem has about 13,000 packets; held as one small array each they took about 80 MB
 * for seven stems in Chromium (our own measurement, thread "Fix slow, choppy playback on phone",
 * 2026-12-11).
 */
export interface OggOpus {
	/** The OpusHead packet, which a decoder takes as its description. */
	head: Uint8Array;
	channels: number;
	/** Samples to drop at the start (RFC 7845 section 4.2). */
	preSkip: number;
	/** The song's length in samples, from the last page's granule position. */
	length: number;
	/** Audio packets in the file. */
	count: number;
	/**
	 * The first sample of each packet, counted from the start of the song (negative inside
	 * pre-skip), and one more entry where the last packet ends.
	 */
	starts: Int32Array;
	/** The file. */
	bytes: Uint8Array;
	/** Where each packet's bytes are in the file, and how many. */
	offsets: Uint32Array;
	sizes: Uint32Array;
	/** The few packets that cross from one page to the next, joined (RFC 3533 section 6). */
	joined: Map<number, Uint8Array>;
}

/** Packet `i`'s bytes: a view into the file. */
export function packetData(ogg: OggOpus, i: number): Uint8Array {
	return ogg.joined.get(i) ?? ogg.bytes.subarray(ogg.offsets[i], ogg.offsets[i] + ogg.sizes[i]);
}

/** Samples packet `i` decodes to. */
export function packetLength(ogg: OggOpus, i: number): number {
	return ogg.starts[i + 1] - ogg.starts[i];
}

const FRAME_SAMPLES = [
	// SILK-only, 10/20/40/60 ms, for NB, MB and WB.
	480, 960, 1920, 2880, 480, 960, 1920, 2880, 480, 960, 1920, 2880,
	// Hybrid, 10/20 ms, SWB and FB.
	480, 960, 480, 960,
	// CELT-only, 2.5/5/10/20 ms, NB, WB, SWB and FB.
	120, 240, 480, 960, 120, 240, 480, 960, 120, 240, 480, 960, 120, 240, 480, 960
];

/** Samples one Opus packet decodes to, from its TOC byte and frame count (RFC 6716 section 3.1). */
export function packetSamples(packet: Uint8Array): number {
	if (packet.length === 0) return 0;
	const toc = packet[0];
	const frame = FRAME_SAMPLES[toc >> 3];
	const code = toc & 3;
	if (code === 0) return frame;
	if (code === 1 || code === 2) return frame * 2;
	return packet.length > 1 ? frame * (packet[1] & 0x3f) : 0;
}

/** True for the bytes of an Ogg Opus file: the first page starts "OggS" and holds "OpusHead". */
export function isOggOpus(bytes: Uint8Array): boolean {
	if (bytes.length < 36 || text(bytes, 0, 4) !== 'OggS') return false;
	const segments = bytes[26];
	return text(bytes, 27 + segments, 8) === 'OpusHead';
}

function text(bytes: Uint8Array, at: number, length: number): string {
	return String.fromCharCode(...bytes.subarray(at, at + length));
}

/**
 * The packets of an Ogg Opus file with their sample positions. Throws on a file that is not Ogg
 * Opus. Packets stay in `bytes`; only one that crosses a page is copied.
 */
export function readOggOpus(bytes: Uint8Array): OggOpus {
	if (!isOggOpus(bytes)) throw new Error('not an Ogg Opus file');
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const offsets: number[] = [];
	const sizes: number[] = [];
	const joined = new Map<number, Uint8Array>();
	let lastGranule = 0;
	// The packet being read: where it starts in this page and its bytes so far, or its pieces from
	// earlier pages when it crosses one.
	let from = -1;
	let size = 0;
	let pieces: Uint8Array[] | null = null;
	let at = 0;
	while (at + 27 <= bytes.length) {
		if (text(bytes, at, 4) !== 'OggS') throw new Error(`Ogg page expected at byte ${at}`);
		const granule = Number(view.getBigInt64(at + 6, true));
		const count = bytes[at + 26];
		let body = at + 27 + count;
		for (let i = 0; i < count; i++) {
			const lace = bytes[at + 27 + i];
			if (from < 0) from = body;
			size += lace;
			body += lace;
			// A lacing value under 255 ends a packet (RFC 3533 section 6).
			if (lace < 255) {
				if (pieces) {
					joined.set(offsets.length, join([...pieces, bytes.subarray(from, from + size)]));
					pieces = null;
				}
				offsets.push(from);
				sizes.push(size);
				from = -1;
				size = 0;
			}
		}
		// A packet still open at the end of the page carries on in the next one.
		if (from >= 0) {
			(pieces ??= []).push(bytes.subarray(from, from + size));
			from = -1;
			size = 0;
		}
		if (granule >= 0) lastGranule = granule;
		at = body;
	}
	if (offsets.length < 2) throw new Error('Ogg Opus headers missing');
	const head = bytes.subarray(offsets[0], offsets[0] + sizes[0]);
	const channels = head[9];
	const preSkip = head[10] | (head[11] << 8);
	// The first two packets are the OpusHead and OpusTags headers (RFC 7845 section 3).
	const total = offsets.length - 2;
	const ogg: OggOpus = {
		head: joined.get(0) ?? head,
		channels,
		preSkip,
		length: 0,
		count: total,
		starts: new Int32Array(total + 1),
		bytes,
		offsets: Uint32Array.from(offsets.slice(2)),
		sizes: Uint32Array.from(sizes.slice(2)),
		joined: new Map([...joined].filter(([i]) => i >= 2).map(([i, data]) => [i - 2, data]))
	};
	let sample = -preSkip;
	for (let i = 0; i < total; i++) {
		ogg.starts[i] = sample;
		sample += packetSamples(packetData(ogg, i));
	}
	ogg.starts[total] = sample;
	ogg.length = Math.max(0, Math.min(sample, lastGranule - preSkip));
	return ogg;
}

function join(parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}

/**
 * Samples decoded before a jump and thrown away, so the decoder has settled when the wanted part
 * begins: RFC 7845 section 4.6 recommends at least 80 ms (3840 samples).
 */
export const PRE_ROLL = 3840;

/** The index of the first packet to decode for audio from `sample` on, with pre-roll. */
export function firstPacketFor(ogg: Pick<OggOpus, 'starts' | 'count'>, sample: number): number {
	const from = sample - PRE_ROLL;
	let low = 0;
	let high = ogg.count - 1;
	// The last packet that starts at or before `from`.
	while (low < high) {
		const mid = (low + high + 1) >> 1;
		if (ogg.starts[mid] <= from) low = mid;
		else high = mid - 1;
	}
	return Math.max(0, low);
}
