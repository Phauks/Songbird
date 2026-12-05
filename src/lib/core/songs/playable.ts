/**
 * Deezer tracks that no longer play. An editor playlist can hold a track that Deezer has since
 * taken down where the request comes from: its answer says `readable: false`, its `preview` is
 * empty and its cover link sends you to a blank picture (checked 2026-12-05 on playlist
 * 7280809544, "Karaoke Hits": 9 of its 50 tracks, such as track 9997018 "Bohemian Rhapsody
 * (Remastered 2011)"). Such a song shows no art, no preview, and an album page that does not list
 * it (Trevor, 2026-12-05). So the relay swaps each one for the same song in a release that does
 * play, found with Deezer's search (https://developers.deezer.com/api/search), and leaves it out
 * when none is found.
 */
import { foldForSearch } from '../languages/text.ts';

/** Seconds two lengths may differ by and still be the same recording (our own choice). */
export const SAME_LENGTH_SECONDS = 15;

type Track = Record<string, unknown>;

function record(value: unknown): Track | null {
	return typeof value === 'object' && value !== null ? (value as Track) : null;
}

/** True for a Deezer track that Deezer says no longer plays. */
export function isUnplayable(value: unknown): boolean {
	return record(value)?.readable === false;
}

/** A title without its remaster note, such as "(Remastered 2011)" or " - 2011 Remaster". */
export function withoutRemaster(title: string): string {
	return title
		.replace(/\s*[([][^)\]]*remaster[^)\]]*[)\]]/gi, '')
		.replace(/\s+-\s+[^-]*remaster.*$/i, '')
		.trim();
}

function artistName(track: Track): string {
	const artist = record(track.artist);
	return typeof artist?.name === 'string' ? artist.name : '';
}

function sameTitle(a: string, b: string): boolean {
	return foldForSearch(withoutRemaster(a)) === foldForSearch(withoutRemaster(b));
}

/**
 * Deezer searches for the same song by the same artist, to try in order: the exact one first, then
 * plain words, since the exact one misses some names with accents ("Beyoncé" finds nothing as
 * `artist:"Beyoncé"`, checked 2026-12-05). Empty when the track is too odd.
 */
export function replacementSearches(value: unknown): string[] {
	const track = record(value);
	if (!track || typeof track.title !== 'string') return [];
	const title = withoutRemaster(track.title).replaceAll('"', '');
	const artist = artistName(track).replaceAll('"', '');
	if (!title || !artist) return [];
	return [`artist:"${artist}" track:"${title}"`, `${artist} ${title}`];
}

function albumTitle(track: Track): string {
	const album = record(track.album);
	return typeof album?.title === 'string' ? foldForSearch(withoutRemaster(album.title)) : '';
}

/**
 * The best playable stand-in from a Deezer search answer: the same title (remaster notes aside)
 * by the same artist, about as long; the same ISRC first, then the same album (remaster notes
 * aside), then the closest length. Null when nothing fits.
 */
export function pickReplacement(value: unknown, answer: unknown): Track | null {
	const track = record(value);
	const data = record(answer)?.data;
	if (!track || typeof track.title !== 'string' || !Array.isArray(data)) return null;
	const title = track.title;
	const artist = foldForSearch(artistName(track));
	const length = typeof track.duration === 'number' ? track.duration : null;
	const album = albumTitle(track);
	let best: { track: Track; score: number } | null = null;
	for (const item of data) {
		const found = record(item);
		if (!found || found.readable === false || found.id === track.id || typeof found.title !== 'string') continue;
		if (!sameTitle(found.title, title) || foldForSearch(artistName(found)) !== artist) continue;
		const gap = length !== null && typeof found.duration === 'number' ? Math.abs(found.duration - length) : 0;
		if (gap > SAME_LENGTH_SECONDS) continue;
		const score = (found.isrc && found.isrc === track.isrc ? 0 : 1000) + (album && albumTitle(found) === album ? 0 : 100) + gap;
		if (!best || score < best.score) best = { track: found, score };
	}
	return best?.track ?? null;
}
