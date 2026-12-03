import { describe as group, expect, it } from 'vitest';
import {
	addProblem,
	classifyToolFailure,
	clearProblems,
	describe,
	forAudience,
	HELP_TOPICS,
	MAX_AUTO_ATTEMPTS,
	MAX_PROBLEMS,
	parseProblem,
	PROBLEM_CODES,
	needsHost,
	retryDelay,
	retryTarget,
	wordsFor,
	type Problem
} from './problems.ts';
import { HELP } from './help.ts';

const problem = (over: Partial<Problem> = {}): Problem => ({ id: 'p1', code: 'separation-failed', at: 1000, ...over });

group('problem wording', () => {
	it('exists for every code, in plain words without an em dash or pipe', () => {
		for (const code of PROBLEM_CODES) {
			const info = describe(code);
			for (const text of [info.title, info.fix, info.publicTitle ?? '', info.publicFix ?? '']) {
				expect(text, code).not.toMatch(/[—|]/);
				expect(text.length, code).toBeLessThan(220);
			}
			expect(info.audiences, code).toContain('admin');
		}
	});

	it('links only to help pages that exist', () => {
		for (const code of PROBLEM_CODES) {
			const help = describe(code).help;
			if (help) expect(HELP[help]).toBeDefined();
		}
		expect(Object.keys(HELP).sort()).toEqual([...HELP_TOPICS].sort());
	});

	it('fills in the subject, or a sensible default', () => {
		expect(wordsFor(problem({ subject: 'Valerie' }), 'admin')?.title).toBe('Removing the vocals from Valerie failed');
		expect(wordsFor(problem(), 'admin')?.title).toBe('Removing the vocals from this song failed');
		expect(wordsFor(problem({ code: 'mic-silent' }), 'admin')?.title).toBe('Songbird cannot hear the microphone');
	});

	it('shows the gentler public words on the stage and phones', () => {
		const slow = problem({ code: 'prep-slow', subject: 'Valerie' });
		expect(wordsFor(slow, 'stage')).toEqual({ title: 'Getting this song ready', fix: '' });
		expect(wordsFor(slow, 'admin')?.title).toBe('Valerie is taking a while to get ready');
		expect(wordsFor(slow, 'guest')).toBeNull();
		expect(wordsFor(problem({ code: 'search-down' }), 'guest')).toEqual({
			title: 'Search is not working right now',
			fix: 'Try again in a minute. Songs already in the queue still play.'
		});
	});
});

group('who sees what', () => {
	it('keeps host-only problems and tool output off the stage and phones', () => {
		const list = [
			problem({ code: 'youtube-blocked', detail: 'ERROR: Sign in to confirm' }),
			problem({ id: 'p2', code: 'search-down', detail: 'fetch failed' })
		];
		expect(forAudience(list, 'admin')).toHaveLength(2);
		expect(forAudience(list, 'admin')[0].detail).toContain('Sign in');
		const guest = forAudience(list, 'guest');
		expect(guest.map((item) => item.code)).toEqual(['search-down']);
		expect(guest[0].detail).toBeUndefined();
		expect(forAudience(list, 'stage')).toEqual([]);
	});
});

group('automatic retries', () => {
	it('wait longer each time and stop after a few tries', () => {
		const waits = [1, 2, 3, 4, 5, 6].map((attempts) => retryDelay({ code: 'download-failed', attempts }));
		expect(waits).toEqual([5_000, 15_000, 45_000, 120_000, 120_000, null]);
		expect(MAX_AUTO_ATTEMPTS).toBe(6);
	});

	it('never happen for problems a retry cannot fix', () => {
		expect(retryDelay({ code: 'no-recording', attempts: 1 })).toBeNull();
		expect(retryDelay({ code: 'separation-failed', attempts: 1 })).toBeNull();
	});
});

group('classifying tool failures', () => {
	const cases: [Parameters<typeof classifyToolFailure>, string][] = [
		[['yt-dlp', 1, "ERROR: [youtube] abc: Sign in to confirm you're not a bot. Use --cookies-from-browser"], 'youtube-blocked'],
		[['yt-dlp', 1, 'ERROR: unable to download video data: HTTP Error 403: Forbidden'], 'ytdlp-outdated'],
		[['yt-dlp', 1, 'ERROR: [youtube] abc: Requested format is not available'], 'ytdlp-outdated'],
		[['yt-dlp', 1, 'WARNING: [youtube] No supported JavaScript runtime could be found'], 'ytdlp-outdated'],
		[['yt-dlp', 1, 'ERROR: [youtube] abc: Video unavailable'], 'no-recording'],
		[['yt-dlp', 1, 'ERROR: Unable to download webpage: <urlopen error [Errno -3] Temporary failure in name resolution>'], 'download-failed'],
		[['yt-dlp', 1, 'OSError: [Errno 28] No space left on device'], 'disk-full'],
		[['yt-dlp', null, ''], 'tool-crashed'],
		[['processor', 1, 'Error: audiocpp_cli: No such file or directory'], 'separator-missing'],
		[['processor', 1, 'Error: stem length differs by 3 s'], 'separation-failed'],
		[['processor', null, ''], 'tool-crashed'],
		[['processor', 1, 'There is not enough space on the disk.'], 'disk-full'],
		[['lyrics', 1, 'no match on LRCLIB'], 'lyrics-missing'],
		[['cloudflared', 1, 'The tunnel did not start.'], 'tunnel-failed']
	];
	it.each(cases)('%j is %s', (args, code) => {
		expect(classifyToolFailure(...args)).toBe(code);
	});
});

group('the problem list', () => {
	it('shows a repeated failure once, counting attempts', () => {
		let list = addProblem([], problem({ songId: 's1' }));
		list = addProblem(list, problem({ id: 'p9', songId: 's1', at: 2000 }));
		expect(list).toHaveLength(1);
		expect(list[0]).toMatchObject({ id: 'p1', at: 2000, attempts: 2 });
	});

	it('keeps different songs apart and the newest first', () => {
		const list = addProblem(addProblem([], problem({ songId: 's1' })), problem({ id: 'p2', songId: 's2' }));
		expect(list.map((item) => item.songId)).toEqual(['s2', 's1']);
	});

	it('drops the oldest info problem first when full', () => {
		let list: Problem[] = [problem({ id: 'info', code: 'tool-restarted' })];
		for (let index = 0; index < MAX_PROBLEMS; index++) list = addProblem(list, problem({ id: `e${index}`, songId: `s${index}` }));
		expect(list).toHaveLength(MAX_PROBLEMS);
		expect(list.some((item) => item.id === 'info')).toBe(false);
	});

	it('clears the problems of a song once it is ready', () => {
		const list = [problem({ songId: 's1' }), problem({ id: 'p2', songId: 's1', code: 'lyrics-missing' }), problem({ id: 'p3', songId: 's2' })];
		expect(clearProblems(list, { songId: 's1' }).map((item) => item.id)).toEqual(['p3']);
		expect(clearProblems(list, { songId: 's1', code: 'lyrics-missing' }).map((item) => item.id)).toEqual(['p1', 'p3']);
		expect(clearProblems(list, { id: 'p3' })).toHaveLength(2);
	});
});

group('reading a problem from outside', () => {
	it('keeps known fields and drops the rest', () => {
		expect(parseProblem({ id: 'a', code: 'disk-full', at: 5, extra: 1, attempts: 2 })).toEqual({ id: 'a', code: 'disk-full', at: 5, attempts: 2 });
	});

	it('refuses unknown codes and missing fields', () => {
		expect(parseProblem({ id: 'a', code: 'nope', at: 5 })).toBeNull();
		expect(parseProblem({ code: 'disk-full', at: 5 })).toBeNull();
		expect(parseProblem(null)).toBeNull();
	});
});

group('trying again', () => {
	it('gets a song ready again, reopens the tunnel, or clears the problem', () => {
		expect(retryTarget({ code: 'youtube-blocked', songId: 's1' })).toBe('song');
		expect(retryTarget({ code: 'tunnel-failed' })).toBe('tunnel');
		expect(retryTarget({ code: 'search-down' })).toBe('clear');
	});

	it('counts only problems that need the host for the banner', () => {
		const list = [problem(), problem({ id: 'p2', code: 'lyrics-missing' }), problem({ id: 'p3', code: 'room-restored' })];
		expect(needsHost(list).map((item) => item.id)).toEqual(['p1']);
	});
});
