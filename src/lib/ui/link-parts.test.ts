import { describe, expect, it } from 'vitest';
import { linkParts } from './link-parts.ts';

describe('linkParts', () => {
	it('cuts a message at its placeholders and keeps its word order', () => {
		const en = (v: { source: string; name: string }) => `Singers from ${v.source} · submitted by ${v.name}`;
		expect(linkParts(en, { source: 'Unison', name: 'rppl3' })).toEqual([
			{ text: 'Singers from ' },
			{ text: 'Unison', key: 'source' },
			{ text: ' · submitted by ' },
			{ text: 'rppl3', key: 'name' }
		]);
		// Another language may put the values the other way round.
		const other = (v: { source: string; name: string }) => `${v.name} hat sie auf ${v.source} eingetragen`;
		expect(linkParts(other, { source: 'Unison', name: 'rppl3' }).map((p) => p.key ?? '')).toEqual(['name', '', 'source', '']);
	});
});
