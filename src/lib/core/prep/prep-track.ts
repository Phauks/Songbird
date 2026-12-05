/**
 * A song's preparation as five steps the screens draw as one bar: find the recording, download
 * it, remove the vocals, make the song files, time the lyrics. From the approved mockup
 * (Trevor, 2026-12-05, "looks good": https://claude.ai/artifact/HbVnSZWTA4DweBFKJiyGQD), after
 * "it looks stuck until it is finished more or less": every part moves on the rented GPU's own
 * reports (`detail` below, filled from the worker's board in gpu-jobs.ts), never on a time
 * estimate.
 */
import { readyToSing, type PrepStep, type SongPrep } from './prep.ts';

/** The live detail the rented GPU reports for a song (gpu-jobs.ts `stepFromJob`). */
export interface PrepDetail {
	/** No machine is ready yet, so the song waits for one to start. */
	gpuStarting?: boolean;
	/** Its place in the machine's line, from 1, while it waits there. */
	inLine?: number;
	/** The model pass running now (from 1) and how many there are, while the vocals are removed. */
	part?: { at: number; of: number };
	/** Song files made and to make (stems, loudness, beats, melody, visuals, video), lyrics apart. */
	files?: { done: number; of: number };
	/** Word timing: still running, done, or not asked for. Absent before the machine says. */
	lyrics?: 'working' | 'done' | 'off';
	/** Vocal removal is off: the recording plays as it is, so that step is skipped. */
	plain?: boolean;
}

export const TRACK_STEPS = ['find', 'download', 'separate', 'files', 'lyrics'] as const;
export type TrackStep = (typeof TRACK_STEPS)[number];

/** done, running now, not reached, where it stopped, or skipped (its switch is off). */
export type SegmentState = 'done' | 'live' | 'todo' | 'failed' | 'off';

export interface TrackSegment {
	step: TrackStep;
	state: SegmentState;
	/** How much of a live segment is measured as done, 0 to 1. */
	fill: number;
}

export interface PrepTrack {
	segments: TrackSegment[];
	/** The step running now, for the words under the bar; null while the song waits or is done. */
	current: TrackStep | null;
}

/** Where each prep step sits on the bar. */
const STEP_AT: Partial<Record<PrepStep, TrackStep>> = {
	finding: 'find',
	downloading: 'download',
	separating: 'separate',
	files: 'files',
	lyrics: 'lyrics'
};

const clamp = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/** The share of a running step that is measured as done. */
function measured(step: TrackStep, prep: SongPrep): number {
	const detail = prep.detail;
	switch (step) {
		case 'download':
			return clamp(prep.progress ?? 0);
		case 'separate':
			return detail?.part ? clamp((detail.part.at - 1) / detail.part.of) : 0;
		case 'files':
			return detail?.files && detail.files.of > 0 ? clamp(detail.files.done / detail.files.of) : 0;
		default:
			return 0;
	}
}

/** The five parts of a song's bar and the step to name under it. */
export function prepTrack(prep: SongPrep | undefined): PrepTrack {
	const detail = prep?.detail;
	const skipped = (step: TrackStep) => (step === 'separate' && detail?.plain) || (step === 'lyrics' && detail?.lyrics === 'off');
	const make = (state: (step: TrackStep, index: number) => SegmentState, fill: (step: TrackStep) => number = () => 0): TrackSegment[] =>
		TRACK_STEPS.map((step, index) => {
			const s = skipped(step) ? 'off' : state(step, index);
			return { step, state: s, fill: s === 'live' ? fill(step) : s === 'done' ? 1 : 0 };
		});

	if (!prep || prep.step === 'waiting') return { segments: make(() => 'todo'), current: null };
	if (prep.step === 'ready') return { segments: make(() => 'done'), current: null };
	if (prep.step === 'failed') {
		const stopped = TRACK_STEPS.indexOf((prep.stoppedAt && STEP_AT[prep.stoppedAt]) ?? 'find');
		return { segments: make((_, i) => (i < stopped ? 'done' : i === stopped ? 'failed' : 'todo')), current: null };
	}
	const at = STEP_AT[prep.step] ?? 'find';
	const index = TRACK_STEPS.indexOf(at);
	// Waiting in the machine's line or for a machine to start: the step it waits for has not begun.
	if (detail?.inLine || detail?.gpuStarting) return { segments: make((_, i) => (i < index ? 'done' : 'todo')), current: null };
	const lyricsState = (): SegmentState => (detail?.lyrics === 'done' ? 'done' : detail?.lyrics === 'working' ? 'live' : 'todo');
	const segments = make(
		(step, i) => {
			// Word timing runs beside the song files, so it has its own state once the files start.
			if (step === 'lyrics' && index >= TRACK_STEPS.indexOf('files')) return at === 'lyrics' ? 'live' : lyricsState();
			return i < index ? 'done' : i === index ? 'live' : 'todo';
		},
		(step) => measured(step, prep)
	);
	return { segments, current: at };
}

/** How long the step running now has run, in whole seconds; null when its start is not known. */
export function stepSeconds(prep: SongPrep | undefined, now: number): number | null {
	if (prep?.stepSince === undefined || prep.step === 'ready' || prep.step === 'failed' || prep.step === 'waiting') return null;
	return Math.max(0, Math.floor((now - prep.stepSince) / 1000));
}

/** Songs on their way: being found, downloaded, separated or finished. Ready and failed ones are not. */
export function preparing(prep: SongPrep | undefined): boolean {
	return !!prep && prep.step !== 'waiting' && prep.step !== 'ready' && prep.step !== 'failed';
}

/** How much of the whole bar is done, 0 to 1, counting only the parts that run. */
export function trackShare(track: PrepTrack): number {
	const shown = track.segments.filter((segment) => segment.state !== 'off');
	return shown.length ? shown.reduce((sum, segment) => sum + segment.fill, 0) / shown.length : 0;
}

/** Up next, as the Soundstage shows it: a check, a filling ring, a clock, or a mark for a song that can't be made ready. */
export function upNextMark(prep: SongPrep | undefined): 'ready' | 'preparing' | 'waiting' | 'failed' {
	if (readyToSing(prep)) return 'ready';
	if (prep?.step === 'failed') return 'failed';
	if (!preparing(prep) || prep?.detail?.inLine || prep?.detail?.gpuStarting) return 'waiting';
	return 'preparing';
}

/**
 * How many of the songs the Soundstage lists up next are not ready yet, for its quiet corner note
 * (approved mockup, Trevor 2026-12-05). Zero hides the note; a song that failed is the host's to
 * sort out and is not counted.
 */
export function songsGettingReady(songIds: readonly string[], preps: Readonly<Record<string, SongPrep>>): number {
	return songIds.filter((id) => {
		const mark = upNextMark(preps[id]);
		return mark === 'preparing' || mark === 'waiting';
	}).length;
}
