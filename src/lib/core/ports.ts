/**
 * The ports: every part of Songbird that could be swapped talks through one of these
 * interfaces, never to a concrete service. An adapter implements a port; the app picks
 * adapters at start-up (desktop app or Songbird Box, Spotify or a local library, and so on).
 * See docs/architecture.md for the map of ports and their adapters.
 */
import type { RoomState } from './room/queue.ts';
import type { About } from './songs/about.ts';
import type { AlbumPage, ArtistPage, BrowseResults, SongPage } from './songs/browse.ts';
import type { Song } from './songs/songs.ts';

/** Where songs are found: Spotify, a local library, the demo list. */
export interface CatalogProvider {
	readonly id: string;
	readonly name: string;
	search(query: string): Promise<Song[]>;
	get(id: string): Promise<Song | undefined>;
}

/**
 * Browsing the catalogue by artist and album, and a song's own page (src/lib/core/songs/browse.ts).
 * Deezer today (relay/src/browse.ts). Each gives null for an id it does not know.
 */
export interface CatalogBrowser {
	/** Artists and albums for a search; songs come from CatalogProvider.search. */
	find(query: string): Promise<BrowseResults>;
	artist(id: string): Promise<ArtistPage | null>;
	album(id: string): Promise<AlbumPage | null>;
	song(id: string): Promise<SongPage | null>;
}

/**
 * More about an artist or album for its page: Wikipedia's opening paragraph and picture, and
 * years, country and genres (src/lib/core/songs/about.ts). MusicBrainz, Wikidata and Wikipedia
 * today (relay/src/about.ts). The names find it when no catalogue link is recorded.
 */
export interface AboutProvider {
	artist(id: string, name: string): Promise<About | null>;
	album(id: string, title: string, artist: string): Promise<About | null>;
}

/**
 * A short part of a song's original recording, to hear in search before picking it, with no song
 * prep (src/lib/core/songs/preview.ts). Deezer's 30-second previews today (relay/src/previews.ts).
 */
export interface SongPreviews {
	/** A fresh link to play now, or null when the song has no preview. */
	find(song: Pick<Song, 'id' | 'isrc'>): Promise<string | null>;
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
 * Where the original recording comes from (Trevor, 2026-12-03): YouTube official uploads, or
 * later a watched local folder of owned files. `find` is cheap (search only); `fetch` downloads.
 * Today the rented GPU worker searches YouTube and downloads the song itself (Trevor, 2026-12-04:
 * "we have moved to total rental"), so the room server only uses `find`, through `WorkerSearch` in
 * box/prep.ts.
 */
export interface AudioSource {
	readonly id: string;
	find(song: Song): Promise<AudioCandidate[]>;
	fetch(candidate: AudioCandidate, options?: FetchOptions): Promise<RawAudio>;
}

/**
 * Splits a recording into stems: audio.cpp's prebuilt CLI, called by the Rust worker on a rented
 * GPU machine (`GpuRental`). The room server no longer separates songs itself: it sends whole songs
 * to the worker's /jobs (box/prep.ts), so no adapter implements this port today.
 */
export interface StemSeparator {
	readonly id: string;
	/** Model name and version, recorded in each song package (see version.ts ModelSet). */
	readonly model: string;
	separate(audio: RawAudio): Promise<SongAudio>;
}

/**
 * Rents a GPU machine for song prep. First optional (Trevor, 2026-12-04: "design port and seams so
 * it can easily be removed if deemed ineffective"), now the only place songs are prepared (Trevor,
 * 2026-12-04: "we have moved to total rental"). An adapter only rents, watches and deletes machines. Everything else (which offer,
 * when to start, time and money limits, the locked link, the worker program) is the same for every
 * provider and lives in `src/lib/core/prep/rented-gpu.ts` and `box/rented-gpu.ts`. First adapter:
 * `VastRental` (box/vast.ts), registered in box/gpu-providers.ts.
 */
export interface GpuRental {
	readonly id: string;
	/** The provider's name as people know it, such as "Vast.ai". */
	readonly name: string;
	/** Machines for rent now that pass the filter, any order. */
	offers(filter: GpuOfferFilter): Promise<GpuOffer[]>;
	/** Rent one and start the worker on it. Resolves once the provider has accepted. */
	start(offer: GpuOffer, launch: WorkerLaunch): Promise<RentedMachine>;
	status(machineId: string): Promise<RentedMachine>;
	/** Delete the machine for good, so it stops costing anything. */
	stop(machineId: string): Promise<void>;
	/** This account's machines whose label starts with `labelPrefix`, to clean up after a crash. */
	list(labelPrefix: string): Promise<RentedMachine[]>;
	/**
	 * Whose account the key opens, for signing in: null when the provider refuses the key. Throws
	 * when the provider cannot be reached.
	 */
	account(): Promise<GpuAccount | null>;
	/** Delete the key itself at the provider, so no copy of it works again (signing out). */
	deleteKey(): Promise<void>;
}

/** The account behind a rental key, as the host sees it when signed in. */
export interface GpuAccount {
	email?: string;
	/** Prepaid credit left, in dollars, when the provider says. */
	balance?: number;
	/** Whether this key may delete itself, so signing out can offer to. */
	canDeleteKey: boolean;
}

export interface GpuOfferFilter {
	maxDollarsPerHour: number;
	minGpuRamGb: number;
	/** 0 to 1, the provider's own measure of how often the machine stays up. */
	minReliability: number;
	minMbps: number;
	/** Newest CUDA version the machine's driver must support, for the worker image's base. */
	minCuda: number;
	diskGb: number;
	/** GPU names allowed, as the provider writes them ("RTX 4090"); empty or absent for any. */
	gpus?: string[];
	/** Fewest processor cores, for encoding stems while the GPU works (worker/profile.json). */
	minCpuCores?: number;
	/** Most the host may charge for data into the machine (its model and song downloads), $/GB. */
	maxDataInDollarsPerGb?: number;
	/** GPU names never rented. */
	excludeGpus?: string[];
	/** The provider's host ids never rented. */
	avoidHosts?: string[];
	/** Only these machines, or only machines of these hosts (the preferred lists). */
	onlyMachines?: string[];
	onlyHosts?: string[];
}

export interface GpuOffer {
	id: string;
	gpu: string;
	gpuRamGb: number;
	/** The machine itself, without storage or data. */
	dollarsPerHour: number;
	storageDollarsPerGbMonth: number;
	/** Data from the machine to us, and from us to it. */
	downloadDollarsPerGb: number;
	uploadDollarsPerGb: number;
	reliability: number;
	downMbps: number;
	upMbps: number;
	cuda: number;
	/** Where it is, as the provider words it, such as "Quebec, CA". */
	place: string;
	/** Processor cores the rental gets; unset when the provider does not say. */
	cpuCores?: number;
	/** The provider's id for the physical machine, which stays the same across its offers. */
	machineId?: string;
	/** The provider's id for whoever runs the machine, who may have several. */
	hostId?: string;
}

/** Everything a provider needs to start the worker; built by box/rented-gpu.ts. */
export interface WorkerLaunch {
	/** Names this install's machines, so cleanup never touches anyone else's. */
	label: string;
	/** Docker image rented as it is (worker/profile.json, image.rent). */
	image: string;
	/**
	 * Songbird's programs and tools as one gzipped tar (a release asset), with its SHA-256; the
	 * machine checks it before unpacking.
	 */
	bundle: { url: string; sha256: string };
	diskGb: number;
	/** Port the worker listens on inside the machine. */
	port: number;
	/** Arguments after `songbird-processor gpu-worker`, port and limits included. */
	workerArgs: string[];
	/**
	 * How the worker is reached: the worker's end of the locked link (PEM text, for the desktop room
	 * server), or the night's room it connects out to with a one-off token (Songbird in the
	 * browser, processor/src/tunnel.rs). Given to it as environment variables.
	 */
	link: { ca: string; cert: string; key: string } | { roomUrl: string; token: string };
	/** The machine deletes itself this long after starting, whatever happens. */
	hardStopSeconds: number;
}

export type RentedMachineState = 'starting' | 'running' | 'stopped' | 'failed';

export interface RentedMachine {
	id: string;
	label: string;
	state: RentedMachineState;
	/** host:port where the worker answers, once known. */
	address?: string;
	dollarsPerHour?: number;
	gpu?: string;
	place?: string;
	/** The provider's own words when something went wrong. */
	message?: string;
}

/**
 * Keeps secrets the host types in, such as a GPU provider's API key, out of Songbird's own files.
 * First adapter: `OsSecrets` (box/secrets.ts), the system keychain through Bun.secrets.
 */
export interface SecretStore {
	get(name: string): Promise<string | null>;
	set(name: string, value: string): Promise<void>;
	delete(name: string): Promise<boolean>;
}

/** One sung word or syllable with its start and end in seconds. */
export interface TimedWord {
	text: string;
	start: number;
	end: number;
}

export interface TimedLine {
	/** The line as the lyrics source wrote it; with the line index, what duet parts attach to. */
	text?: string;
	/** The section label this line follows in the source ("Chorus", "Verse 2: Theo"). */
	section?: string;
	words: TimedWord[];
}

export interface TimedLyrics {
	lines: TimedLine[];
	source: string;
	/** Alignment model tag (engine, model and hash prefix), stored as ModelSet.alignment. */
	aligner?: string;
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
	guess(lines: import('./lyrics/parts.ts').PartLine[], singers: string[], packageDir?: string): Promise<import('./lyrics/parts.ts').SongParts>;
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

/**
 * One line of lyrics as a lyrics database gives it. `start` and `end` are seconds on the
 * database's own timeline (the album track), only when it is line-synced. They are hints for
 * alignment, never shown as they are: a music video's audio can start earlier or later.
 */
export interface LyricsLine {
	text: string;
	start?: number;
	end?: number;
	section?: string;
}

/** The words of a song, before they are timed. */
export interface LyricsText {
	lines: LyricsLine[];
	/** Every line has a start time. */
	synced: boolean;
	/** The database says the song has no words. */
	instrumental: boolean;
	/** Aligner language label guessed from the words ("English", "Spanish", ...), if any. */
	language?: string;
	/** Where the words came from, e.g. "lrclib:12345". */
	source: string;
}

/**
 * Where the words come from: LRCLIB first. Only song metadata (title, artist, album, length) is
 * sent; audio never leaves the hub (Trevor, 2026-12-03).
 */
export interface LyricsSource {
	readonly id: string;
	find(song: Song): Promise<LyricsText | null>;
}

/**
 * Times every word against the song's own separated vocal stem, on the hub, so the timings
 * follow the exact upload being played (music video intros included). First adapter: the Rust
 * `songbird-lyrics` binary running audio.cpp's Qwen3 forced aligner.
 */
export interface LyricsAligner {
	readonly id: string;
	/** Model tag, recorded in each song package (version.ts ModelSet.alignment). */
	readonly model: string;
	align(text: LyricsText, vocalsPath: string): Promise<TimedLyrics>;
}

/** What a fact is about, so screens can label it ("THE STORY", "CHARTS"). */
export type FactKind = 'story' | 'credit' | 'release' | 'chart' | 'award' | 'stat' | 'lyric-note';

/** A short fact about a song, always with where it came from (docs/facts.md). */
export interface Fact {
	/** Stable for the same song, source and words, so a fact the host hides stays hidden. */
	id: string;
	/** One or two sentences, at most FACT_MAX_LENGTH characters. */
	text: string;
	kind: FactKind;
	about: 'song' | 'artist' | 'album';
	/** Shown on the TV: "via Wikipedia". */
	sourceName: string;
	/** Shown on phones as a link. */
	sourceUrl: string;
	/** Set when the text carries a license, such as "CC BY-SA 4.0" for Wikipedia text. */
	license?: string;
	/** A Genius note tied to a lyric fragment; `at` is filled in once lyrics are aligned. */
	lyric?: { fragment: string; at?: number };
	/**
	 * For facts Songbird writes itself (from MusicBrainz and Wikidata): what the sentence says, so
	 * each screen words it in its own language (src/lib/client/words.ts factText). `text` keeps the
	 * English for the fact's id and for files saved before this.
	 */
	words?: FactWords;
}

/** The sentences Songbird builds from structured data. Names and dates are data, not words. */
export type FactWords =
	| { id: 'written-by'; names: string[] }
	| { id: 'music-words-by'; music: string[]; lyrics: string[] }
	| { id: 'produced-by'; names: string[] }
	/** `date` is "1987", "1987-07" or "1987-07-27"; `first` for MusicBrainz's first release. */
	| { id: 'released'; date: string; first: boolean }
	| { id: 'number-ones'; count: number; chart: string }
	| { id: 'chart-peak'; rank: number; chart: string; year: string | null }
	| { id: 'award-won'; award: string; year: string | null }
	| { id: 'award-nominated'; award: string }
	| { id: 'recorded-at'; places: string[] };

/** The IDs one source finds for a song, handed to the next so it need not guess by title. */
export interface SongIds {
	isrc?: string;
	/** MusicBrainz recording id. */
	musicbrainz?: string;
	/** Wikidata item, such as "Q123". */
	wikidata?: string;
	/** English Wikipedia article title. */
	wikipedia?: string;
	genius?: string;
}

/**
 * Where song facts come from: MusicBrainz, Wikidata and Wikipedia first, Genius and others
 * later. Providers run in order when a song is queued; each gets the IDs found so far.
 */
export interface FactsProvider {
	readonly id: string;
	readonly name: string;
	readonly needsKey: boolean;
	factsFor(song: Song, known: SongIds): Promise<{ facts: Fact[]; ids: SongIds }>;
}

/** Where a room's state is kept: a file next to the room server. */
export interface RoomStore {
	load(code: string): Promise<RoomState | null>;
	save(state: RoomState): Promise<void>;
}

/**
 * Where favorites and song history are kept between nights: a JSON file next to the room's
 * (box/library-store.ts). Kept apart from RoomStore so a new room never loses them.
 */
export interface LibraryStore {
	load(): Promise<import('./songs/library.ts').Library>;
	save(library: import('./songs/library.ts').Library): Promise<void>;
}

/** How the screens reach their room: a WebSocket today; anything that carries the protocol. */
export interface RoomTransportUrl {
	socketUrl(code: string, params: URLSearchParams): string;
}

/**
 * How phones reach the room. Every guest joins through the Songbird relay (box/relay-access.ts;
 * Trevor, 2026-12-04: "let's just have it all go through the durable object"); behind a port so
 * it can be swapped (Trevor, 2026-12-03). Only the room's pages and messages pass through it,
 * never processing.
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
 * scoring. Today the rented GPU worker runs the Rust processor's own pYIN tracker and sends
 * `melody.json` (processor/src/jobs.rs), so no adapter on the host implements this. A neural tracker
 * such as RMVPE could replace it later.
 */
export interface MelodyExtractor {
	readonly id: string;
	/** Tracker name and version, stored as ModelSet.pitch (version.ts). */
	readonly version: string;
	/** `packageDir` is the folder `separate` made: <cache>/<recording sha256>/<model>/. */
	melodyFor(packageDir: string): Promise<import('./singing/melody.ts').Melody>;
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
	start(onFrames: (frames: import('./singing/live-pitch.ts').LivePitchFrame[]) => void): Promise<void>;
	stop(): void;
	/** Delay check: listen for the planned beeps and return when each was heard, in device seconds. */
	listenForBeeps(plan: import('./singing/mic-sync.ts').BeepPlan, toDeviceSeconds: (serverSeconds: number) => number): Promise<number[]>;
}

/**
 * Builds a song's map when it is prepared: sung lines, beats and bar starts (trim.ts), for
 * skipping intros, trimming breaks and counting singers in. First adapter: `ProcessorSongMapper`
 * (box/beats.ts), Beat This! through its MIT-licensed pure-Rust port, the `beat-this` crate
 * (https://crates.io/crates/beat-this; Foscarin et al., ISMIR 2024, https://arxiv.org/pdf/2407.21658),
 * run by `songbird-processor beats`. Measured in docs/beats.md. A song with no beats still plays;
 * trims then use plain fades.
 */
export interface SongMapper {
	readonly id: string;
	/** Tracker name and version, so maps made with an older one can be redone. */
	readonly version: string;
	/** `packageDir` holds the stems; `lines` come from the song's lyric timings (linesFromLyrics). */
	mapFor(packageDir: string, lines: import('./playback/trim.ts').Span[]): Promise<import('./playback/trim.ts').SongMap>;
}

/**
 * Plays the wired mics through the speakers with their effects (mic-fx.ts). First adapter:
 * `NativeMicMonitor`, the desktop app's own Rust engine (`monitor/`, cpal), which reaches the
 * speakers in about 10 to 20 ms. Fallback: `WebAudioMicMonitor` for an admin page in a plain
 * browser, which is slower (Web Audio round trips of about 55 to 67 ms have been reported; sources in
 * the approved proposal, https://claude.ai/artifact/4GNLW8qEECBHpCZvXg6njv) and says so.
 * Phone mics are never played.
 */
export interface MicMonitor {
	readonly id: string;
	/** Shown to the host, for example "Songbird's own audio engine". */
	readonly name: string;
	/** Starts, changes or stops monitoring to match the plan. */
	apply(plan: import('./sound/mic-fx.ts').MonitorPlan): Promise<void>;
	status(): Promise<import('./sound/mic-fx.ts').MonitorStatus>;
	/** Speaker and output device names the host can pick for the mics. */
	outputs(): Promise<string[]>;
	/** Measures mic to speaker delay in ms (the native engine plays a click and listens for it). */
	testDelay(): Promise<number>;
}

/** Which parts of a song to play (trim.ts); with no plan a song plays straight through. */
export type PlayPlan = import('./playback/trim.ts').PlayPlan;

/**
 * Plays a song's stems together on the stage, sample-locked to one audio clock. The first adapter
 * (`PlainTransport`, src/lib/client/stem-player.ts) starts one Web Audio buffer source per stem;
 * a key and tempo adapter can replace it without the stage changing ("Research key and tempo
 * change" thread). Per-stem volume stays outside the transport, so faders move instantly.
 */
export interface StemTransport {
	/** Starts every stem at `contextTime` on the audio clock, `songSeconds` into the song. */
	start(contextTime: number, songSeconds: number, plan?: PlayPlan): void;
	stop(): void;
	/** False when this adapter cannot change key or tempo. */
	setKey(semitones: number): boolean;
	setRate(rate: number): boolean;
	/** Seconds into the original song now, or null when stopped. Lyrics and scoring read this. */
	songTime(): number | null;
	/** Lets go of anything the adapter holds beyond its sources (a worklet, copies of the stems). */
	dispose?(): void;
}

/**
 * Measures how loud a song is for even volume (sound.ts). Today the rented GPU worker runs the Rust
 * processor's EBU R128 meter and sends `loudness.json` (processor/src/jobs.rs), so no adapter on the
 * host implements this.
 */
export interface LoudnessMeter {
	readonly id: string;
	/** Measures a stem package (its stems added up) and stores loudness.json beside them. */
	ofPackage(packageDir: string): Promise<import('./sound/sound.ts').Loudness>;
	/** Measures one audio file, such as the original when vocal removal is off. Nothing is stored. */
	ofFile(path: string): Promise<import('./sound/sound.ts').Loudness>;
}

/**
 * Song suggestions (docs/suggestions.md) come from two separate engines (Trevor, 2026-12-03: what
 * you would sing well and what you might like "could be separate things"). Voice fit is worked
 * out locally (suggest/fit.ts, suggest/rank.ts); taste uses outside data through these ports.
 * Only song and artist names go out; outside songs are looked up in the catalogue before they
 * are offered.
 */
export interface SongRef {
	title: string;
	artist: string;
	/** People who played it, when the source says. */
	listeners?: number;
}

/**
 * Similar artists and their best-known songs, for "You might like". Adapters: ListenBrainz (no
 * key) and Last.fm with the host's own key (relay/src/suggest-sources.ts).
 */
export interface SimilarityProvider {
	readonly id: string;
	/** Artists like this one, score 0 to 1, best first. */
	similarArtists(artist: string, limit: number): Promise<{ name: string; score: number }[]>;
	topSongs(artist: string, limit: number): Promise<SongRef[]>;
}

/** What is popular now. Adapter: ListenBrainz sitewide statistics. */
export interface PopularityProvider {
	readonly id: string;
	topSongs(limit: number): Promise<SongRef[]>;
}

/**
 * A lead singer's voice type, to guess the range of a song nobody has prepared yet
 * (`profileFromVoiceType`). Adapter: Wikidata voice type, P412 (relay/src/suggest-sources.ts). Same-artist
 * songs already prepared are tried first, in the room server, with no lookup.
 */
export interface VoicePriorProvider {
	readonly id: string;
	voiceType(artist: string): Promise<import('./suggest/song-profile.ts').VoiceType | null>;
}

/** A controller button going down or up, or a controller arriving or leaving (src/lib/core/controller/pad.ts). */
export type PadEvent =
	| { kind: 'down' | 'up'; button: import('./controller/pad.ts').PadButton; pad: import('./controller/pad.ts').PadInfo }
	| { kind: 'connected' | 'disconnected'; pad: import('./controller/pad.ts').PadInfo };

/**
 * Game controllers (docs/controllers.md). Adapters in src/lib/client/pad-sources.ts: the desktop
 * app reads controllers natively (gilrs, src-tauri/src/gamepad.rs); a page in a plain browser
 * reads the browser's Gamepad API.
 */
export interface ControllerSource {
	readonly id: string;
	/** Starts listening; returns a function that stops. */
	start(listener: (event: PadEvent) => void): () => void;
	/** A short buzz on a pad, where the system allows it. */
	rumble?(padId: string): void;
}

/**
 * The desktop app's own updates from GitHub Releases (docs/releasing.md). Adapter:
 * `TauriAppUpdater` (src/lib/client/app-updates.svelte.ts), which calls the commands in
 * src-tauri/src/updates.rs. A Songbird Box or an admin page in a plain browser has none.
 * Rules for what the Updates card shows are in `updates.ts`.
 */
export interface AppUpdater {
	status(): Promise<import('./updates/updates.ts').UpdateStatus>;
	/** "Check now". */
	check(): Promise<import('./updates/updates.ts').UpdateStatus>;
	setSettings(settings: import('./updates/updates.ts').UpdateSettings): Promise<import('./updates/updates.ts').UpdateStatus>;
	/** The Update button: download, then restart on the new version. Answers at once. */
	install(): Promise<import('./updates/updates.ts').UpdateStatus>;
	/** Stops the Update button's download. */
	cancel(): Promise<import('./updates/updates.ts').UpdateStatus>;
}

/** What the device says about itself. Fields it cannot read are left out. */
export interface HardwareInfo {
	cpu: string;
	cores: number;
	memoryBytes: number;
	freeMemoryBytes?: number;
	freeDiskBytes?: number;
	system: string;
	batteryPercent?: number;
	charging?: boolean;
}

/** The rented GPU account, as a device check sees it (box/rented-gpu.ts). */
export interface RentalInfo {
	/** The provider's name: "Vast.ai". */
	provider: string;
	/** No key kept, a key the provider accepts, or one it turned down. */
	key: 'none' | 'kept' | 'refused';
	/** Prepaid credit left, in dollars, when the provider says. */
	balance?: number;
}

/** Parts of a check that depend on how the host set Songbird up, not on the hardware. */
export interface SetupInfo {
	/** The Songbird relay every guest joins through. */
	relay?: 'reachable' | 'unreachable';
	/** The rented GPU account all song prep runs on (Trevor, 2026-12-04: "total rental"). */
	rental?: RentalInfo;
}

/**
 * What device checks can ask of the device they run on (Trevor, 2026-12-04: a modular in-app
 * diagnostic). The room server answers it on a laptop or Box; the phone app's Rust commands on a
 * phone. Nothing here rents a machine or spends money.
 */
export interface DeviceProbe {
	hardware(): Promise<HardwareInfo>;
	setup(): Promise<SetupInfo>;
	/** Machines for rent now within the host's limits, cheapest first. Throws without a usable key. */
	gpuOffers(): Promise<{ gpu: string; dollarsPerHour: number }[]>;
	/** Whether the bundle a rented machine fetches (worker/profile.json) is published. */
	gpuWorkerPublished(): Promise<boolean>;
}
