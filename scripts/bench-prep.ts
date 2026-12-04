// Song prep comparison test: the same songs through each place vocal removal can run, with time,
// cost and quality side by side (Trevor, 2026-12-04: "see delta between local and vast running").
// docs/benchmark.md explains the song sets and the measures; the rules are src/lib/core/prep/bench.ts.
//
//   bun run bench --quality <dir> --timing <dir> [--places local,remote-gpu] [--device laptop]
//     [--models .box-data/models] [--out bench-results] [--merge phone.json ...] [--limit 5]
//
// --quality is a folder with mixes/ and, optionally, vocals/ holding WAV files of the same names;
// vocals/ should be the singer recorded alone (docs/benchmark.md says which sets qualify). Every
// later place is also checked against the first place's vocal stems. --timing is a folder of full-length songs in any
// format the processor reads. Every song is separated into a fresh, empty cache so nothing is
// served from an earlier run. --merge adds reports saved on other devices (the phone lab) to the
// table. `remote-gpu` rents one machine for the whole run (box/rented-gpu.ts) and deletes it at the end.
import { parseArgs } from 'node:util';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { findTool } from '../box/prep-setup.ts';
import { runProcessor } from '../box/separator.ts';
import { gpuProviders } from '../box/gpu-providers.ts';
import { RentedGpu } from '../box/rented-gpu.ts';
import { MemorySecrets, OsSecrets } from '../box/secrets.ts';
import {
	compare,
	decodeWav,
	mergeReports,
	parseReport,
	sdrDb,
	summarize,
	type BenchPlace,
	type BenchReport,
	type BenchRow,
	type BenchRun,
	type BenchSession,
	type BenchSteps
} from '../src/lib/core/prep/bench.ts';
import type { StemPackage } from '../src/lib/core/prep/separation.ts';

const { values } = parseArgs({
	options: {
		quality: { type: 'string' },
		timing: { type: 'string' },
		places: { type: 'string', default: 'local' },
		device: { type: 'string', default: 'laptop' },
		models: { type: 'string', default: process.env.SONGBIRD_MODELS ?? '.box-data/models' },
		model: { type: 'string', default: 'htdemucs' },
		backend: { type: 'string', default: process.env.SONGBIRD_BACKEND ?? 'best' },
		out: { type: 'string', default: 'bench-results' },
		merge: { type: 'string', multiple: true, default: [] },
		limit: { type: 'string' }
	}
});

/** One song to separate: its file and, for the quality set, the clean vocal to compare against. */
interface BenchSong {
	id: string;
	path: string;
	set: 'quality' | 'timing';
	cleanVocal?: string;
}

/** What one place returns for one song. */
interface SeparatedSong {
	steps: BenchSteps;
	bytesUp: number;
	bytesDown: number;
	pkg: StemPackage;
	/** Folder holding the stem files named in `pkg.stems`. */
	dir: string;
}

/**
 * One place the test can run songs through. `start` is the once-a-night machine start (rented
 * places only); `separate` must not use any cache.
 */
interface BenchTarget {
	place: BenchPlace;
	start?(): Promise<Omit<BenchSession, 'device' | 'place'>>;
	separate(song: BenchSong, scratch: string): Promise<SeparatedSong>;
	stop?(): Promise<void>;
}

const AUDIO = new Set(['.wav', '.flac', '.mp3', '.m4a', '.ogg']);
const limit = values.limit ? Number(values.limit) : Number.POSITIVE_INFINITY;

function songs(): BenchSong[] {
	const out: BenchSong[] = [];
	if (values.quality) {
		const mixes = join(values.quality, 'mixes');
		const vocals = join(values.quality, 'vocals');
		for (const name of readdirSync(mixes).filter((n) => n.endsWith('.wav')).sort().slice(0, limit)) {
			const clean = join(vocals, name);
			out.push({ id: `quality/${name}`, path: join(mixes, name), set: 'quality', cleanVocal: existsSync(clean) ? clean : undefined });
		}
	}
	if (values.timing) {
		for (const name of readdirSync(values.timing).filter((n) => AUDIO.has(extname(n).toLowerCase())).sort().slice(0, limit))
			out.push({ id: `timing/${name}`, path: join(values.timing, name), set: 'timing' });
	}
	return out;
}

/** This device alone: the processor and audio.cpp, as song prep runs them. */
function localTarget(): BenchTarget {
	const bin = findTool('SONGBIRD_PROCESSOR', ['songbird-processor']);
	const engine = process.env.SONGBIRD_AUDIOCPP;
	return {
		place: 'local',
		async separate(song, scratch) {
			const cache = join(scratch, 'cache');
			const args = ['separate', '--input', song.path, '--cache', cache, '--models-dir', values.models!, '--model', values.model!, '--backend', values.backend!];
			if (engine) args.push('--engine', engine);
			const began = performance.now();
			const done = await runProcessor(bin, args);
			const seconds = (performance.now() - began) / 1000;
			if (!done.package) throw new Error('songbird-processor finished without a package');
			const pkg = done.package;
			return { steps: { separate: seconds }, bytesUp: 0, bytesDown: 0, pkg, dir: join(cache, pkg.input_sha256, pkg.model) };
		}
	};
}

/**
 * A rented GPU machine, rented the way the room server rents one (box/rented-gpu.ts) with its
 * failsafes and the host's limits, and always deleted at the end (also on Ctrl+C). The API key
 * comes from the system keychain or SONGBIRD_SECRET_VAST_API_KEY, VAST_AI_API_TOKEN or VAST_API_KEY; it is never
 * printed. Step times come from the processor's progress lines: upload, separate, download.
 */
function remoteGpuTarget(): BenchTarget {
	const bin = findTool('SONGBIRD_PROCESSOR', ['songbird-processor']);
	const dataDir = mkdtempSync(join(tmpdir(), 'songbird-bench-gpu-'));
	const key = process.env.VAST_AI_API_TOKEN || process.env.VAST_API_KEY;
	const secrets = key ? new MemorySecrets() : new OsSecrets();
	if (key) void secrets.set('vast-api-key', key);
	const gpu = new RentedGpu({
		dataDir,
		processorBin: bin,
		providers: gpuProviders,
		secrets,
		log: (message) => console.log(`[gpu] ${message}`)
	});
	let address = '';
	let linkDir = '';
	const stopOnExit = () => void gpu.stop('host').finally(() => process.exit(130));
	return {
		place: 'remote-gpu',
		async start() {
			process.once('SIGINT', stopOnExit);
			await gpu.update({ on: true, fallbackToLocal: false });
			const began = performance.now();
			const route = await gpu.route();
			if (route.place !== 'rented') {
				const problem = gpu.status().problem;
				throw new Error(`no rented machine: ${problem ? problem.code : route.place}`);
			}
			({ address, linkDir } = route);
			const m = gpu.status().machine;
			return {
				startSeconds: (performance.now() - began) / 1000,
				price: { dollarsPerHour: m?.dollarsPerHour ?? 0, dollarsPerTbUp: (m?.uploadDollarsPerGb ?? 0) * 1000, dollarsPerTbDown: (m?.downloadDollarsPerGb ?? 0) * 1000 },
				...(m?.gpu ? { gpu: m.gpu } : {})
			};
		},
		async separate(song, scratch) {
			const cache = join(scratch, 'cache');
			const args = ['separate', '--input', song.path, '--cache', cache, '--models-dir', values.models!, '--model', values.model!, '--remote', address, '--link', linkDir];
			const at: Record<string, number> = {};
			const bytes: Record<string, number> = {};
			gpu.jobStarted();
			let done;
			try {
				done = await runProcessor(bin, args, (event) => {
					if (event.event !== 'progress') return;
					at[event.stage] = performance.now();
					if (typeof event.bytes === 'number') bytes[event.stage] = event.bytes;
				});
			} catch (error) {
				gpu.jobFinished(null);
				throw error;
			}
			const end = performance.now();
			if (!done.package) throw new Error('songbird-processor finished without a package');
			const pkg = done.package;
			gpu.jobFinished(pkg.seconds);
			const span = (from: string, to: string | number) => (at[from] && (typeof to === 'number' || at[to]) ? ((typeof to === 'number' ? to : at[to]) - at[from]) / 1000 : 0);
			return {
				steps: { upload: span('upload', 'separate'), separate: span('separate', 'download'), download: span('download', at.check ?? end) },
				bytesUp: bytes.upload ?? 0,
				bytesDown: bytes.download ?? 0,
				pkg,
				dir: join(cache, pkg.input_sha256, pkg.model)
			};
		},
		async stop() {
			process.off('SIGINT', stopOnExit);
			await gpu.stop('host');
			const spent = gpu.status().spentTonight;
			console.log(`[gpu] machine deleted; spent about $${spent.toFixed(4)}`);
			rmSync(dataDir, { recursive: true, force: true });
		}
	};
}

function target(place: string): BenchTarget {
	if (place === 'local') return localTarget();
	if (place === 'remote-gpu') return remoteGpuTarget();
	throw new Error(`Unknown place "${place}". Use local or remote-gpu.`);
}

/** A vocal stem against a reference WAV, when both decode at the same rate. */
function compareVocal(song: BenchSong, reference: string | undefined, stem: string | undefined): number | undefined {
	if (!reference || !stem) return undefined;
	const ref = decodeWav(readFileSync(reference));
	const ours = decodeWav(readFileSync(stem));
	if (!ref || !ours || ref.rate !== ours.rate) {
		console.warn(`  ${song.id}: cannot compare the vocal (unreadable file or different sample rates)`);
		return undefined;
	}
	const db = sdrDb(ref.channels, ours.channels);
	return Number.isNaN(db) ? undefined : db;
}

/** Infinity (identical stems) is kept as a large finite number so the report stays valid JSON. */
const finite = (db: number | undefined) => (db === undefined ? undefined : Math.min(db, 200));

async function measure(): Promise<BenchReport> {
	const list = songs();
	const report: BenchReport = { version: 1, runs: [], sessions: [] };
	if (list.length === 0) return report;
	// The first place's vocal stems, kept so later places can be checked against them.
	const firstVocals = mkdtempSync(join(tmpdir(), 'songbird-bench-vocals-'));
	const firstVocal = new Map<string, string>();
	try {
		for (const place of values.places!.split(',').map((p) => p.trim()).filter(Boolean)) {
			const t = target(place);
			if (t.start) report.sessions.push({ device: values.device!, place: t.place, ...(await t.start()) });
			try {
				for (const [order, song] of list.entries()) {
					const scratch = mkdtempSync(join(tmpdir(), 'songbird-bench-'));
					const began = performance.now();
					const base = { songId: song.id, set: song.set, device: values.device!, place: t.place, order };
					try {
						const result = await t.separate(song, scratch);
						const run: BenchRun = {
							...base,
							songSeconds: result.pkg.seconds,
							totalSeconds: (performance.now() - began) / 1000,
							steps: result.steps,
							bytesUp: result.bytesUp,
							bytesDown: result.bytesDown,
							modelTag: result.pkg.model_tag
						};
						const stem = result.pkg.stems.vocals ? join(result.dir, result.pkg.stems.vocals) : undefined;
						const sdr = finite(compareVocal(song, song.cleanVocal, stem));
						if (sdr !== undefined) run.vocalSdrDb = sdr;
						const agreement = finite(compareVocal(song, firstVocal.get(song.id), stem));
						if (agreement !== undefined) run.agreementDb = agreement;
						if (stem && !firstVocal.has(song.id)) {
							const kept = join(firstVocals, `${order}.wav`);
							copyFileSync(stem, kept);
							firstVocal.set(song.id, kept);
						}
						report.runs.push(run);
						const notes = [sdr === undefined ? '' : `, vocal SDR ${sdr.toFixed(2)} dB`, agreement === undefined ? '' : `, matches the first place at ${agreement.toFixed(1)} dB`].join('');
						console.log(`${t.place} ${song.id}: ${run.totalSeconds.toFixed(1)} s for ${run.songSeconds.toFixed(1)} s${notes}`);
					} catch (error) {
						const message = error instanceof Error ? error.message : String(error);
						report.runs.push({ ...base, songSeconds: 0, totalSeconds: 0, steps: { separate: 0 }, bytesUp: 0, bytesDown: 0, modelTag: '', error: message });
						console.warn(`${t.place} ${song.id}: failed, ${message}`);
					} finally {
						rmSync(scratch, { recursive: true, force: true });
					}
				}
			} finally {
				await t.stop?.();
			}
		}
	} finally {
		rmSync(firstVocals, { recursive: true, force: true });
	}
	return report;
}

const fixed = (n: number, digits = 1) => (Number.isFinite(n) ? n.toFixed(digits) : '');
const dollars = (n: number) => (Number.isFinite(n) ? `$${n < 0.01 && n > 0 ? n.toFixed(4) : n.toFixed(2)}` : '');

/** The report as a Markdown table, for project files. */
function table(rows: BenchRow[]): string {
	const head = '| Device | Place | Songs (failed) | Time to stems, s | Speed factor | Vocal SDR, dB | Matches first place, dB | Machine start, s | $ per song | $ per night, while preparing | $ per night, kept on | Slowdown last vs first |';
	const line = '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';
	const body = rows.map((r) =>
		`| ${r.device} | ${r.place}${r.gpu ? ` (${r.gpu})` : ''} | ${r.songs} (${r.failed}) | ${fixed(r.totalSeconds)} | ${fixed(r.speedFactor, 2)} | ${fixed(r.vocalSdrDb, 2)} | ${fixed(r.agreementDb, 1)} | ${fixed(r.startSeconds, 0)} | ${dollars(r.songDollars)} | ${dollars(r.night.whilePreparing)} | ${dollars(r.night.keptOn)} | ${fixed(r.slowdown, 2)} |`
	);
	const deltas = compare(rows).map(
		(d) =>
			`- ${d.device}: the rented GPU is ${fixed(d.speedup, 1)} times as fast (${fixed(d.secondsSaved, 0)} s saved per song), vocal SDR differs by ${fixed(d.sdrDifferenceDb, 2)} dB, a night costs ${dollars(d.nightDollars)}${d.modelsDiffer ? '. Warning: the two places used different models, so quality is not comparable' : d.enginesDiffer ? '. The two places used different audio.cpp builds' : ''}.`
	);
	return [head, line, ...body, '', ...deltas].join('\n');
}

const merged = mergeReports([
	await measure(),
	...values.merge!.map((path) => {
		const report = parseReport(JSON.parse(readFileSync(path, 'utf8')));
		if (!report) throw new Error(`${path} is not a comparison test report`);
		return report;
	})
]);
mkdirSync(values.out!, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const name = `bench-${basename(values.device!)}-${stamp}`;
writeFileSync(join(values.out!, `${name}.json`), JSON.stringify(merged, null, '\t'));
const markdown = table(summarize(merged));
writeFileSync(join(values.out!, `${name}.md`), markdown + '\n');
console.log(`\n${markdown}\n\nSaved ${join(values.out!, name)}.json and .md`);
