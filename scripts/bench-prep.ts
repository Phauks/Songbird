// Song prep comparison test: the same songs through each place vocal removal can run, with time,
// cost and quality side by side (Trevor, 2026-12-04: "see delta between local and vast running").
// docs/benchmark.md explains the song sets and the measures; the rules are src/lib/core/bench.ts.
//
//   bun run bench --quality <dir> --timing <dir> [--places local,remote-gpu] [--device laptop]
//     [--models .box-data/models] [--out bench-results] [--merge phone.json ...] [--limit 5]
//
// --quality is a folder with mixes/ and vocals/ holding WAV files of the same names (the MIR-1K
// clips in project files, songbird/pitch-test/). --timing is a folder of full-length songs in any
// format the processor reads. Every song is separated into a fresh, empty cache so nothing is
// served from an earlier run. --merge adds reports saved on other devices (the phone lab) to the
// table. Only `local` runs today; `remote-gpu` joins once the rented GPU adapter is merged.
import { parseArgs } from 'node:util';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { findTool } from '../box/prep-setup.ts';
import { runProcessor } from '../box/separator.ts';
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
} from '../src/lib/core/bench.ts';
import type { StemPackage } from '../src/lib/core/separation.ts';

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

function target(place: string): BenchTarget {
	if (place === 'local') return localTarget();
	if (place === 'remote-gpu')
		throw new Error('The rented GPU adapter is not merged yet (thread "Add Vast.ai rented GPU option"); run --places local for now.');
	throw new Error(`Unknown place "${place}". Use local or remote-gpu.`);
}

/** Vocal stem against the clean vocal, when both decode at the same rate. */
function vocalSdr(song: BenchSong, result: SeparatedSong): number | undefined {
	const stem = result.pkg.stems.vocals;
	if (!song.cleanVocal || !stem) return undefined;
	const clean = decodeWav(readFileSync(song.cleanVocal));
	const ours = decodeWav(readFileSync(join(result.dir, stem)));
	if (!clean || !ours || clean.rate !== ours.rate) {
		console.warn(`  ${song.id}: cannot compare the vocal (unreadable file or different sample rates)`);
		return undefined;
	}
	return sdrDb(clean.channels, ours.channels);
}

async function measure(): Promise<BenchReport> {
	const list = songs();
	const report: BenchReport = { version: 1, runs: [], sessions: [] };
	if (list.length === 0) return report;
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
					const sdr = vocalSdr(song, result);
					if (sdr !== undefined && Number.isFinite(sdr)) run.vocalSdrDb = sdr;
					report.runs.push(run);
					console.log(`${t.place} ${song.id}: ${run.totalSeconds.toFixed(1)} s for ${run.songSeconds.toFixed(1)} s${sdr === undefined ? '' : `, vocal SDR ${sdr.toFixed(2)} dB`}`);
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
	return report;
}

const fixed = (n: number, digits = 1) => (Number.isFinite(n) ? n.toFixed(digits) : '');
const dollars = (n: number) => (Number.isFinite(n) ? `$${n < 0.01 && n > 0 ? n.toFixed(4) : n.toFixed(2)}` : '');

/** The report as a Markdown table, for project files. */
function table(rows: BenchRow[]): string {
	const head = '| Device | Place | Songs (failed) | Time to stems, s | Speed factor | Vocal SDR, dB | Machine start, s | $ per song | $ per night, while preparing | $ per night, kept on | Slowdown last vs first |';
	const line = '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';
	const body = rows.map((r) =>
		`| ${r.device} | ${r.place}${r.gpu ? ` (${r.gpu})` : ''} | ${r.songs} (${r.failed}) | ${fixed(r.totalSeconds)} | ${fixed(r.speedFactor, 2)} | ${fixed(r.vocalSdrDb, 2)} | ${fixed(r.startSeconds, 0)} | ${dollars(r.songDollars)} | ${dollars(r.night.whilePreparing)} | ${dollars(r.night.keptOn)} | ${fixed(r.slowdown, 2)} |`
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
