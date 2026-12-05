import { beforeEach, describe, expect, it } from 'vitest';
import { forgetSwaps, playableTrack, withPlayableTracks } from '../src/playable.ts';

const gone = { id: 9997018, readable: false, title: 'Bohemian Rhapsody (Remastered 2011)', duration: 358, artist: { name: 'Queen' } };
const plays = { id: 4091937401, readable: true, title: 'Bohemian Rhapsody', duration: 354, artist: { name: 'Queen' } };
const other = { id: 1, readable: true, title: 'Mamma Mia', duration: 212, artist: { name: 'ABBA' } };
const lost = { id: 2, readable: false, title: 'Nowhere Song', duration: 200, artist: { name: 'Nobody' } };

function fakeDeezer() {
	const asked: string[] = [];
	const get = async (path: string): Promise<unknown> => {
		asked.push(path);
		if (path.startsWith('/search')) return { data: path.includes('Queen') ? [plays] : [] };
		if (path === '/track/4091937401') return plays;
		if (path === '/track/9997018') return gone;
		throw new Error('unknown ' + path);
	};
	return { get, asked };
}

describe('tracks Deezer has taken down', () => {
	beforeEach(forgetSwaps);

	it('swaps them in a playlist and leaves out what has no match', async () => {
		const deezer = fakeDeezer();
		const answer = await withPlayableTracks({ id: 7, tracks: { data: [other, gone, lost] } }, deezer.get);
		expect(answer.tracks.data).toEqual([other, plays]);
	});

	it('swaps them in a chart answer and keeps each swap', async () => {
		const deezer = fakeDeezer();
		await withPlayableTracks({ data: [gone] }, deezer.get);
		const again = await withPlayableTracks({ data: [gone] }, deezer.get);
		expect(again.data).toEqual([plays]);
		expect(deezer.asked.filter((path) => path.startsWith('/search'))).toHaveLength(1);
	});

	it('looks up the stand-in for one track', async () => {
		const deezer = fakeDeezer();
		expect(await playableTrack('/track/9997018', deezer.get)).toEqual(plays);
		expect(await playableTrack('/track/4091937401', deezer.get)).toEqual(plays);
	});
});
