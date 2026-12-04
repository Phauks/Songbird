import { describe, expect, it } from 'vitest';
import { listRows } from './language.svelte.ts';

describe('listRows', () => {
	it('splits joining words from punctuation', () => {
		expect(listRows(['Ana'])).toEqual([{ name: 'Ana', before: '', after: '' }]);
		expect(listRows(['Ana', 'Bo'])).toEqual([
			{ name: 'Ana', before: '', after: '' },
			{ name: 'Bo', before: 'and', after: '' }
		]);
		expect(listRows(['Ana', 'Bo', 'Cy']).map((row) => `${row.before}|${row.name}${row.after}`)).toEqual(['|Ana,', '|Bo,', 'and|Cy']);
	});
});
