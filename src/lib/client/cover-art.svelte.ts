import { SvelteMap } from 'svelte/reactivity';
import { artFromLookup, artLookup } from '#lib/core/songs/art.ts';
import type { Song } from '#lib/core/songs/songs.ts';

/**
 * The pictures of saved songs, for a playlist cover that shows four different ones
 * (PlaylistCover.svelte). A saved song carries no art (library.ts), so the relay is asked for the
 * picture's address (`/api/art?…&as=address`, art.ts). Every answer is kept while the page is
 * open, and the browser keeps it for a week, so a song is looked up once whichever cover asks.
 * A look-up that fails counts as no picture until the page is opened again.
 */
const looks = new SvelteMap<string, 'asking' | { art: string | null }>();

/** The song's picture: its address, null when it has none, undefined while nobody has looked. */
export function coverArt(song: Song): string | null | undefined {
	if (song.art) return song.art;
	const address = artLookup(song);
	if (!address) return null;
	const look = looks.get(address);
	return typeof look === 'object' ? look.art : undefined;
}

/** Whether the relay was asked for this song's picture, answered or not. */
export function coverArtAsked(song: Song): boolean {
	const address = artLookup(song);
	return !!address && looks.has(address);
}

/** Whether an answer for this song's picture is still on its way. */
export function coverArtAsking(song: Song): boolean {
	const address = artLookup(song);
	return !!address && looks.get(address) === 'asking';
}

/** Asks the relay for the song's picture, once. */
export function findCoverArt(song: Song): void {
	const address = artLookup(song);
	if (song.art || !address || looks.has(address)) return;
	looks.set(address, 'asking');
	fetch(address)
		.then((response) => (response.ok ? response.json() : null))
		.then(artFromLookup, () => null)
		.then((art) => looks.set(address, { art }));
}
