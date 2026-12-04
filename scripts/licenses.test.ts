import { describe, expect, it } from 'vitest';
import { licenseOf, noticeList, parseSpdx, problems, replaceBetween, satisfies } from './licenses.ts';

const allowed = new Set(['MIT', 'Apache-2.0', 'ISC', 'Apache-2.0 WITH LLVM-exception']);

describe('satisfies', () => {
	it('accepts a single allowed licence and refuses others', () => {
		expect(satisfies('MIT', allowed)).toBe(true);
		expect(satisfies('GPL-3.0-only', allowed)).toBe(false);
	});

	it('needs one side of OR and both sides of AND', () => {
		expect(satisfies('MIT OR GPL-3.0-only', allowed)).toBe(true);
		expect(satisfies('MIT AND GPL-3.0-only', allowed)).toBe(false);
		expect(satisfies('MIT AND ISC', allowed)).toBe(true);
	});

	it('binds AND tighter than OR, and follows brackets', () => {
		expect(satisfies('GPL-3.0-only OR MIT AND ISC', allowed)).toBe(true);
		expect(satisfies('(GPL-3.0-only OR MIT) AND LGPL-2.1-only', allowed)).toBe(false);
		expect(satisfies('(MIT OR GPL-3.0-only) AND (ISC OR LGPL-2.1-only)', allowed)).toBe(true);
	});

	it('treats a WITH exception as its own licence', () => {
		expect(satisfies('Apache-2.0 WITH LLVM-exception', allowed)).toBe(true);
		expect(satisfies('GPL-2.0-only WITH Classpath-exception-2.0', allowed)).toBe(false);
		expect(parseSpdx('(Apache-2.0 WITH LLVM-exception)')).toEqual({ id: 'Apache-2.0 WITH LLVM-exception' });
	});

	it('refuses text that is not an SPDX expression', () => {
		expect(satisfies('SEE LICENSE IN LICENSE.txt', allowed)).toBe(false);
		expect(satisfies('(MIT', allowed)).toBe(false);
	});
});

describe('licenseOf', () => {
	it('reads the string, object and old array forms', () => {
		expect(licenseOf({ license: 'MIT' })).toBe('MIT');
		expect(licenseOf({ license: { type: 'ISC' } })).toBe('ISC');
		expect(licenseOf({ licenses: [{ type: 'MIT' }, { type: 'Apache-2.0' }] })).toBe('(MIT OR Apache-2.0)');
		expect(licenseOf({})).toBeNull();
	});
});

describe('problems', () => {
	it('lists packages without a licence or off the list, and lets listed exceptions through', () => {
		const found = problems([
			{ name: 'fine', version: '1.0.0', license: 'MIT' },
			{ name: 'bare', version: '1.0.0', license: null },
			{ name: 'copyleft', version: '2.0.0', license: 'AGPL-3.0-only' },
			{ name: '@img/sharp-libvips-linux-x64', version: '1.3.4', license: 'LGPL-3.0-or-later' }
		]);
		expect(found).toEqual([
			'bare@1.0.0: no licence in package.json',
			'copyleft@2.0.0: AGPL-3.0-only is not on the allow-list (scripts/licenses.ts)'
		]);
	});
});

describe('noticeList', () => {
	it('groups names by licence, biggest group first, without versions or repeats', () => {
		const list = noticeList([
			{ name: 'b', version: '1.0.0', license: 'MIT' },
			{ name: 'a', version: '1.0.0', license: 'MIT' },
			{ name: 'a', version: '2.0.0', license: 'MIT' },
			{ name: 'c', version: '1.0.0', license: 'ISC' }
		]);
		expect(list).toBe('- **MIT** (2): a, b\n- **ISC** (1): c');
	});
});

describe('replaceBetween', () => {
	it('replaces only the text between the markers', () => {
		expect(replaceBetween('top\n<!-- s -->\nold\n<!-- e -->\nend', '<!-- s -->', '<!-- e -->', 'new')).toBe(
			'top\n<!-- s -->\nnew\n<!-- e -->\nend'
		);
	});
});
