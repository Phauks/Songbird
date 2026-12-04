/**
 * The song prep comparison test (Trevor, 2026-12-04: "test on the phone and see delta between
 * local and vast running"). The same songs go through each place a job can run (this device, a
 * rented GPU), and this file turns the measured runs into one row per device and place: time,
 * cost and quality, plus the difference between places.
 *
 * Pure TypeScript, so the phone lab can use it (the laptop runner, `scripts/bench-prep.ts`, was
 * removed with local song prep).
 * Design and reasoning: the "Songbird on a phone" design doc (docs/benchmark.md links it).
 */
/**
 * Where a song was separated. The same ids as the separation job's places in the placement rule
 * (`PLACES.separation`, PR 50), kept here as plain strings so this file does not wait for it.
 */
export type BenchPlace = 'local' | 'remote-gpu';

/** The parts of one song's time to stems. Steps a place does not have are left out. */
export interface BenchSteps {
	/** Sending the recording to the rented machine. */
	upload?: number;
	/** Waiting for the rented machine to take the job (not its first start, see BenchSession). */
	wait?: number;
	/** The separation itself. */
	separate: number;
	/** Bringing the stems back. */
	download?: number;
}

/** One song through one place, as a runner measured it. Seconds unless the name says otherwise. */
export interface BenchRun {
	songId: string;
	/** Length of the recording. */
	songSeconds: number;
	/** Which set the song is from: `quality` clips have a clean vocal to compare against. */
	set: 'quality' | 'timing';
	/** A name for the device the run started on: "laptop", "pixel-8" and so on. */
	device: string;
	place: BenchPlace;
	/** Position in the run order, from 0, so heat build-up can be seen. */
	order: number;
	/** Wall clock from start to stems on the device. */
	totalSeconds: number;
	steps: BenchSteps;
	bytesUp: number;
	bytesDown: number;
	/** The engine, model and hash the stems were made with (StemPackage.model_tag). */
	modelTag: string;
	/** Vocal stem against the clean vocal, in dB (only for songs that come with one). */
	vocalSdrDb?: number;
	/** Vocal stem against the first place's vocal stem for the same song, in dB (agreementDb). */
	agreementDb?: number;
	/** Battery percent at the start and end of this song, when the device reports it. */
	batteryStart?: number;
	batteryEnd?: number;
	/** Set when the song failed; its numbers are then not counted. */
	error?: string;
}

/** What a rented machine costs, as its offer states it (Vast.ai `dph_total` and bandwidth prices). */
export interface RentedPrice {
	dollarsPerHour: number;
	dollarsPerTbUp: number;
	dollarsPerTbDown: number;
}

/** One rented machine for one test run: how long it took to start, and its price. */
export interface BenchSession {
	device: string;
	place: BenchPlace;
	/** From asking for the machine to its first job being accepted. */
	startSeconds: number;
	price: RentedPrice;
	/** The offer's GPU, for the report: "RTX 3060". */
	gpu?: string;
}

/** A whole test run, as saved to JSON and merged from several devices. */
export interface BenchReport {
	version: 1;
	runs: BenchRun[];
	sessions: BenchSession[];
}

/** The usual night the per-night costs are worked out for (our own assumption, see the design doc). */
export const NIGHT = { songs: 40, hours: 4 } as const;

/** Middle value; the mean of the middle two for an even count. NaN when empty. */
export function median(values: readonly number[]): number {
	if (values.length === 0) return Number.NaN;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = sorted.length >> 1;
	return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Signal-to-distortion ratio in dB of `estimate` against `reference`, over every channel, as
 * 10·log10(Σ s² / Σ (s − ŝ)²). This is the plain SDR used in source separation papers (Vincent et
 * al., IEEE TASLP 2006, without the allowed-distortion filter of BSS Eval, so it is a little
 * stricter). Only the shorter length is compared. Infinity when they are identical; NaN when the
 * reference is silent.
 */
export function sdrDb(reference: readonly Float32Array[], estimate: readonly Float32Array[]): number {
	let signal = 0;
	let error = 0;
	const channels = Math.min(reference.length, estimate.length);
	for (let c = 0; c < channels; c++) {
		const s = reference[c];
		const e = estimate[c];
		const n = Math.min(s.length, e.length);
		for (let i = 0; i < n; i++) {
			signal += s[i] * s[i];
			const d = s[i] - e[i];
			error += d * d;
		}
	}
	if (signal === 0) return Number.NaN;
	if (error === 0) return Number.POSITIVE_INFINITY;
	return 10 * Math.log10(signal / error);
}

/**
 * How closely two places' stems agree, in dB: the same sum as sdrDb with one place as the
 * reference. The earlier remote GPU spike matched the local stems at 79 to 84 dB (songbird-hardware
 * notes); far below that means the two sides did not run the same engine build.
 */
export const agreementDb = sdrDb;

/** Below this the report warns that the two places' stems are not the same (our own threshold). */
export const SAME_RESULT_DB = 60;

/** Seconds of work per second of song, the unit song prep uses to guess progress. */
export function speedFactor(run: Pick<BenchRun, 'totalSeconds' | 'songSeconds'>): number {
	return run.songSeconds > 0 ? run.totalSeconds / run.songSeconds : Number.NaN;
}

/** Seconds the rented machine was busy with this song (upload, wait, separation and download). */
export function busySeconds(steps: BenchSteps): number {
	return (steps.upload ?? 0) + (steps.wait ?? 0) + steps.separate + (steps.download ?? 0);
}

/** Dollars for moving these bytes at this price. Terabytes are 10^12 bytes, as Vast states them. */
export function bandwidthDollars(bytesUp: number, bytesDown: number, price: RentedPrice): number {
	return (bytesUp * price.dollarsPerTbUp + bytesDown * price.dollarsPerTbDown) / 1e12;
}

/** What one song adds to the bill: the machine's busy time and the bytes moved. Local songs cost 0. */
export function songDollars(run: BenchRun, price: RentedPrice | undefined): number {
	if (run.place === 'local' || !price) return 0;
	return (busySeconds(run.steps) * price.dollarsPerHour) / 3600 + bandwidthDollars(run.bytesUp, run.bytesDown, price);
}

/**
 * A night's bill for a rented machine, two ways: rented only while songs are being prepared
 * (start once, then each song's busy time), or kept on for the whole night. Both add every song's
 * bandwidth. Our own model of Vast's billing: compute per second while active, bandwidth per byte
 * (https://docs.vast.ai/guides/reference/billing); storage is inside `dph_total`.
 */
export function nightDollars(
	perSong: { busySeconds: number; bandwidthDollars: number },
	session: Pick<BenchSession, 'startSeconds' | 'price'>,
	night: { songs: number; hours: number } = NIGHT
): { whilePreparing: number; keptOn: number } {
	const rate = session.price.dollarsPerHour / 3600;
	const bandwidth = perSong.bandwidthDollars * night.songs;
	return {
		whilePreparing: (session.startSeconds + perSong.busySeconds * night.songs) * rate + bandwidth,
		keptOn: night.hours * 3600 * rate + bandwidth
	};
}

/** One device and place, added up. Medians, so one slow song does not move the row. */
export interface BenchRow {
	device: string;
	place: BenchPlace;
	songs: number;
	failed: number;
	/** Median time to stems, timing set only (short quality clips mostly measure start-up). */
	totalSeconds: number;
	speedFactor: number;
	/** Median vocal SDR, quality set only. */
	vocalSdrDb: number;
	/** Median agreement with the first place's stems; NaN for the first place itself. */
	agreementDb: number;
	/** Machine start, once per night. 0 for local. */
	startSeconds: number;
	/** Median dollars per song. */
	songDollars: number;
	night: { whilePreparing: number; keptOn: number };
	/** Speed factor of the last timing song over the first: above 1 means it slowed down. */
	slowdown: number;
	/** Battery percent used per song, median, when reported. */
	batteryPerSong: number;
	modelTags: string[];
	gpu?: string;
}

const key = (device: string, place: BenchPlace) => `${device}\u0000${place}`;

/** Adds the runs up into one row per device and place, in the order they first appear. */
export function summarize(report: BenchReport, night: { songs: number; hours: number } = NIGHT): BenchRow[] {
	const groups = new Map<string, BenchRun[]>();
	for (const run of report.runs) {
		const k = key(run.device, run.place);
		groups.set(k, [...(groups.get(k) ?? []), run]);
	}
	const rows: BenchRow[] = [];
	for (const runs of groups.values()) {
		const { device, place } = runs[0];
		const session = report.sessions.find((s) => s.device === device && s.place === place);
		const ok = runs.filter((run) => !run.error);
		const timing = ok.filter((run) => run.set === 'timing').sort((a, b) => a.order - b.order);
		const quality = ok.filter((run) => run.set === 'quality');
		const priced = timing.length ? timing : ok;
		const busy = median(priced.map((run) => busySeconds(run.steps)));
		const bandwidth = session ? median(priced.map((run) => bandwidthDollars(run.bytesUp, run.bytesDown, session.price))) : 0;
		const battery = ok
			.filter((run) => run.batteryStart !== undefined && run.batteryEnd !== undefined)
			.map((run) => (run.batteryStart as number) - (run.batteryEnd as number));
		rows.push({
			device,
			place,
			songs: ok.length,
			failed: runs.length - ok.length,
			totalSeconds: median(timing.map((run) => run.totalSeconds)),
			speedFactor: median(timing.map(speedFactor)),
			vocalSdrDb: median(quality.flatMap((run) => (run.vocalSdrDb === undefined ? [] : [run.vocalSdrDb]))),
			agreementDb: median(ok.flatMap((run) => (run.agreementDb === undefined ? [] : [run.agreementDb]))),
			startSeconds: place === 'local' || !session ? 0 : session.startSeconds,
			songDollars: place === 'local' ? 0 : median(priced.map((run) => songDollars(run, session?.price))),
			night:
				place === 'local' || !session || priced.length === 0
					? { whilePreparing: 0, keptOn: 0 }
					: nightDollars({ busySeconds: busy, bandwidthDollars: bandwidth }, session, night),
			slowdown: timing.length >= 2 ? speedFactor(timing[timing.length - 1]) / speedFactor(timing[0]) : Number.NaN,
			batteryPerSong: median(battery),
			modelTags: [...new Set(ok.map((run) => run.modelTag))],
			gpu: session?.gpu
		});
	}
	return rows;
}

/** The difference the test is for: a rented GPU against this device alone, on one device. */
export interface BenchDelta {
	device: string;
	/** Local time over rented time: 3 means the rented GPU is three times faster. */
	speedup: number;
	/** Seconds saved per song by renting (negative when local is faster). */
	secondsSaved: number;
	/** Rented quality minus local quality, in dB (0 when both ran the same model build). */
	sdrDifferenceDb: number;
	/** Extra dollars per night for renting only while preparing. */
	nightDollars: number;
	/** The two places used different separation models (the part of the tag after the slash). */
	modelsDiffer: boolean;
	/**
	 * The two places used different engine builds (the part before the slash). Expected for now:
	 * there is no audio.cpp GPU image for the pinned v0.9.7, so the rented side runs a daily build
	 * (rented GPU thread, PR 53). Shown so a quality difference can be read in that light.
	 */
	enginesDiffer: boolean;
}

/** Splits a model tag such as "audio.cpp@v0.9.7/htdemucs@b0f532ac" into its engine and model parts. */
export function splitModelTag(tag: string): { engine: string; model: string } {
	const slash = tag.indexOf('/');
	return slash < 0 ? { engine: '', model: tag } : { engine: tag.slice(0, slash), model: tag.slice(slash + 1) };
}

const partsOf = (tags: readonly string[], part: 'engine' | 'model') => [...new Set(tags.map((t) => splitModelTag(t)[part]))].sort().join();

/** One delta per device that has both a local row and a rented GPU row. */
export function compare(rows: readonly BenchRow[]): BenchDelta[] {
	const out: BenchDelta[] = [];
	for (const local of rows.filter((row) => row.place === 'local')) {
		const rented = rows.find((row) => row.device === local.device && row.place === 'remote-gpu');
		if (!rented) continue;
		out.push({
			device: local.device,
			speedup: local.totalSeconds / rented.totalSeconds,
			secondsSaved: local.totalSeconds - rented.totalSeconds,
			sdrDifferenceDb: rented.vocalSdrDb - local.vocalSdrDb,
			nightDollars: rented.night.whilePreparing,
			modelsDiffer: partsOf(local.modelTags, 'model') !== partsOf(rented.modelTags, 'model'),
			enginesDiffer: partsOf(local.modelTags, 'engine') !== partsOf(rented.modelTags, 'engine')
		});
	}
	return out;
}

const PLACES: readonly BenchPlace[] = ['local', 'remote-gpu'];
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const nonNegative = (v: unknown): v is number => num(v) && v >= 0;
const optional = (v: unknown, check: (v: unknown) => boolean) => v === undefined || check(v);

function parseSteps(value: unknown): BenchSteps | null {
	if (typeof value !== 'object' || value === null) return null;
	const s = value as Record<string, unknown>;
	if (!nonNegative(s.separate)) return null;
	for (const name of ['upload', 'wait', 'download']) if (!optional(s[name], nonNegative)) return null;
	return {
		separate: s.separate,
		...(s.upload !== undefined && { upload: s.upload as number }),
		...(s.wait !== undefined && { wait: s.wait as number }),
		...(s.download !== undefined && { download: s.download as number })
	};
}

function parseRun(value: unknown): BenchRun | null {
	if (typeof value !== 'object' || value === null) return null;
	const r = value as Record<string, unknown>;
	if (typeof r.songId !== 'string' || typeof r.device !== 'string' || typeof r.modelTag !== 'string') return null;
	if (!PLACES.includes(r.place as BenchPlace) || (r.set !== 'quality' && r.set !== 'timing')) return null;
	if (![r.songSeconds, r.order, r.totalSeconds, r.bytesUp, r.bytesDown].every(nonNegative)) return null;
	if (![r.vocalSdrDb, r.agreementDb, r.batteryStart, r.batteryEnd].every((v) => optional(v, num))) return null;
	if (!optional(r.error, (v) => typeof v === 'string')) return null;
	const steps = parseSteps(r.steps);
	if (!steps) return null;
	return {
		songId: r.songId,
		songSeconds: r.songSeconds as number,
		set: r.set,
		device: r.device,
		place: r.place as BenchPlace,
		order: r.order as number,
		totalSeconds: r.totalSeconds as number,
		steps,
		bytesUp: r.bytesUp as number,
		bytesDown: r.bytesDown as number,
		modelTag: r.modelTag,
		...(r.vocalSdrDb !== undefined && { vocalSdrDb: r.vocalSdrDb as number }),
		...(r.agreementDb !== undefined && { agreementDb: r.agreementDb as number }),
		...(r.batteryStart !== undefined && { batteryStart: r.batteryStart as number }),
		...(r.batteryEnd !== undefined && { batteryEnd: r.batteryEnd as number }),
		...(r.error !== undefined && { error: r.error as string })
	};
}

function parseSession(value: unknown): BenchSession | null {
	if (typeof value !== 'object' || value === null) return null;
	const s = value as Record<string, unknown>;
	const p = s.price as Record<string, unknown> | undefined;
	if (typeof s.device !== 'string' || !PLACES.includes(s.place as BenchPlace) || !nonNegative(s.startSeconds)) return null;
	if (typeof p !== 'object' || p === null || ![p.dollarsPerHour, p.dollarsPerTbUp, p.dollarsPerTbDown].every(nonNegative)) return null;
	if (!optional(s.gpu, (v) => typeof v === 'string')) return null;
	return {
		device: s.device,
		place: s.place as BenchPlace,
		startSeconds: s.startSeconds as number,
		price: { dollarsPerHour: p.dollarsPerHour as number, dollarsPerTbUp: p.dollarsPerTbUp as number, dollarsPerTbDown: p.dollarsPerTbDown as number },
		...(s.gpu !== undefined && { gpu: s.gpu as string })
	};
}

/** Reads a saved report (from this device or another). Anything malformed refuses the whole file. */
export function parseReport(value: unknown): BenchReport | null {
	if (typeof value !== 'object' || value === null) return null;
	const r = value as Record<string, unknown>;
	if (r.version !== 1 || !Array.isArray(r.runs) || !Array.isArray(r.sessions)) return null;
	const runs = r.runs.map(parseRun);
	const sessions = r.sessions.map(parseSession);
	if (runs.some((run) => !run) || sessions.some((s) => !s)) return null;
	return { version: 1, runs: runs as BenchRun[], sessions: sessions as BenchSession[] };
}

/** Puts reports from several devices together, for one table with the phone and the laptop. */
export function mergeReports(reports: readonly BenchReport[]): BenchReport {
	return { version: 1, runs: reports.flatMap((r) => r.runs), sessions: reports.flatMap((r) => r.sessions) };
}

/** A decoded WAV file: one Float32Array per channel, samples from -1 to 1. */
export interface Pcm {
	rate: number;
	channels: Float32Array[];
}

/**
 * Reads a WAV file: 16, 24 or 32-bit integer PCM or 32-bit float, plain or WAVE_FORMAT_EXTENSIBLE
 * (the processor writes 32-bit float stems; the MIR-1K test clips are extensible float). Returns
 * null for anything else.
 */
export function decodeWav(bytes: Uint8Array): Pcm | null {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
	if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
	let format = 0;
	let channels = 0;
	let rate = 0;
	let bits = 0;
	let data: Uint8Array | null = null;
	for (let at = 12; at + 8 <= bytes.length; ) {
		const id = tag(at);
		const size = view.getUint32(at + 4, true);
		const body = at + 8;
		if (id === 'fmt ' && size >= 16) {
			format = view.getUint16(body, true);
			channels = view.getUint16(body + 2, true);
			rate = view.getUint32(body + 4, true);
			bits = view.getUint16(body + 14, true);
			// WAVE_FORMAT_EXTENSIBLE: the real format is the first two bytes of the sub-format GUID.
			if (format === 0xfffe && size >= 40) format = view.getUint16(body + 24, true);
		} else if (id === 'data') {
			data = bytes.subarray(body, Math.min(body + size, bytes.length));
		}
		at = body + size + (size % 2);
	}
	if (!data || channels === 0 || rate === 0) return null;
	const float = format === 3 && bits === 32;
	const int = format === 1 && (bits === 16 || bits === 24 || bits === 32);
	if (!float && !int) return null;
	const width = bits / 8;
	const frames = Math.floor(data.length / (width * channels));
	const out = Array.from({ length: channels }, () => new Float32Array(frames));
	const d = new DataView(data.buffer, data.byteOffset, data.byteLength);
	for (let i = 0; i < frames; i++)
		for (let c = 0; c < channels; c++) {
			const at = (i * channels + c) * width;
			let v: number;
			if (float) v = d.getFloat32(at, true);
			else if (bits === 16) v = d.getInt16(at, true) / 32768;
			else if (bits === 32) v = d.getInt32(at, true) / 2147483648;
			else v = ((d.getUint8(at) | (d.getUint8(at + 1) << 8) | (d.getInt8(at + 2) << 16)) / 8388608);
			out[c][i] = v;
		}
	return { rate, channels: out };
}
