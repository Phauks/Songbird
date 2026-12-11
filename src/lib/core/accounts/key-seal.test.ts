import { describe, expect, it } from 'vitest';
import { isSealed, keySeal } from './key-seal.ts';

describe('sealing a GPU key', () => {
	it('seals and opens a key, with a new IV every time', async () => {
		const seal = (await keySeal('a worker secret'))!;
		const one = await seal.seal('vast-key-123');
		const two = await seal.seal('vast-key-123');
		expect(isSealed(one)).toBe(true);
		expect(one).not.toContain('vast-key-123');
		expect(one).not.toBe(two);
		expect(await seal.open(one)).toBe('vast-key-123');
		expect(await seal.open(two)).toBe('vast-key-123');
	});

	it('cannot open with another secret, a damaged seal or a key in the clear', async () => {
		const seal = (await keySeal('a worker secret'))!;
		const other = (await keySeal('another secret'))!;
		const sealed = await seal.seal('vast-key-123');
		expect(await other.open(sealed)).toBeNull();
		expect(await seal.open(`${sealed.slice(0, -2)}AA`)).toBeNull();
		expect(await seal.open('vast-key-123')).toBeNull();
		expect(isSealed('vast-key-123')).toBe(false);
	});

	it('has no seal without a secret', async () => {
		expect(await keySeal(undefined)).toBeNull();
		expect(await keySeal('')).toBeNull();
	});
});
