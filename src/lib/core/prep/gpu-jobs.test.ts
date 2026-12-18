import { describe, expect, it } from 'vitest';
import type { Song } from '../songs/songs.ts';
import { jobIdFor, jobMotion, jobProblem, jobSpecFor, jobWarnings, jobWorking, isServedFile, lyricsPending, separationStep, stepFromJob, STEM_KBPS, VIDEO_HEIGHT, type WorkerJob } from './gpu-jobs.ts';

const song: Song = { id: 'deezer:123', title: 'Dancing Queen', artist: 'ABBA', duration: 231.4, album: 'Arrival', colors: ['#000', '#fff'] };

function job(overrides: Partial<WorkerJob> = {}): WorkerJob {
	return {
		id: 's1',
		youtube: 'abc',
		priority: 0,
		phase: 'queued',
		progress: null,
		playable: false,
		files: {},
		pending: [],
		warnings: [],
		failed: {},
		error: null,
		seconds: null,
		source: null,
		timings: {},
		...overrides
	};
}

describe('job ids', () => {
	it('always names the same song the same way, in the form the worker accepts', () => {
		const id = jobIdFor(song.id);
		expect(id).toBe(jobIdFor('deezer:123'));
		expect(id).toMatch(/^s[0-9a-f]{16}$/);
		expect(jobIdFor('deezer:124')).not.toBe(id);
		expect(jobIdFor('')).toMatch(/^s[0-9a-f]{16}$/);
	});

	it('gives a thousand different songs a thousand different ids', () => {
		const ids = new Set(Array.from({ length: 1000 }, (_, i) => jobIdFor(`musicbrainz:${i}`)));
		expect(ids.size).toBe(1000);
	});
});

describe('what the worker is asked for', () => {
	it('asks for 160 kbps stems and names no steps, so the worker runs them all', () => {
		const spec = jobSpecFor(song, 'vid12345678', 3);
		expect(spec).toEqual({
			id: jobIdFor(song.id),
			youtube: 'vid12345678',
			priority: 3,
			kbps: 160,
			beats: 'full',
			lyrics: { title: 'Dancing Queen', artist: 'ABBA', album: 'Arrival', seconds: 231 }
		});
		expect(STEM_KBPS).toBe(160);
	});

	it('leaves out an album or length the catalogue did not give', () => {
		const spec = jobSpecFor({ ...song, album: undefined, duration: 0 }, 'v', 0);
		expect(spec.lyrics).toEqual({ title: 'Dancing Queen', artist: 'ABBA' });
	});

	it('leaves out a guessed length (a video no catalogue knows)', () => {
		const spec = jobSpecFor({ ...song, guessedLength: true }, 'v', 0);
		expect(spec.lyrics).toEqual({ title: 'Dancing Queen', artist: 'ABBA', album: 'Arrival' });
	});

	it('names the host-chosen separation model, and leaves the worker default otherwise', () => {
		expect(jobSpecFor(song, 'v', 0, { model: 'bs-roformer-sw' }).model).toBe('bs-roformer-sw');
		expect(jobSpecFor(song, 'v', 0, { model: 'htdemucs6' }).model).toBe('htdemucs6');
		expect(jobSpecFor(song, 'v', 0).model).toBeUndefined();
	});

	it('asks for the music video at 720p only in video mode', () => {
		expect(jobSpecFor(song, 'v', 0, { video: true }).video).toBe(VIDEO_HEIGHT);
		expect(VIDEO_HEIGHT).toBe(720);
		expect(jobSpecFor(song, 'v', 0).video).toBeUndefined();
	});
});

describe('files saved from the worker', () => {
	it('keeps only plain names of the kinds a song uses', () => {
		expect(isServedFile('vocals.opus')).toBe(true);
		expect(isServedFile('package.json')).toBe(true);
		expect(isServedFile('original.m4a')).toBe(false);
		expect(isServedFile('video.mp4')).toBe(true);
		expect(isServedFile('../evil.json')).toBe(false);
		expect(isServedFile('a/b.json')).toBe(false);
		expect(isServedFile('run.sh')).toBe(false);
		expect(isServedFile('.json')).toBe(false);
		expect(isServedFile('package.served.json')).toBe(false);
		expect(isServedFile(`${'a'.repeat(65)}.json`)).toBe(false);
	});
});

describe('the status card while the worker has a song', () => {
	it('shows the download with its progress, then separating, then the remaining extras', () => {
		expect(stepFromJob(job())).toEqual({ step: 'downloading', progress: null, secondsLeft: null, detail: { inLine: 1 }, lyricsPending: false });
		expect(stepFromJob(job({ phase: 'downloading', progress: 0.4 })).progress).toBe(0.4);
		expect(stepFromJob(job({ phase: 'separating', progress: 0.3 })).step).toBe('separating');
		expect(stepFromJob(job({ phase: 'finishing', playable: false })).step).toBe('files');
		expect(stepFromJob(job({ phase: 'done' })).step).toBe('ready');
		expect(stepFromJob(job({ phase: 'failed' })).step).toBe('failed');
	});

	it('gives the live detail the bar moves on: place in line, separation pass, files made', () => {
		const board = [job({ id: 'a', phase: 'queued' }), job({ id: 'b', phase: 'downloading' }), job({ id: 'c', phase: 'queued' }), job({ id: 'd', phase: 'downloaded' })];
		expect(stepFromJob(board[2]!, board).detail).toEqual({ inLine: 2 });
		// Downloaded and waiting for the GPU: in line for vocal removal.
		expect(stepFromJob(board[3]!, board)).toMatchObject({ step: 'separating', detail: { inLine: 1 } });
		// The lead vocals pass, then the split of the rest into parts, each its own step.
		expect(stepFromJob(job({ phase: 'separating', part: { at: 1, of: 2 } })).step).toBe('separating');
		expect(stepFromJob(job({ phase: 'separating', part: { at: 2, of: 2 } }))).toMatchObject({ step: 'splitting', detail: {} });
		expect(separationStep({ at: 1, of: 1 })).toBe('separating');
		expect(separationStep(null)).toBe('separating');
		const tasks = ['stem:vocals', 'stem:drums', 'loudness', 'lyrics', 'beats', 'melody', 'envelopes'];
		const encoding = stepFromJob(job({ phase: 'finishing', playable: false, tasks, pending: ['stem:drums', 'loudness', 'lyrics', 'beats', 'melody', 'envelopes'] }));
		expect(encoding).toMatchObject({ step: 'files', detail: { files: { done: 1, of: 6 }, lyrics: 'working' } });
		const extras = stepFromJob(job({ phase: 'finishing', playable: true, tasks, pending: ['lyrics', 'melody'] }));
		expect(extras).toMatchObject({ step: 'files', detail: { files: { done: 5, of: 6 }, lyrics: 'working' } });
		const words = stepFromJob(job({ phase: 'finishing', playable: true, tasks, pending: ['lyrics'] }));
		expect(words).toMatchObject({ step: 'lyrics', detail: { files: { done: 6, of: 6 }, lyrics: 'working' } });
		const noWords = stepFromJob(job({ phase: 'finishing', playable: false, tasks: ['stem:drums', 'loudness'], pending: ['loudness'] }));
		expect(noWords.detail).toEqual({ files: { done: 1, of: 2 }, lyrics: 'off' });
	});

	it('says when the lyrics are still coming', () => {
		expect(lyricsPending(job({ phase: 'finishing', pending: ['lyrics', 'melody'] }))).toBe(true);
		expect(lyricsPending(job({ phase: 'finishing', pending: ['melody'] }))).toBe(false);
		expect(lyricsPending(job({ phase: 'done', pending: ['lyrics'] }))).toBe(false);
		expect(stepFromJob(job({ phase: 'finishing', playable: true, pending: ['lyrics'] })).lyricsPending).toBe(true);
	});

	it('passes on only the warnings the screens can word', () => {
		expect(jobWarnings(job({ warnings: ['no-lyrics', 'something-new', 'no-beats'] }))).toEqual(['no-lyrics', 'no-beats']);
	});
});

describe('why a job failed', () => {
	it('reads download failures as YouTube problems and the rest as separation problems', () => {
		expect(jobProblem({ error: 'Download failed: Sign in to confirm you’re not a bot' })).toBe('youtube-blocked');
		expect(jobProblem({ error: 'Download failed: Video unavailable' })).toBe('no-recording');
		expect(jobProblem({ error: 'Download failed: the upload is 180 minutes long, more than the 30 a song may be' })).toBe('no-recording');
		expect(jobProblem({ error: 'Download failed: the upload is a live stream, not a song' })).toBe('no-recording');
		expect(jobProblem({ error: 'Separation failed: out of memory' })).toBe('separation-failed');
		expect(jobProblem({ error: null })).toBe('separation-failed');
		expect(jobProblem({ error: 'No space left on device' })).toBe('disk-full');
	});
});

describe('spotting a stuck machine', () => {
	it('changes whenever the job moves, and only then', () => {
		const a = job({ phase: 'downloading', progress: 0.2 });
		expect(jobMotion(a)).toBe(jobMotion({ ...a }));
		expect(jobMotion(job({ phase: 'downloading', progress: 0.3 }))).not.toBe(jobMotion(a));
		expect(jobMotion(job({ phase: 'separating' }))).not.toBe(jobMotion(job({ phase: 'downloaded' })));
		expect(jobMotion(job({ phase: 'finishing', files: { 'vocals.opus': 1 } }))).not.toBe(jobMotion(job({ phase: 'finishing' })));
		expect(jobMotion(job({ phase: 'finishing', pending: ['lyrics'] }))).not.toBe(jobMotion(job({ phase: 'finishing' })));
	});

	it('counts only downloading, separating and finishing as working', () => {
		expect(['queued', 'downloading', 'downloaded', 'separating', 'finishing', 'done', 'failed'].filter((phase) => jobWorking({ phase: phase as WorkerJob['phase'] }))).toEqual([
			'downloading',
			'separating',
			'finishing'
		]);
	});
});
