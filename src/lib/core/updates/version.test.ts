import { describe, expect, it } from 'vitest';
import { needsReload } from './version.ts';

describe('updates', () => {
	it('asks a screen to reload when the protocol changed', () => {
		expect(needsReload(1, 1)).toBe(false);
		expect(needsReload(1, 2)).toBe(true);
	});
});
