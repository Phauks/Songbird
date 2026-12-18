/**
 * One file the room keeps for a prepared song (`/api/songs/<id>/<name>`): its melody, timed
 * lyrics, loudness lines or romanized lyrics. Song prep on the rented GPU makes these one by one,
 * often after the stems, so a file not there yet is asked for again each time the song's prep
 * moves on, until it comes. Used by the Soundstage, the host's player and guest mics.
 */
import type { TimedLyrics } from '#lib/core/ports.ts';
import type { Melody } from '#lib/core/singing/melody.ts';
import { demoLyrics, isDemoSong } from '#lib/core/stage/demo-stage.ts';
import { parseEnvelopes, parseRoman, type RomanLine, type StemEnvelopes } from '#lib/core/stage/look.ts';

type SongRef = { id: string; duration: number };

export class SongFile<T> {
	/** The file, or null until it comes (and while no song is followed). */
	value = $state.raw<T | null>(null);
	#for = '';
	#asked = '';
	readonly #name: string;
	readonly #parse: (value: unknown) => T | null;
	readonly #start: (song: SongRef) => T | null;

	/**
	 * `parse` returns null for a file that is missing or not usable; `start` gives a song's value
	 * before anything is fetched (demo songs' made-up lyrics).
	 */
	constructor(name: string, parse: (value: unknown) => T | null, start: (song: SongRef) => T | null = () => null) {
		this.#name = name;
		this.#parse = parse;
		this.#start = start;
	}

	/**
	 * Follows `song`, or clears the file for null. `step` is the song's prep step, and `recording`
	 * the upload it is made from (PrepStatus.source.ref): after Change recording the song keeps its
	 * id, so its files are new only by their recording.
	 */
	follow(song: SongRef | null | undefined, step: string | undefined, recording = ''): void {
		if (!song) {
			this.#for = this.#asked = '';
			this.value = null;
			return;
		}
		const which = `${song.id}\u0000${recording}`;
		if (which !== this.#for) {
			this.#for = which;
			this.value = this.#start(song);
		}
		const asked = `${which}:${step ?? ''}`;
		if (this.value !== null || asked === this.#asked) return;
		this.#asked = asked;
		const id = song.id;
		fetch(`/api/songs/${encodeURIComponent(id)}/${this.#name}`)
			.then((response) => (response.ok ? response.json() : null))
			.then((found: unknown) => {
				const value = found === null ? null : this.#parse(found);
				if (this.#for === which && value !== null) this.value = value;
			})
			.catch(() => {});
	}
}

/** The song's melody, for the notes lane, as the room reads it (camelCase, parsed on the room's side). */
export const melodyFile = () =>
	new SongFile<Melody>('melody', (value) =>
		typeof value === 'object' && value !== null && Array.isArray((value as Melody).notes) ? (value as Melody) : null
	);

/** The song's timed lyrics; demo songs have made-up lyrics (demo-stage.ts). */
export const lyricsFile = () =>
	new SongFile<TimedLyrics>(
		'lyrics',
		(value) => (typeof value === 'object' && value !== null && Array.isArray((value as TimedLyrics).lines) ? (value as TimedLyrics) : null),
		(song) => (isDemoSong(song.id) ? demoLyrics(song.id, song.duration) : null)
	);

/** Each stem's loudness over time, for looks that move with the music. */
export const envelopesFile = () => new SongFile<StemEnvelopes>('envelopes', parseEnvelopes);

/** Romanized lyrics; making them can download the Japanese dictionary the first time. */
export const romanFile = () =>
	new SongFile<(RomanLine | null)[]>('roman', (value) => {
		const lines = parseRoman(value);
		return lines.length ? lines : null;
	});
