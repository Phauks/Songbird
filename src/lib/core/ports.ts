/**
 * The ports: every part of Songbird that could be swapped talks through one of these
 * interfaces, never to a concrete service. An adapter implements a port; the app picks
 * adapters at start-up (website or Songbird Box, Spotify or a local library, and so on).
 * See docs/architecture.md for the map of ports and their adapters.
 */
import type { RoomState } from './queue.ts';
import type { Song } from './songs.ts';

/** Where songs are found: Spotify, a local library, the demo list. */
export interface CatalogProvider {
	readonly id: string;
	readonly name: string;
	search(query: string): Promise<Song[]>;
	get(id: string): Promise<Song | undefined>;
}

/** Playable audio for a song, split into parts so each can have its own volume. */
export interface SongAudio {
	/** Stem name to a URL the stage can fetch: "instrumental", "vocals", "drums" and so on. */
	stems: Record<string, string>;
	sampleRate?: number;
}

/** Where backing audio comes from: a processed local file, a purchased stem pack. */
export interface AudioSource {
	readonly id: string;
	resolve(song: Song): Promise<SongAudio | null>;
}

/** One sung word or syllable with its start and end in seconds. */
export interface TimedWord {
	text: string;
	start: number;
	end: number;
}

export interface TimedLine {
	words: TimedWord[];
	/** Which singer part sings it in a duet: 0, 1, or "both". */
	part?: 0 | 1 | 'both';
}

export interface TimedLyrics {
	lines: TimedLine[];
	source: string;
}

/** Where lyrics come from: LRCLIB, Musixmatch, our own alignment. */
export interface LyricsProvider {
	readonly id: string;
	find(song: Song): Promise<TimedLyrics | null>;
}

/** A short fact shown between songs, always with where it came from. */
export interface Fact {
	text: string;
	sourceName: string;
	sourceUrl: string;
}

/** Where between-song facts come from: Genius, MusicBrainz, Wikipedia. */
export interface FactsProvider {
	readonly id: string;
	factsFor(song: Song): Promise<Fact[]>;
}

/** Where a room's state is kept: Durable Object storage on the website, a file on a Box. */
export interface RoomStore {
	load(code: string): Promise<RoomState | null>;
	save(state: RoomState): Promise<void>;
}

/** How the screens reach their room: a WebSocket today; anything that carries the protocol. */
export interface RoomTransportUrl {
	socketUrl(code: string, params: URLSearchParams): string;
}
