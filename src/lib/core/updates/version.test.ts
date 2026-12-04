import { describe, expect, it } from 'vitest';
import { needsReload, staleSongs } from './version.ts';

describe('updates', () => {
	it('asks a screen to reload when the protocol changed', () => {
		expect(needsReload(1, 1)).toBe(false);
		expect(needsReload(1, 2)).toBe(true);
	});

	it('lists songs made with an older model', () => {
		const installed = { separation: 'mel-roformer@2', pitch: 'basic-pitch@1', alignment: 'ctc@1' };
		const songs = [
			{ id: 'a', models: installed },
			{ id: 'b', models: { ...installed, separation: 'htdemucs@1' } }
		];
		expect(staleSongs(songs, installed).map((song) => song.id)).toEqual(['b']);
	});
});
