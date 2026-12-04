// Measures beat and bar tracking against hand-marked beats (docs/beats.md).
//
//   bun scripts/beat-eval.ts --audio <genres dir> --labels <beats dir> --models <models dir>
//     [--size full|small] [--per-genre 20] [--genres pop,rock,...]
//
// Audio is GTZAN (https://huggingface.co/datasets/marsyas/gtzan), labels are the beat and downbeat
// annotations of Marchand and Peeters (https://github.com/TempoBeatDownbeat/gtzan_tempo_beat).
// Beat This! was trained on everything except GTZAN, so it has never heard these clips
// (https://github.com/CPJKU/beat_this#available-models).
//
// Scores are the F-measure with a ±70 ms window, the usual one in beat tracking (mir_eval,
// https://craffel.github.io/mir_eval/#module-mir_eval.beat). "Bar lines found" is our own measure
// for trims: the share of marked bar starts with a tracked bar start within 70 ms.
import { parseArgs } from 'node:util';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const { values } = parseArgs({
	options: {
		audio: { type: 'string' },
		labels: { type: 'string' },
		models: { type: 'string' },
		size: { type: 'string', default: 'full' },
		'per-genre': { type: 'string', default: '20' },
		genres: { type: 'string', default: 'pop,rock,country,disco,hiphop,reggae,metal,blues' },
		processor: { type: 'string', default: 'target/release/songbird-processor' }
	}
});
if (!values.audio || !values.labels || !values.models) throw new Error('give --audio, --labels and --models');

const WINDOW = 0.07;

/** F-measure of tracked times against marked ones, each marked time matched at most once. */
function fMeasure(marked: number[], tracked: number[]): number {
	// mir_eval ignores the first 5 seconds; clips here are 30 s, so we do the same.
	const a = marked.filter((t) => t >= 5);
	const b = tracked.filter((t) => t >= 5);
	if (a.length === 0 && b.length === 0) return 1;
	if (a.length === 0 || b.length === 0) return 0;
	const used = new Set<number>();
	let hits = 0;
	for (const t of b) {
		let best = -1;
		for (let i = 0; i < a.length; i++) {
			if (used.has(i) || Math.abs(a[i] - t) > WINDOW) continue;
			if (best === -1 || Math.abs(a[i] - t) < Math.abs(a[best] - t)) best = i;
		}
		if (best !== -1) {
			used.add(best);
			hits++;
		}
	}
	const p = hits / b.length;
	const r = hits / a.length;
	return p + r === 0 ? 0 : (2 * p * r) / (p + r);
}

function recall(marked: number[], tracked: number[]): number {
	const a = marked.filter((t) => t >= 5);
	if (a.length === 0) return 1;
	return a.filter((t) => tracked.some((u) => Math.abs(u - t) <= WINDOW)).length / a.length;
}

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);

const rows: { genre: string; beatF: number; barF: number; barRecall: number; seconds: number }[] = [];
for (const genre of values.genres!.split(',')) {
	const files = readdirSync(join(values.audio, genre))
		.filter((f) => f.endsWith('.wav') && !f.startsWith('.'))
		.sort()
		.slice(0, Number(values['per-genre']));
	for (const file of files) {
		const id = file.replace('.wav', '').replace('.', '_');
		let labelText: string;
		try {
			labelText = readFileSync(join(values.labels, `gtzan_${id}.beats`), 'utf8');
		} catch {
			continue;
		}
		const marked = labelText
			.trim()
			.split('\n')
			.map((l) => l.trim().split(/\s+/).map(Number));
		const beats = marked.map((m) => m[0]);
		const bars = marked.filter((m) => m[1] === 1).map((m) => m[0]);
		const started = performance.now();
		const run = Bun.spawnSync([
			values.processor!, 'beats', '--input', join(values.audio, genre, file),
			'--models-dir', values.models, '--size', values.size!
		]);
		const seconds = (performance.now() - started) / 1000;
		const out = JSON.parse(run.stdout.toString().trim().split('\n').pop()!);
		if (out.event !== 'done') throw new Error(`${file}: ${out.message}`);
		rows.push({
			genre,
			beatF: fMeasure(beats, out.beats.beats),
			barF: fMeasure(bars, out.beats.downbeats),
			barRecall: recall(bars, out.beats.downbeats),
			seconds
		});
	}
}

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
console.log(`model ${values.size}, ${rows.length} clips`);
console.log('genre    clips  beat F  bar F  bar lines found  seconds per clip');
for (const genre of [...new Set(rows.map((r) => r.genre)), 'all']) {
	const set = genre === 'all' ? rows : rows.filter((r) => r.genre === genre);
	console.log(
		[
			genre.padEnd(8),
			String(set.length).padStart(5),
			pct(mean(set.map((r) => r.beatF))).padStart(7),
			pct(mean(set.map((r) => r.barF))).padStart(6),
			pct(mean(set.map((r) => r.barRecall))).padStart(16),
			mean(set.map((r) => r.seconds)).toFixed(2).padStart(17)
		].join('  ')
	);
}
