import { describe as group, expect, it } from 'vitest';
import { HELP } from '#lib/core/errors/help.ts';
import { HELP_TOPICS, PROBLEM_CODES, type Problem } from '#lib/core/errors/problems.ts';
import { HELP_WORDS, PROBLEM_WORDS, wordsFor } from './problem-words.ts';

const problem = (over: Partial<Problem> = {}): Problem => ({ id: 'p1', code: 'separation-failed', at: 1000, ...over });

group('problem wording', () => {
	it('exists for every code, in plain words without an em dash or pipe', () => {
		for (const code of PROBLEM_CODES) {
			const words = PROBLEM_WORDS[code];
			const inputs = { subject: 'Valerie' };
			for (const text of [words.title(inputs), words.fix(inputs), words.publicTitle?.(inputs) ?? '', words.publicFix?.(inputs) ?? '']) {
				expect(text, code).not.toMatch(/[—|]/);
				expect(text.length, code).toBeLessThan(220);
			}
		}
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

group('help wording', () => {
	it('has a title, a summary and one line per step for every page', () => {
		for (const id of HELP_TOPICS) {
			const words = HELP_WORDS[id];
			expect(words.title().length, id).toBeGreaterThan(0);
			expect(words.summary().length, id).toBeGreaterThan(0);
			expect(words.steps, id).toHaveLength(HELP[id].steps.length);
			for (const step of words.steps) expect(step(), id).not.toMatch(/[—|]/);
		}
	});
});
