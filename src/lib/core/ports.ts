/**
 * The ports: every part of Songbird that could be swapped talks through one of these
 * interfaces, never to a concrete service. An adapter implements a port; the app picks
 * adapters at start-up (desktop app or Songbird Box, Spotify or a local library, and so on).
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
	/**
	 * The untouched music video, when the room shows video. It comes from the same YouTube
	 * upload as the stems, so both start at 0 seconds on one timeline and play in sync.
	 */
	video?: string;
}

/** What kind of upload a candidate is. Only the original recording is wanted. */
export type CandidateKind = 'official-audio' | 'music-video' | 'local-file' | 'other';

/**
 * One recording an AudioSource found for a song, before anything is downloaded.
 * For YouTube Music, `ref` is the video id and `artist` the channel ("Artist - Topic").
 */
export interface AudioCandidate {
	sourceId: string;
	ref: string;
	title: string;
	artist: string;
	/** Length in seconds. */
	duration: number;
	kind: CandidateKind;
	isrc?: string;
}

/** The original recording, fetched and cached on the hub; it never leaves the home network. */
export interface RawAudio {
	/** Path on the hub (or Box) where the file is cached. */
	path: string;
	codec: string;
	bitrateKbps?: number;
	/**
	 * The video track of the same upload, kept as its own file and never processed. Only set
	 * when the fetch asked for video. Separation must keep the audio's exact length and start so
	 * this file stays in sync with the stems.
	 */
	videoPath?: string;
}

export interface FetchOptions {
	/** Also download the video track (capped at 1080p to keep the cache small). */
	video?: boolean;
}

/**
 * Where the original recording comes from (Trevor, 2026-12-03): YouTube Music official
 * uploads matched from a Spotify pick, or a watched local folder of owned files. Adapters run
 * on the hub or Box, never in the Worker. `find` is cheap (search only); `fetch` downloads.
 */
export interface AudioSource {
	readonly id: string;
	find(song: Song): Promise<AudioCandidate[]>;
	fetch(candidate: AudioCandidate, options?: FetchOptions): Promise<RawAudio>;
}

/** Splits a recording into stems: audio.cpp's prebuilt CLI or server, called by the Rust worker. */
export interface StemSeparator {
	readonly id: string;
	/** Model name and version, recorded in each song package (see version.ts ModelSet). */
	readonly model: string;
	separate(audio: RawAudio): Promise<SongAudio>;
}

/** One sung word or syllable with its start and end in seconds. */
export interface TimedWord {
	text: string;
	start: number;
	end: number;
}

export interface TimedLine {
	words: TimedWord[];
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

/**
 * Guesses which part sings each lyric line of a duet or group song, for the host to check.
 * Saved parts and hand edits always win over a guess (see parts.ts). First adapter: the rules in
 * parts.ts (take turns by verse, everyone on the chorus). A later, optional adapter can listen to
 * the separated vocal stem and group lines by voice; published singer diarization still gets
 * roughly a quarter of lines wrong (Ng, arXiv 2611.33247; Munakata et al., Interspeech 2024),
 * so its lines come back marked unsure.
 */
export interface PartGuesser {
	readonly id: string;
	/** `singers` are the catalogue's main artists, which name the parts; `packageDir` is the song package. */
	guess(lines: import('./parts.ts').PartLine[], singers: string[], packageDir?: string): Promise<import('./parts.ts').SongParts>;
}

/**
 * Lyrics with section labels that say who sings, such as "[Verse 1: Danny]" or
 * "[Pre-Chorus: Danny, Sandy & Both]" (parts.ts reads them with labelledLines and applyLabels).
 * Planned adapter: Genius, opt-in, on the host's computer. Genius pages label duet sections this
 * way (Trevor's example, 2026-12-03), but its API returns no lyrics, so the adapter has to read the
 * song's page (https://lyricsgenius.readthedocs.io); Trevor to confirm Genius's terms allow that.
 */
export interface PartLabelSource {
	readonly id: string;
	/** The labelled lyrics as plain text, one line per line, or null when the song is not found. */
	labelledLyrics(song: Song): Promise<string | null>;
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

/** Where a room's state is kept: a file next to the room server. */
export interface RoomStore {
	load(code: string): Promise<RoomState | null>;
	save(state: RoomState): Promise<void>;
}

/** How the screens reach their room: a WebSocket today; anything that carries the protocol. */
export interface RoomTransportUrl {
	socketUrl(code: string, params: URLSearchParams): string;
}

/**
 * How guests off the home Wi-Fi reach the room (Trevor, 2026-12-03: Quick Tunnel for now, behind
 * a port so it can be swapped). The first adapter runs Cloudflare's `cloudflared` Quick Tunnel,
 * which gives a temporary https address; a hotspot, a named tunnel or a WebRTC relay could
 * replace it. Only the room's pages and messages pass through it, never processing.
 */
export interface RemoteAccess {
	readonly id: string;
	readonly name: string;
	/** Starts sharing the local room server; resolves with the public https address. */
	open(localUrl: string): Promise<{ publicUrl: string }>;
	close(): Promise<void>;
	/** The public address while open, or null. */
	current(): string | null;
}

/**
 * Reads the sung melody from a song package's separated vocal stem, for the notes lane and for
 * scoring. First adapter: `ProcessorMelody` (box/melody.ts), the Rust processor's own pYIN tracker
 * (`songbird-processor melody`). A neural tracker such as RMVPE could replace it later.
 */
export interface MelodyExtractor {
	readonly id: string;
	/** Tracker name and version, stored as ModelSet.pitch (version.ts). */
	readonly version: string;
	/** `packageDir` is the folder `separate` made: <cache>/<recording sha256>/<model>/. */
	melodyFor(packageDir: string): Promise<import('./melody.ts').Melody>;
}

/**
 * A singing mic, live. Wired mics on the host laptop and guests' phones both implement it; each
 * works out pitch where the mic is and hands over only numbers (Trevor, 2026-12-03: no audio
 * leaves the device). See live-pitch.ts, mic-sync.ts and mic-protocol.ts.
 */
export interface PitchInput {
	/** The room's Mic id this input feeds. */
	readonly micId: string;
	/** Start listening; frames arrive about every 10 ms, in the device's own clock. */
	start(onFrames: (frames: import('./live-pitch.ts').LivePitchFrame[]) => void): Promise<void>;
	stop(): void;
	/** Delay check: listen for the planned beeps and return when each was heard, in device seconds. */
	listenForBeeps(plan: import('./mic-sync.ts').BeepPlan, toDeviceSeconds: (serverSeconds: number) => number): Promise<number[]>;
}
