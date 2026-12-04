import { describe, expect, it } from 'vitest';
import {
	DEFAULT_PLACEMENT,
	firstPlaceThatWorks,
	loadPlacement,
	movePlace,
	parsePlacement,
	placesToTry,
	switchPlace
} from './placement.ts';

describe('where each job runs', () => {
	it('defaults to the relay first for guests and this computer for stems, with the rented GPU off', () => {
		expect(placesToTry(DEFAULT_PLACEMENT, 'remote', () => true)).toEqual(['relay', 'named-tunnel', 'quick-tunnel']);
		expect(placesToTry(DEFAULT_PLACEMENT, 'separation', () => true)).toEqual(['local']);
	});

	it('skips places that are switched off or not set up on this computer', () => {
		const settings = switchPlace(DEFAULT_PLACEMENT, 'remote', 'relay', false);
		expect(placesToTry(settings, 'remote', (place) => place !== 'named-tunnel')).toEqual(['quick-tunnel']);
	});

	it('leaves guests on the Wi-Fi only when every place is off', () => {
		let settings = DEFAULT_PLACEMENT;
		for (const id of ['relay', 'named-tunnel', 'quick-tunnel'] as const) settings = switchPlace(settings, 'remote', id, false);
		expect(placesToTry(settings, 'remote', () => true)).toEqual([]);
	});

	it('moves a place up or down, and not past either end', () => {
		const moved = movePlace(DEFAULT_PLACEMENT, 'remote', 'quick-tunnel', -1);
		expect(moved.remote.map((choice) => choice.id)).toEqual(['relay', 'quick-tunnel', 'named-tunnel']);
		expect(movePlace(DEFAULT_PLACEMENT, 'remote', 'relay', -1)).toBe(DEFAULT_PLACEMENT);
		expect(movePlace(DEFAULT_PLACEMENT, 'remote', 'quick-tunnel', 1)).toBe(DEFAULT_PLACEMENT);
		expect(DEFAULT_PLACEMENT.remote[0].id).toBe('relay');
	});
});

describe('placement settings from the host', () => {
	it('accept a reordered list and keep places the screen left out', () => {
		expect(parsePlacement({ remote: [{ id: 'quick-tunnel', on: true }, { id: 'relay', on: false }] })).toEqual({
			remote: [
				{ id: 'quick-tunnel', on: true },
				{ id: 'relay', on: false },
				{ id: 'named-tunnel', on: true }
			]
		});
	});

	it('refuse unknown places, duplicates, missing switches and odd shapes', () => {
		expect(parsePlacement(null)).toBeNull();
		expect(parsePlacement([])).toBeNull();
		expect(parsePlacement({ remote: 'relay' })).toBeNull();
		expect(parsePlacement({ remote: [{ id: 'ngrok', on: true }] })).toBeNull();
		expect(parsePlacement({ remote: [{ id: 'relay', on: true }, { id: 'relay', on: false }] })).toBeNull();
		expect(parsePlacement({ remote: [{ id: 'relay' }] })).toBeNull();
		expect(parsePlacement({ separation: [{ id: 'relay', on: true }] })).toBeNull();
	});

	it('change only the jobs given', () => {
		expect(parsePlacement({ separation: [{ id: 'remote-gpu', on: true }] })).toEqual({
			separation: [
				{ id: 'remote-gpu', on: true },
				{ id: 'local', on: true }
			]
		});
	});

	it('fall back to the default for a damaged job when read from disk', () => {
		const loaded = loadPlacement({ remote: [{ id: 'quick-tunnel', on: true }], separation: 'broken' });
		expect(loaded.remote.map((choice) => choice.id)).toEqual(['quick-tunnel', 'relay', 'named-tunnel']);
		expect(loaded.separation).toEqual(DEFAULT_PLACEMENT.separation);
		expect(loadPlacement('nonsense')).toEqual(DEFAULT_PLACEMENT);
	});
});

describe('trying places in order', () => {
	it('returns the first that works and says why others were skipped', async () => {
		const skipped: string[] = [];
		const result = await firstPlaceThatWorks(
			['relay', 'quick-tunnel'],
			async (place) => {
				if (place === 'relay') throw new Error('not answering');
				return `${place} open`;
			},
			(place, error) => skipped.push(`${place}: ${(error as Error).message}`)
		);
		expect(result).toEqual({ place: 'quick-tunnel', result: 'quick-tunnel open' });
		expect(skipped).toEqual(['relay: not answering']);
	});

	it('throws the last error when none work, and a clear one when the list is empty', async () => {
		await expect(firstPlaceThatWorks(['a', 'b'], async (place) => Promise.reject(new Error(`${place} failed`)))).rejects.toThrow('b failed');
		await expect(firstPlaceThatWorks([], async () => 1)).rejects.toThrow('Nothing is switched on');
	});
});
