/**
 * Song suggestions for a room: keeps singers' voices and the host's settings, learns from every
 * scored song, gathers candidate songs (the library, tonight's queue, outside sources) and
 * answers each phone with its two lists (src/lib/core/suggest/rank.ts).
 *
 * Outside lookups are slow (one call a second per service), so a phone is answered straight
 * away with what is known, and again when more arrives. Nothing here blocks the room.
 *
 * Runs in the relay's room (src/room.ts), which keeps the voices and settings in the host's own
 * object.
 */
import { NIGHT_GAP_MS, songKey, type Library } from '../../src/lib/core/songs/library.ts';
import type { Melody } from '../../src/lib/core/singing/melody.ts';
import type { CatalogProvider, PopularityProvider, SimilarityProvider, SongRef, VoicePriorProvider } from '../../src/lib/core/ports.ts';
import { normalizeName, sameSinger, singersOf, type RoomState } from '../../src/lib/core/room/queue.ts';
import type { Role, ServerMessage } from '../../src/lib/core/room/protocol.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { foldForSearch } from '../../src/lib/core/languages/text.ts';
import { FIT_RULES } from '../../src/lib/core/suggest/fit.ts';
import { KEY_RANGE } from '../../src/lib/core/playback/key-tempo.ts';
import {
	loadSuggestSettings,
	SUGGEST_ALLOWED,
	suggestCount,
	type PrepareView,
	type SuggestAdminView,
	type SuggestMessage,
	type SuggestSettings,
	type SuggestionsView
} from '../../src/lib/core/suggest/messages.ts';
import { rankRoom, rankShelves, type Candidate, type Shelves } from '../../src/lib/core/suggest/rank.ts';
import type { Performance } from '../../src/lib/core/suggest/singer-profile.ts';
import { profileFromArtist, profileFromVoiceType, songProfile, spansFromRanges, type SongVocalProfile, type VoiceType } from '../../src/lib/core/suggest/song-profile.ts';
import { librarySongs, singersTonight, tasteOf, tonightCounts } from '../../src/lib/core/suggest/taste.ts';
import {
	addRangeCheck,
	emptyBook,
	entryOf,
	forget,
	forgetOldNights,
	learn,
	notForMe,
	parseBook,
	voiceView,
	voiceViews,
	type VoiceBook
} from '../../src/lib/core/suggest/voices.ts';
import { ListenBrainzPopularity, ListenBrainzSimilarity, PoliteFetch, WikidataVoiceType } from './suggest-sources.ts';

/** Artists of a person's taste looked up outside, similar artists each, and songs each. */
const TASTE_ARTISTS = 3;
const SIMILAR_ARTISTS = 4;
const SONGS_EACH = 2;
/** Popular songs are read again after a day: charts move slowly (our own pick). */
const POPULAR_FRESH_MS = 24 * 60 * 60_000;
/** After the popular source fails, it is asked again this much later (PoliteFetch keeps a failure that long). */
const POPULAR_RETRY_MS = 10 * 60_000;
/** Popular songs found in the catalogue between answers to the screens that are waiting for them. */
const POPULAR_ANSWER_EVERY = 10;
/**
 * Lists are sent again at most this often while outside lookups come in one a second, so a long
 * list is not sent whole for every artist looked up (our own pick).
 */
const LOOKUP_REFRESH_MS = 3000;
/** Most songs kept on the admin's Prepare ahead list. */
const PREPARE_LIST = 30;

/**
 * Popular songs wanted for lists of `limit` songs: twice as many, since the first list may take
 * up to `limit` of them before the second is filled.
 */
function popularFor(limit: number): number {
	return limit * 2;
}

export type Socket = { send(text: string): unknown };
interface Peer {
	role: Role;
	name?: string;
}

/**
 * What a socket is looking at: lists for one person or the room (a phone's For you, the host's
 * Discover), the admin's Suggestions settings, or both on the host screen. `name` is who the lists
 * are for: the phone's own name, or the singer the host picked ('' for everyone).
 */
export interface SuggestWatch {
	list?: { name: string; request: Extract<SuggestMessage, { type: 'suggest' }> };
	admin?: boolean;
}

/**
 * Which sockets hear again when the lists change. The relay keeps this on each socket, so it
 * lasts while the room sleeps between messages; elsewhere a Map does (`memoryWatchers`).
 */
export interface SuggestWatchers {
	get(ws: Socket): SuggestWatch | undefined;
	set(ws: Socket, watch: SuggestWatch): void;
	delete(ws: Socket): void;
	all(): Iterable<[Socket, SuggestWatch]>;
}

export function memoryWatchers(): SuggestWatchers {
	const map = new Map<Socket, SuggestWatch>();
	return { get: (ws) => map.get(ws), set: (ws, watch) => void map.set(ws, watch), delete: (ws) => void map.delete(ws), all: () => map.entries() };
}

/** What is kept between rooms: the host's settings and singers' voices. */
export interface SuggestStored {
	settings: unknown;
	voices: unknown;
}

export interface SuggestionDeps {
	stored: SuggestStored;
	/** Keeps a changed part of `stored`. */
	save: <K extends keyof SuggestStored>(what: K, value: SuggestStored[K]) => Promise<void>;
	/** Defaults to a Map (`memoryWatchers`). */
	watchers?: SuggestWatchers;
	/** Contact details for outside services' User-Agent (MusicBrainz asks for them). */
	contact?: string;
	library: () => Library;
	room: () => RoomState;
	catalog: CatalogProvider;
	isPrepared: (song: Song) => boolean;
	/** A prepared song's melody.json, if it has one. Never starts making one. */
	readMelody: (song: Song) => Promise<Melody | null>;
	/** Called when the songs to prepare ahead change; the server combines them with favorites. */
	prepareChanged: () => void;
	prepareNow: (song: Song) => void;
	/** For duets: the stretches each of two singers would sing, null without timed lyrics. */
	duetRanges: (song: Song) => Promise<[[number, number][], [number, number][]] | null>;
	/** Tells the phones which lists are on. */
	publish: (message: ServerMessage) => void;
	/** The outside sources, behind their ports. Defaults to ListenBrainz and Wikidata (suggest-sources.ts). */
	sources?: { similar: SimilarityProvider[]; popularity: PopularityProvider; voicePrior: VoicePriorProvider };
}

export class Suggestions {
	settings: SuggestSettings;
	#book: VoiceBook;
	#watchers: SuggestWatchers;
	#similar: SimilarityProvider[];
	#popularity: PopularityProvider;
	#voicePrior: VoicePriorProvider;
	/** Measured profiles by song id (null: prepared, but no melody). */
	#profiles = new Map<string, SongVocalProfile | null>();
	/** Measured profiles with duet parts, by song id and the room's parts revision. */
	#duetProfiles = new Map<string, SongVocalProfile | null>();
	#voiceTypes = new Map<string, VoiceType | null>();
	/** Outside songs found in the catalogue, by folded artist and title. */
	#resolved = new Map<string, Song | null>();
	/** Similar-artist candidates per folded taste artist. */
	#similarSongs = new Map<string, Candidate[]>();
	/**
	 * Popular songs found in the catalogue so far, and where the source's list goes on (null: it has
	 * ended). It is read a page at a time, only as far as the longest list asked for needs.
	 */
	#popular: { at: number; songs: Candidate[]; next: number | null } | null = null;
	#pending = new Set<string>();
	/** Songs suggested lately without a measured range, for Prepare ahead. Newest last. */
	#unmeasured = new Map<string, PrepareView>();
	#refreshTimer: ReturnType<typeof setTimeout> | undefined;
	#lookupTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(private readonly deps: SuggestionDeps) {
		this.settings = loadSuggestSettings(deps.stored.settings);
		this.#book = parseBook(deps.stored.voices);
		this.#watchers = deps.watchers ?? memoryWatchers();
		const web = new PoliteFetch(deps.contact);
		this.#similar = deps.sources?.similar ?? [new ListenBrainzSimilarity(web)];
		this.#popularity = deps.sources?.popularity ?? new ListenBrainzPopularity(web);
		this.#voicePrior = deps.sources?.voicePrior ?? new WikidataVoiceType(web);
	}

	/** Which lists phones show, sent when a phone connects and when the host changes them. */
	flags(): ServerMessage {
		const { fits, taste, rangeCheck } = this.settings;
		return { type: 'suggestOn', fits, taste, rangeCheck };
	}

	/** Learns each singer's voice from a finished song's scored singing. */
	learn(performances: readonly (Performance & { singer: string })[]): void {
		if (!performances.length) return;
		let book = this.#book;
		for (const p of performances) book = learn(book, p.singer, p);
		this.#setBook(book);
	}

	/** Songs to get ready ahead, when the host turned that on: suggested songs whose range is unknown. */
	toPrepare(): Song[] {
		if (!this.settings.prepareAhead) return [];
		return [...this.#unmeasured.values()]
			.reverse()
			.map((p) => p.song)
			.filter((song) => !this.deps.isPrepared(song));
	}

	close(ws: Socket): void {
		this.#watchers.delete(ws);
	}

	/** The library or the room changed (a song ended, a favorite was added): lists may change. */
	changed(): void {
		this.#refreshSoon();
	}

	async handle(ws: Socket, message: SuggestMessage, peer: Peer): Promise<void> {
		if (!SUGGEST_ALLOWED[peer.role].includes(message.type)) {
			ws.send(JSON.stringify({ type: 'error', reason: 'not-allowed' } satisfies ServerMessage));
			return;
		}
		// The host has no name of its own: its lists are for the singer it picked, or the room.
		const name = normalizeName((peer.role === 'admin' && message.type === 'suggest' ? message.singer : peer.name) ?? '');
		const now = Date.now();
		switch (message.type) {
			case 'suggest':
				if (!name && !(peer.role === 'admin' && message.mode === 'room')) return;
				this.#watchers.set(ws, { ...this.#watchers.get(ws), list: { name, request: message } });
				return this.#answer(ws, name, message);
			case 'rangeCheck':
				if (!name || !this.settings.rangeCheck) return;
				this.#setBook(addRangeCheck(this.#book, name, message.lowest, message.highest, now));
				return;
			case 'notForMe':
				if (!name) return;
				this.#setBook(notForMe(this.#book, name, message.key, now));
				return;
			case 'suggestSettings': {
				const before = this.settings;
				this.settings = { ...this.settings, ...message.settings };
				this.#save('settings', this.settings);
				if (before.remember !== this.settings.remember) this.#setBook(this.#book);
				if (before.prepareAhead !== this.settings.prepareAhead) this.deps.prepareChanged();
				this.deps.publish(this.flags());
				this.#refreshSoon();
				return;
			}
			case 'forgetVoice':
				this.#setBook(forget(this.#book, message.name));
				return;
			case 'prepareSuggested':
				this.deps.prepareNow(message.song);
				return;
			case 'suggestAdmin':
				this.#watchers.set(ws, { ...this.#watchers.get(ws), admin: true });
				ws.send(JSON.stringify({ type: 'suggestAdmin', view: this.#adminView() } satisfies ServerMessage));
				return;
		}
	}

	#setBook(book: VoiceBook): void {
		const kept = forgetOldNights(book, this.settings.remember, Date.now(), NIGHT_GAP_MS);
		this.#book = kept;
		this.#save('voices', kept);
		this.#refreshSoon();
	}

	#save<K extends keyof SuggestStored>(what: K, value: SuggestStored[K]): void {
		this.deps.save(what, value).catch((error) => console.error(`Could not save suggestion ${what}: ${error instanceof Error ? error.message : error}`));
	}

	#adminView(): SuggestAdminView {
		return {
			settings: this.settings,
			singers: voiceViews(this.#book),
			prepare: [...this.#unmeasured.values()]
				.reverse()
				.filter((p) => !this.deps.isPrepared(p.song))
				.slice(0, PREPARE_LIST)
		};
	}

	/** Answers every phone looking at its lists again, and the admin page, a moment from now. */
	#refreshSoon(): void {
		clearTimeout(this.#refreshTimer);
		this.#refreshTimer = setTimeout(() => this.#refresh(), 500);
	}

	/** The same after an outside lookup came in: these come one a second, so they are answered together. */
	#refreshAfterLookup(): void {
		this.#lookupTimer ??= setTimeout(() => this.#refresh(), LOOKUP_REFRESH_MS);
	}

	#refresh(): void {
		clearTimeout(this.#refreshTimer);
		clearTimeout(this.#lookupTimer);
		this.#lookupTimer = undefined;
		for (const [ws, watch] of this.#watchers.all()) {
			if (watch.list) void this.#answer(ws, watch.list.name, watch.list.request);
			if (watch.admin) ws.send(JSON.stringify({ type: 'suggestAdmin', view: this.#adminView() } satisfies ServerMessage));
		}
	}

	async #answer(ws: Socket, name: string, request: Extract<SuggestMessage, { type: 'suggest' }>): Promise<void> {
		try {
			const view = await this.#view(name, request);
			ws.send(JSON.stringify({ type: 'suggestions', view } satisfies ServerMessage));
		} catch (error) {
			console.error(`Suggestions failed: ${error instanceof Error ? error.message : error}`);
		}
	}

	async #view(name: string, request: Extract<SuggestMessage, { type: 'suggest' }>): Promise<SuggestionsView> {
		const now = Date.now();
		const library = this.deps.library();
		const room = this.deps.room();
		const book = forgetOldNights(this.#book, this.settings.remember, now, NIGHT_GAP_MS);
		const partner = request.mode === 'duet' ? normalizeName(request.partner ?? '') : '';
		const people = partner ? [name, partner] : [name];
		const taste = tasteOf(library, people);
		const tonight = tonightCounts(library, now);
		const partners = this.#tonightsSingers(library, room, book, now).filter((other) => !sameSinger(other, name));
		const limit = suggestCount(request.count);

		// Outside songs: similar to the artists they like (or tonight's), and what is popular.
		const outside: Candidate[] = [];
		if (this.settings.taste) {
			const seeds = [...taste.artists.values()];
			if (seeds.length === 0)
				for (const key of tonight.keys()) {
					const artist = library.songs[key]?.artist;
					if (artist && !seeds.includes(artist)) seeds.push(artist);
				}
			for (const artist of seeds.slice(0, TASTE_ARTISTS)) outside.push(...this.#similarFor(artist));
			outside.push(...this.#popularSongs(popularFor(limit)));
		}

		const base: Candidate[] = [];
		const add = (song: Song) => base.push({ song, key: songKey(song), profile: null });
		for (const { song } of librarySongs(library)) add(song);
		if (room.nowPlaying) add(room.nowPlaying.song);
		for (const entry of [...room.queue, ...room.history]) add(entry.song);
		// Outside songs first: the lists keep the first copy of a song, and only that copy says why it
		// is suggested. A popular song someone has just queued would otherwise lose its reason and
		// leave the room's list the moment it is added.
		const candidates = await this.#withProfiles([...outside, ...base], request.mode === 'duet' ? room.partsRev : null);

		// Key changes as far as the room can play them (key-tempo.ts).
		const rules = { ...FIT_RULES, maxKeyShift: Math.min(this.settings.maxKeyShift, KEY_RANGE) };
		const mine = entryOf(book, name);
		const theirs = partner ? entryOf(book, partner) : null;
		let shelves: Shelves;
		if (request.mode === 'room') {
			const voices = [name, ...partners].map((who) => entryOf(book, who)?.voice).filter((v) => !!v);
			shelves = rankRoom({ candidates, voices, tonight, rules, limit });
		} else {
			const hidden = new Set<string>([...(mine?.notForMe ?? []), ...(theirs?.notForMe ?? [])]);
			for (const entry of room.queue) if (singersOf(entry).some((who) => people.some((p) => sameSinger(p, who)))) hidden.add(songKey(entry.song));
			const voices = partner ? (mine && theirs ? [mine.voice, theirs.voice] : []) : mine ? [mine.voice] : [];
			shelves = rankShelves({ candidates, voices, taste, tonight, hidden, rules, limit });
		}
		if (!this.settings.fits) shelves.well = [];
		if (!this.settings.taste) shelves.like = [];
		// The host's room-wide lists are for nobody in particular, so they name no one on Prepare ahead.
		if (name) this.#noteUnmeasured(shelves, name);

		return {
			mode: request.mode,
			singer: name,
			partner: partner || undefined,
			partners,
			voice: mine ? voiceView(mine) : null,
			partnerVoice: partner ? (theirs ? voiceView(theirs) : null) : undefined,
			likeArtists: [...taste.artists.values()].slice(0, 2),
			fits: this.settings.fits,
			taste: this.settings.taste,
			rangeCheck: this.settings.rangeCheck,
			shelves,
			count: limit,
			more: shelves.well.length >= limit || shelves.like.length >= limit,
			// Only the popular songs can still add to a list that is not full.
			finding: this.settings.taste && shelves.like.length < limit && this.#popularWanted(popularFor(limit))
		};
	}

	/** Tonight's singers: from history, the queue, the mics and voices heard tonight. */
	#tonightsSingers(library: Library, room: RoomState, book: VoiceBook, now: number): string[] {
		const names = singersTonight(library, now);
		const add = (who: string | null | undefined) => {
			const clean = normalizeName(who ?? '');
			if (clean && !names.some((other) => sameSinger(other, clean))) names.push(clean);
		};
		if (room.nowPlaying) singersOf(room.nowPlaying).forEach(add);
		for (const entry of room.queue) singersOf(entry).forEach(add);
		for (const mic of room.mics) add(mic.singer);
		for (const entry of Object.values(book.singers)) if (now - entry.voice.updatedAt < NIGHT_GAP_MS) add(entry.name);
		return names.slice(0, 30);
	}

	/** Adds each song's range: measured when prepared, else a guess from the same artist or the singer's voice type. */
	async #withProfiles(candidates: Candidate[], partsRev: number | null): Promise<Candidate[]> {
		await Promise.all(
			candidates.map(async (c) => {
				if (!this.deps.isPrepared(c.song)) return;
				const duetKey = `${c.song.id}\u0000${partsRev}`;
				if (this.#profiles.has(c.song.id) && (partsRev === null || this.#duetProfiles.has(duetKey))) return;
				const melody = await this.deps.readMelody(c.song).catch(() => null);
				this.#profiles.set(c.song.id, melody ? songProfile(melody) : null);
				if (partsRev === null) return;
				// A duet is judged part by part, with the song's saved or default parts.
				const ranges = melody ? await this.deps.duetRanges(c.song).catch(() => null) : null;
				if (this.#duetProfiles.size > 2000) this.#duetProfiles.clear();
				this.#duetProfiles.set(duetKey, melody && ranges ? songProfile(melody, spansFromRanges(ranges[0], ranges[1])) : this.#profiles.get(c.song.id) ?? null);
			})
		);
		if (partsRev !== null)
			candidates = candidates.map((c) => {
				const duet = this.#duetProfiles.get(`${c.song.id}\u0000${partsRev}`);
				return duet ? { ...c, profile: duet } : c;
			});
		const byArtist = new Map<string, SongVocalProfile[]>();
		for (const c of candidates) {
			const measured = this.#profiles.get(c.song.id);
			if (!measured) continue;
			const artist = foldForSearch(c.song.artist);
			const list = byArtist.get(artist) ?? [];
			if (!list.includes(measured)) list.push(measured);
			byArtist.set(artist, list);
		}
		return candidates.map((c) => {
			if (c.profile) return c;
			const measured = this.#profiles.get(c.song.id);
			if (measured) return { ...c, profile: measured };
			const artist = foldForSearch(c.song.artist);
			const sameArtist = byArtist.get(artist);
			if (sameArtist) return { ...c, profile: profileFromArtist(sameArtist) };
			const type = this.#voiceTypeFor(c.song.artist);
			return { ...c, profile: type ? profileFromVoiceType(type) : null };
		});
	}

	#voiceTypeFor(artist: string): VoiceType | null {
		if (!this.settings.wikidata) return null;
		const folded = foldForSearch(artist);
		if (this.#voiceTypes.has(folded)) return this.#voiceTypes.get(folded) ?? null;
		this.#background(`voice:${folded}`, async () => {
			this.#voiceTypes.set(folded, await this.#voicePrior.voiceType(artist));
		});
		return null;
	}

	#similarFor(artist: string): Candidate[] {
		const providers = this.#similar.filter((p) => p.id !== 'listenbrainz' || this.settings.listenbrainz);
		if (!providers.length) return [];
		const folded = foldForSearch(artist);
		const key = `${folded}\u0000${providers.map((p) => p.id).join(',')}`;
		const found = this.#similarSongs.get(key);
		if (found) return found;
		this.#background(`similar:${key}`, async () => {
			const out: Candidate[] = [];
			const seen = new Set<string>();
			for (const provider of providers) {
				const similar = await provider.similarArtists(artist, SIMILAR_ARTISTS);
				for (const other of similar) {
					if (seen.has(foldForSearch(other.name))) continue;
					seen.add(foldForSearch(other.name));
					for (const ref of await provider.topSongs(other.name, SONGS_EACH)) {
						const song = await this.#resolve(ref);
						if (song) out.push({ song, key: songKey(song), profile: null, outside: { kind: 'similar', to: artist, score: other.score } });
					}
				}
			}
			this.#similarSongs.set(key, out);
		});
		return [];
	}

	/** True while more popular songs can be read for a list of `wanted` songs. */
	#popularWanted(wanted: number): boolean {
		if (!this.settings.listenbrainz) return false;
		return !this.#popular || (this.#popular.songs.length < wanted && this.#popular.next !== null);
	}

	/**
	 * The popular songs found so far. When a list of `wanted` songs needs more of them and the
	 * source has more, the next page is read in the background and the screens are answered again
	 * as its songs are found.
	 */
	#popularSongs(wanted: number): Candidate[] {
		if (!this.settings.listenbrainz) return [];
		if (this.#popular && Date.now() - this.#popular.at >= POPULAR_FRESH_MS && !this.#pending.has('popular')) this.#popular = null;
		if (this.#popularWanted(wanted))
			this.#background('popular', async () => {
				const popular = (this.#popular ??= { at: Date.now(), songs: [], next: 0 });
				if (popular.next === null) return;
				let page: Awaited<ReturnType<PopularityProvider['topSongs']>>;
				try {
					page = await this.#popularity.topSongs(popular.next);
				} catch (error) {
					// No answer: what was found stays, and the source is asked again later, not at once.
					popular.next = null;
					popular.at = Date.now() - POPULAR_FRESH_MS + POPULAR_RETRY_MS;
					throw error;
				}
				const have = new Set(popular.songs.map((c) => c.key));
				let found = 0;
				for (const ref of page.songs) {
					const song = await this.#resolve(ref);
					if (!song || have.has(songKey(song))) continue;
					have.add(songKey(song));
					popular.songs.push({ song, key: songKey(song), profile: null, outside: { kind: 'popular', listeners: ref.listeners ?? 0 } });
					if (++found % POPULAR_ANSWER_EVERY === 0) this.#refreshAfterLookup();
				}
				popular.next = page.next;
			});
		return this.#popular?.songs ?? [];
	}

	/** Finds an outside song in the catalogue, so it can be queued and prepared like any other. */
	async #resolve(ref: SongRef): Promise<Song | null> {
		const key = foldForSearch(`${ref.artist}\u0000${ref.title}`);
		if (this.#resolved.has(key)) return this.#resolved.get(key) ?? null;
		let found: Song | null;
		try {
			const songs = await this.deps.catalog.search(`${ref.artist} ${ref.title}`);
			const artist = foldForSearch(ref.artist);
			const title = foldForSearch(ref.title);
			found =
				songs.find((s) => foldForSearch(s.artist).includes(artist) && foldForSearch(s.title).startsWith(title)) ??
				songs.find((s) => foldForSearch(s.artist).includes(artist)) ??
				null;
		} catch {
			found = null;
		}
		this.#resolved.set(key, found);
		return found;
	}

	/** Runs a lookup once at a time per key, then answers the phones again. */
	#background(key: string, work: () => Promise<void>): void {
		if (this.#pending.has(key)) return;
		this.#pending.add(key);
		work()
			.catch((error) => console.error(`Suggestion lookup failed: ${error instanceof Error ? error.message : error}`))
			.finally(() => {
				this.#pending.delete(key);
				this.#refreshAfterLookup();
			});
	}

	#noteUnmeasured(shelves: Shelves, name: string): void {
		const before = this.#unmeasured.size;
		for (const s of [...shelves.well, ...shelves.like]) {
			if (this.deps.isPrepared(s.song) || s.fit?.source === 'melody') continue;
			const old = this.#unmeasured.get(s.key);
			let why: PrepareView['why'];
			if (s.reason.kind === 'popular') why = { kind: 'popular' };
			else if (s.reason.kind === 'similar') why = { kind: 'similar', artist: s.reason.artist };
			else {
				const to = old?.why.kind === 'suggested' ? old.why.to : [];
				why = { kind: 'suggested', to: to.some((who) => sameSinger(who, name)) ? to : [...to, name].slice(-4) };
			}
			this.#unmeasured.delete(s.key);
			this.#unmeasured.set(s.key, { song: s.song, why });
		}
		while (this.#unmeasured.size > PREPARE_LIST * 2) this.#unmeasured.delete(this.#unmeasured.keys().next().value!);
		if (this.settings.prepareAhead && this.#unmeasured.size !== before) this.deps.prepareChanged();
	}
}

export { emptyBook };
