/**
 * The ports: every part of Songbird that could be swapped talks through one of these
 * interfaces, never to a concrete service. An adapter implements a port; the app picks
 * adapters where they are wired up (the relay, a page, the GPU worker).
 * See docs/architecture.md for the map of ports and their adapters.
 */
import type { About } from './songs/about.ts';
import type { AlbumPage, ArtistPage, ArtistRef, BrowseResults, SongPage } from './songs/browse.ts';
import type { Chart, ChartId, Listens } from './songs/charts.ts';
import type { ListTile, SongList } from './songs/discover.ts';
import type { Song } from './songs/songs.ts';
import type { SongInfo } from './songs/song-info.ts';
import type { SongLyrics } from './songs/song-lyrics.ts';
import type { FoundLyrics } from './lyrics/found.ts';
import type { YouTubeFound } from './prep/prep.ts';

/** Where songs are found: Spotify, a local library, the demo list. */
export interface CatalogProvider {
	readonly id: string;
	readonly name: string;
	search(query: string): Promise<Song[]>;
	get(id: string): Promise<Song | undefined>;
}

/**
 * What a pasted YouTube link needs to become a song (src/lib/core/songs/youtube-link.ts).
 * YouTube's oEmbed and MusicBrainz today (relay/src/youtube-link.ts), neither with a key.
 */
export interface LinkedVideos {
	/** A video's title and channel; null when YouTube has no such video. Throws when YouTube could not be asked. */
	details(video: string): Promise<{ title: string; channel: string } | null>;
	/** Songs whose recordings list this video as theirs, best first; empty when none do. Throws when it could not ask. */
	recordings(video: string): Promise<Song[]>;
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
 * The lyrics entry song prep would time, for the host's Lyrics details before the words are timed
 * (src/lib/core/lyrics/found.ts). LRCLIB today (relay/src/song-lyrics.ts `lrclibFound`). Null when
 * the source did not answer.
 */
export interface LyricsEntrySource {
	entry(song: Pick<Song, 'title' | 'artist' | 'album' | 'duration'>): Promise<FoundLyrics | null>;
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

/** Song charts by country (src/lib/core/songs/charts.ts). Deezer's chart playlists today (relay/src/charts.ts). */
export interface SongCharts {
	/** The chart's songs in order, or null for a chart that is not known. */
	chart(id: ChartId): Promise<Chart | null>;
}

/**
 * Song lists nobody in the room made, for Discover (src/lib/core/songs/discover.ts): editor
 * playlists for singing and genres. Deezer today (relay/src/discover.ts). Opening one gives null
 * for an id it does not offer.
 */
export interface SongLists {
	playlists(): Promise<ListTile[]>;
	genres(): Promise<ListTile[]>;
	playlist(id: string): Promise<SongList | null>;
	genre(id: string): Promise<SongList | null>;
}

/**
 * How often a song has been listened to (src/lib/core/songs/charts.ts). ListenBrainz, matched
 * through MusicBrainz, today (relay/src/charts.ts). Null when the song has no counts.
 */
export interface ListenStats {
	find(song: Pick<Song, 'isrc' | 'title' | 'artist'>): Promise<Listens | null>;
}

/** A song's lyrics for its page (src/lib/core/songs/song-lyrics.ts). LRCLIB today (relay/src/song-lyrics.ts). Null when none are found. */
export interface LyricsSource {
	find(song: Pick<Song, 'title' | 'artist' | 'album' | 'duration'>): Promise<SongLyrics | null>;
}

/**
 * Other artists from an artist's page (src/lib/core/songs/artist-links.ts): similar artists, and
 * the artists of a genre. ListenBrainz and MusicBrainz, found in Deezer, today (relay/src/artist-links.ts).
 */
export interface ArtistLinks {
	/** `limit` asks for fewer than a page's strip, which costs fewer lookups. */
	similar(id: string, name: string, limit?: number): Promise<ArtistRef[]>;
	genre(name: string): Promise<ArtistRef[]>;
}

/**
 * Songs that go with each of a few artists, one list an artist, for a playlist's suggestions
 * (src/lib/core/songs/playlist-picks.ts). Deezer's top songs of the artist and of the artists
 * ListenBrainz calls similar, today (relay/src/playlist-picks.ts). An artist nothing is found for
 * gives an empty list.
 */
export interface SongsLike {
	like(artists: readonly string[]): Promise<Song[][]>;
}

/**
 * A short part of a song's original recording, to hear in search before picking it, with no song
 * prep (src/lib/core/songs/preview.ts). Deezer's 30-second previews today (relay/src/previews.ts).
 */
export interface SongPreviews {
	/** A fresh link to play now, or null when the song has no preview. */
	find(song: Pick<Song, 'id' | 'isrc'>): Promise<string | null>;
}

/**
 * A song's album and the year the song first came out, for the host's queue
 * (src/lib/core/songs/song-info.ts). The album from Deezer and the year from MusicBrainz today
 * (relay/src/song-info.ts).
 */
export interface SongInfoProvider {
	/** What is known; an empty answer when nothing is. */
	info(song: Pick<Song, 'id' | 'isrc'>): Promise<SongInfo>;
}

/**
 * Finds YouTube uploads of a song for its page's Full song player, with no API key
 * (src/lib/core/songs/full-song.ts). The room chains three (relay/src/full-song.ts): song prep's
 * match, MusicBrainz's links by ISRC, and the running machine's YouTube search.
 */
export interface SongVideoFinder {
	/** A short name for logs. */
	readonly id: string;
	/** YouTube video ids, best first; an empty list when it knows none. */
	find(song: Song): Promise<string[]>;
}

/**
 * Searches YouTube for a song's uploads, before anything is downloaded (Trevor, 2026-12-10:
 * search and Change recording should not need a rented machine). Two adapters, tried in this
 * order (`searchInOrder` in src/lib/core/prep/youtube-search.ts): `YouTubeSearch`
 * (relay/src/youtube-search.ts), the relay asking YouTube's own search with no key, and
 * `MachineSearch` there, the running machine's yt-dlp search. Throws when it cannot search;
 * an empty list means YouTube found nothing.
 */
export interface UploadSearch {
	/** A short name for logs. */
	readonly id: string;
	search(title: string, artist: string, video: boolean): Promise<YouTubeFound[]>;
}

/** Asks YouTube whether a video can play in its player on another site (relay/src/full-song.ts: oEmbed). */
export interface VideoEmbedCheck {
	check(video: string): Promise<'ok' | 'blocked' | 'missing' | 'unknown'>;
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

/**
 * Where the original recording is found (Trevor, 2026-12-03): YouTube official uploads. `find`
 * only searches. The rented GPU worker downloads the song itself (Trevor, 2026-12-04: "we have
 * moved to total rental"), so there is no download here; the room searches through
 * `WorkerSearch` in relay/src/prep.ts.
 */
export interface AudioSource {
	readonly id: string;
	find(song: Song): Promise<AudioCandidate[]>;
}

/**
 * Rents a GPU machine for song prep. First optional (Trevor, 2026-12-04: "design port and seams so
 * it can easily be removed if deemed ineffective"), now the only place songs are prepared (Trevor,
 * 2026-12-04: "we have moved to total rental"). An adapter only rents, watches and deletes machines. Everything else (which offer,
 * when to start, time and money limits, the locked link, the worker program) is the same for every
 * provider and lives in `src/lib/core/prep/rented-gpu.ts` and `relay/src/machines.ts`. First adapter:
 * `VastRental` (relay/src/vast.ts), registered in relay/src/gpu-providers.ts.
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
	/** Two-letter country codes the machine must be in; empty or absent for anywhere. */
	countries?: string[];
	/** GPU names never rented. */
	excludeGpus?: string[];
	/** The provider's host ids never rented. */
	avoidHosts?: string[];
	/** Only these machines, or only machines of these hosts (the preferred lists). */
	onlyMachines?: string[];
	onlyHosts?: string[];
	/**
	 * Most offers to return, cheapest first. Providers can count the rows an account searches in a
	 * day (Vast.ai: 20,000, reset at midnight UTC, from its answer's x-ratelimit headers, 2026-12-04).
	 */
	limit?: number;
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
	/** The processor's clock speed in GHz, as the provider lists it; unset when it does not say. */
	cpuGhz?: number;
	/** Memory the rental gets in GB; unset when the provider does not say. */
	ramGb?: number;
	/** The provider's id for the physical machine, which stays the same across its offers. */
	machineId?: string;
	/** The provider's id for whoever runs the machine, who may have several. */
	hostId?: string;
	/** The listing's hardware in the provider's own field names and units, for the exported console. */
	specs?: Record<string, string | number | boolean>;
}

/** Everything a provider needs to start the worker; built by relay/src/machines.ts. */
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
	/** Arguments after `songbird-processor gpu-worker`, limits included. */
	workerArgs: string[];
	/**
	 * The six-part model the machine installs at start (processor/engine.toml ids): the host's
	 * Separation model. The worker's own default when left out.
	 */
	partsModel?: string;
	/**
	 * The room the worker connects out to, with a one-off token (processor/src/tunnel.rs). Given to
	 * it as environment variables.
	 */
	link: { roomUrl: string; token: string };
	/** The machine deletes itself this long after starting, whatever happens. */
	hardStopSeconds: number;
}

export type RentedMachineState = 'starting' | 'running' | 'stopped' | 'failed';

export interface RentedMachine {
	id: string;
	label: string;
	state: RentedMachineState;
	dollarsPerHour?: number;
	gpu?: string;
	place?: string;
	/** The provider's own words when something went wrong. */
	message?: string;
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
	/**
	 * Who sings the line in the recording, by name, when the lyrics source marks it (Unison, through
	 * lyrics/src/unison.rs). A line sung together lists every singer.
	 */
	singers?: string[];
	/**
	 * Sung while the line before it is still being sung, by another singer with other words (from
	 * Unison's line times). The screens show both lines at once (approved mockup "Two singers at
	 * once", 2026-12-06).
	 */
	together?: boolean;
	words: TimedWord[];
}

export interface TimedLyrics {
	lines: TimedLine[];
	source: string;
	/** Alignment model tag (engine, model and hash prefix). */
	aligner?: string;
	/** Who to thank for the lines' singers; Unison asks apps to show it, linked (lyrics/src/unison.rs). */
	singersFrom?: SingersCredit;
}

/** A credit line for singer labels: "Singers from Unison · submitted by rppl3", both parts linked. */
export interface SingersCredit {
	/** The source's name, "Unison". */
	name: string;
	/** The song's page there. */
	url: string;
	/** Who submitted the labels, or empty. */
	by: string;
	/** Their page there, or empty. */
	byUrl: string;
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
	/** Set when a text model reworded the source's text (story facts, src/lib/core/songs/fact-stories.ts). */
	reworded?: boolean;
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

/** One fact a FactPicker chose, with the words of the article that back it up. */
export interface PickedFact {
	text: string;
	quote: string;
}

/**
 * Picks story facts from a song's Wikipedia article (docs/facts.md, src/lib/core/songs/fact-stories.ts):
 * simple rules by default, or a text model on the rented GPU (relay/src/facts.ts). Behind a port
 * so the way facts are picked can be swapped (Trevor, 2026-12-05: "make the ai interchangeable").
 * Answers null when it cannot pick now (no machine running, or it is busy with songs), so the song
 * is asked about later.
 */
export interface FactPicker {
	/** Saved with the facts, such as "rules" or the model's id. */
	readonly id: string;
	/** True when the same article always gives the same picks, so an empty answer is not retried. */
	readonly steady?: boolean;
	pick(song: { title: string; artist: string }, article: string): Promise<PickedFact[] | null>;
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
 * Plays the wired mics through the speakers with their effects (mic-fx.ts). Adapter:
 * `WebAudioMicMonitor` (src/lib/client/mic-monitor.ts) on the host page. Web Audio round trips
 * of about 55 to 67 ms have been reported (sources in the approved proposal,
 * https://claude.ai/artifact/4GNLW8qEECBHpCZvXg6njv), and the card says so.
 * Phone mics are never played.
 */
export interface MicMonitor {
	readonly id: string;
	/** Shown to the host, for example "Songbird's own audio engine". */
	readonly name: string;
	/** Starts, changes or stops monitoring to match the plan. */
	apply(plan: import('./sound/mic-fx.ts').MonitorPlan): Promise<void>;
	status(): Promise<import('./sound/mic-fx.ts').MonitorStatus>;
	/** Each playing mic's sound now, for its meter; cheap enough to read many times a second. */
	meters(): import('./sound/mic-fx.ts').MicMeter[];
	/** Takes away every cut the feedback guard made, on every mic. */
	clearCuts(): void;
	/**
	 * Each mic's level now in dB, after its fader and Master, read as often as a screen draws
	 * (the mixer's output wave). An adapter that cannot read it quickly leaves it out.
	 */
	levels?(): number[];
	/** Speaker and output device names the host can pick for the mics. */
	outputs(): Promise<string[]>;
	/** Measures mic to speaker delay in ms. */
	testDelay(): Promise<number>;
}

/** Which parts of a song to play (trim.ts); with no plan a song plays straight through. */
export type PlayPlan = import('./playback/trim.ts').PlayPlan;

/**
 * Plays a song's stems together on the stage, sample-locked to one audio clock. The adapter
 * (`SignalsmithTransport`, src/lib/client/signalsmith-transport.ts) plays every stem from the song
 * engine's one AudioWorklet (song-engine.ts), as it is or through the key and tempo stretchers. Per-stem volume stays outside the transport, so faders move instantly.
 */
export interface StemTransport {
	/** Starts every stem at `contextTime` on the audio clock, `songSeconds` into the song. */
	start(contextTime: number, songSeconds: number, plan?: PlayPlan): void;
	/** Stops at once, or fades out quickly from `when` on the audio clock. */
	stop(when?: number): void;
	/** False when this adapter cannot change key or tempo. */
	setKey(semitones: number): boolean;
	setRate(rate: number): boolean;
	/** Seconds into the original song now, or null when stopped. Lyrics and scoring read this. */
	songTime(): number | null;
	/** Lets go of anything the adapter holds beyond its sources (a worklet, copies of the stems). */
	dispose?(): void;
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
 * Similar artists and their best-known songs, for "You might like". Adapter: ListenBrainz (no
 * key, relay/src/suggest-sources.ts).
 */
export interface SimilarityProvider {
	readonly id: string;
	/** Artists like this one, score 0 to 1, best first. */
	similarArtists(artist: string, limit: number): Promise<{ name: string; score: number }[]>;
	topSongs(artist: string, limit: number): Promise<SongRef[]>;
}

/**
 * What is popular now, a page at a time so a list can grow as far as it is read. Adapter:
 * ListenBrainz sitewide statistics.
 */
export interface PopularityProvider {
	readonly id: string;
	/**
	 * Popular songs from place `offset` of the source's list, most played first, and the place the
	 * next page starts at (null when the list has ended). Throws when the source did not answer.
	 */
	topSongs(offset: number): Promise<{ songs: SongRef[]; next: number | null }>;
}

/**
 * A lead singer's voice type, to guess the range of a song nobody has prepared yet
 * (`profileFromVoiceType`). Adapter: Wikidata voice type, P412 (relay/src/suggest-sources.ts). Same-artist
 * songs already prepared are tried first, in the room, with no lookup.
 */
export interface VoicePriorProvider {
	readonly id: string;
	voiceType(artist: string): Promise<import('./suggest/song-profile.ts').VoiceType | null>;
}
