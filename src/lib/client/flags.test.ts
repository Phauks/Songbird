import { describe, expect, it } from 'vitest';
import { CHARTS } from '#lib/core/songs/charts.ts';
import { flagOf, squareFlagOf } from './flags.ts';

describe('chart flags', () => {
	it('has a flag for every country chart, and none for the world', () => {
		for (const id of CHARTS.filter((id) => id !== 'world')) {
			expect(flagOf(id), id).toBeTruthy();
			expect(squareFlagOf(id), id).toBeTruthy();
		}
		expect(flagOf('world')).toBeUndefined();
	});
});
