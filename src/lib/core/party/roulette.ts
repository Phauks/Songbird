/**
 * Roulette (party game): a spin decides who sings, what, or both (party modes design, approved by
 * Trevor 2026-12-04). Songs come only from ones ready in the room unless the host allows
 * others, since getting a new song ready takes minutes (docs/architecture.md, "Separation
 * today"). Each person gets a few passes to spin their song again, as UltraStar Deluxe's jokers
 * and SingStar Party's Shuffle Token did (design doc). A spin goes to the front of the queue, so
 * the normal rotation carries on after it. Pure TypeScript; randomness comes in from the caller.
 */
import { MAX_PARTNERS, READY_SECONDS, normalizeName, sameSinger, singersOf, songSecondsAt, startPlayback, type QueueEntry, type RoomState } from '../room/queue.ts';
import { songKey, type Song } from '../songs/songs.ts';
import { rouletteOn, type SpinWhat } from './settings.ts';
import { passesLeft, usePass } from './passes.ts';
import { possibleTwists, withTwist } from './twists.ts';
import type { SongMap } from '../playback/trim.ts';

export { passesLeft };

/** Where a spun song came from. */
export const POOL_SOURCES = ['favorites', 'sung'] as const;
export type PoolSource = (typeof POOL_SOURCES)[number];

export interface PoolSong {
	song: Song;
	from: PoolSource;
	/** Whose favorite it is, or who sang it before. */
	by: string[];
	/** Ready to play in the room now. */
	ready: boolean;
}

/** What the room gives a spin: the song pool, who is here, and a random number source. */
export interface SpinInput {
	songs: PoolSong[];
	/** Names of the phones in the room now. */
	present: string[];
	random: () => number;
	/** A prepared song's map, so a twist spin knows whether Lyrics vanish has a chorus to hide. */
	map?: (songId: string) => SongMap | null;
}

/** The night's roulette record: who volunteered, passes used, and songs since the last spin. */
export interface RouletteState {
	volunteers: string[];
	/** Passes used, by name folded to lower case. */
	passesUsed: Record<string, number>;
	sinceSpin: number;
}

export const EMPTY_ROULETTE: RouletteState = { volunteers: [], passesUsed: {}, sinceSpin: 0 };

/** A spin's mark on the queue entry it made or picked, for the wheel, the reveal and passes. */
export interface Spun {
	id: string;
	what: SpinWhat;
	/** Names (singer, both, partner), song titles (song) or twist kinds (twist) the wheel shows; the winner is among them. */
	wheel: string[];
	/** The wheel's winner: a name, or the song title. */
	landed: string;
	from?: PoolSource;
	by?: string[];
	/** The title stays hidden until the song starts. */
	mystery: boolean;
	at: number;
}

/** Most names or titles the wheel shows. */
export const WHEEL_SIZE = 8;

export type SpinRefusal = 'roulette-off' | 'no-songs' | 'no-singers' | 'nothing-queued' | 'no-twists';
export type PassRefusal = 'roulette-off' | 'cannot-pass' | 'no-passes' | 'no-songs';

/** Everyone singing tonight: on stage, queued and sung, main singers and partners. */
function tonight(state: RoomState): string[] {
	const entries = [...(state.nowPlaying ? [state.nowPlaying] : []), ...state.queue, ...state.history];
	return unique(entries.flatMap(singersOf));
}

function unique(names: readonly string[]): string[] {
	const out: string[] = [];
	for (const raw of names) {
		const name = normalizeName(raw);
		if (name && !out.some((other) => sameSinger(other, name))) out.push(name);
	}
	return out;
}

/**
 * Who a spin can pick: everyone here and everyone singing tonight; or volunteers who tapped
 * "I'm in"; or the three who have waited longest (never sung tonight first, then whoever sang
 * longest ago).
 */
export function spinPool(state: RoomState, present: readonly string[]): string[] {
	const roulette = state.roulette;
	const everyone = unique([...present, ...tonight(state), ...roulette.volunteers]);
	switch (state.party.spinSingers) {
		case 'everyone':
			return everyone;
		case 'volunteers':
			return unique(roulette.volunteers);
		case 'longest': {
			// History is newest first, so a higher index sang longer ago; never sung counts as longest.
			const lastSang = (name: string) => {
				const index = state.history.findIndex((entry) => singersOf(entry).some((n) => sameSinger(n, name)));
				return index === -1 ? Infinity : index;
			};
			return [...everyone].sort((a, b) => lastSang(b) - lastSang(a)).slice(0, 3);
		}
	}
}

/** The wheel's slots: up to WHEEL_SIZE choices with the winner surely among them. */
function wheelOf(choices: readonly string[], winner: string): string[] {
	const others = choices.filter((choice) => choice !== winner).slice(0, WHEEL_SIZE - 1);
	const at = Math.min(others.length, Math.floor(others.length / 2));
	return [...others.slice(0, at), winner, ...others.slice(at)];
}

/** A song from the pool, preferring ones not already queued or playing tonight. */
function pickSong(state: RoomState, songs: readonly PoolSong[], random: () => number, not?: string): PoolSong | null {
	const taken = new Set([...(state.nowPlaying ? [state.nowPlaying] : []), ...state.queue].map((entry) => songKey(entry.song)));
	const allowed = songs.filter((song) => songKey(song.song) !== not);
	const fresh = allowed.filter((song) => !taken.has(songKey(song.song)));
	const from = fresh.length ? fresh : allowed;
	return from.length ? from[Math.floor(random() * from.length)] : null;
}

function pick<T>(items: readonly T[], random: () => number): T {
	return items[Math.min(items.length - 1, Math.floor(random() * items.length))];
}

/** Songs a singer has had tonight, so a spun song keeps their place in the fair rotation's count. */
function roundOf(state: RoomState, singer: string): number {
	return [...state.history, ...(state.nowPlaying ? [state.nowPlaying] : []), ...state.queue].filter((entry) => sameSinger(entry.singer, singer)).length;
}

/**
 * Spins: makes or picks the queue entry the room's settings ask for and puts it first in the
 * queue, marked with the spin so the stage can show the wheel and the singer can pass.
 */
export function spin(state: RoomState, input: SpinInput, context: { now: number; newId: () => string }): RoomState | SpinRefusal {
	const party = state.party;
	if (!rouletteOn(party)) return 'roulette-off';
	const base = { id: context.newId(), what: party.spinWhat, mystery: party.mystery, at: context.now };
	const done = (queue: QueueEntry[]): RoomState => ({ ...state, queue, roulette: { ...state.roulette, sinceSpin: 0 } });
	switch (party.spinWhat) {
		case 'both':
		case 'song': {
			const singers = spinPool(state, input.present);
			const singer = party.spinWhat === 'song' ? (state.queue[0]?.singer ?? (singers.length ? pick(singers, input.random) : null)) : singers.length ? pick(singers, input.random) : null;
			if (!singer) return 'no-singers';
			const chosen = pickSong(state, input.songs, input.random);
			if (!chosen) return 'no-songs';
			const wheel =
				party.spinWhat === 'song'
					? wheelOf(input.songs.map((s) => s.song.title), chosen.song.title)
					: wheelOf(singers, singer);
			const entry: QueueEntry = {
				id: context.newId(),
				song: chosen.song,
				singer,
				round: roundOf(state, singer),
				addedAt: context.now,
				addedBy: 'Host',
				roulette: { ...base, wheel, landed: party.spinWhat === 'song' ? chosen.song.title : singer, from: chosen.from, by: chosen.by }
			};
			return done([entry, ...state.queue]);
		}
		case 'singer': {
			const candidates = unique(state.queue.map((entry) => entry.singer));
			if (!candidates.length) return 'nothing-queued';
			const singer = pick(candidates, input.random);
			const index = state.queue.findIndex((entry) => sameSinger(entry.singer, singer));
			const entry = { ...state.queue[index], roulette: { ...base, wheel: wheelOf(candidates, singer), landed: singer } };
			return done([entry, ...state.queue.filter((_, i) => i !== index)]);
		}
		case 'twist': {
			const target = state.queue[0];
			if (!target || target.battle) return 'nothing-queued';
			const kinds = possibleTwists(state, target, input.map?.(target.song.id) ?? null);
			if (!kinds.length) return 'no-twists';
			const kind = pick(kinds, input.random);
			const entry = { ...withTwist(target, kind, context.now), roulette: { ...base, wheel: wheelOf(kinds, kind), landed: kind } };
			return done([entry, ...state.queue.slice(1)]);
		}
		case 'partner': {
			const target = state.queue[0];
			if (!target || singersOf(target).length > MAX_PARTNERS) return 'nothing-queued';
			const candidates = spinPool(state, input.present).filter((name) => !singersOf(target).some((n) => sameSinger(n, name)));
			if (!candidates.length) return 'no-singers';
			const partner = pick(candidates, input.random);
			const entry = {
				...target,
				partners: [...(target.partners ?? []), partner],
				roulette: { ...base, wheel: wheelOf(candidates, partner), landed: partner }
			};
			return done([entry, ...state.queue.slice(1)]);
		}
	}
}


/** The spun song a person can still pass on: theirs, and not started yet. */
export function passable(state: RoomState, name: string, now: number): QueueEntry | null {
	const mine = (entry: QueueEntry | null | undefined) =>
		!!entry?.roulette && (entry.roulette.what === 'both' || entry.roulette.what === 'song') && sameSinger(entry.singer, name);
	if (mine(state.nowPlaying) && songSecondsAt(state, now) < 0) return state.nowPlaying;
	return state.queue.find(mine) ?? null;
}

/**
 * A pass: the person's spun song is swapped for another from the pool, and one pass is used. On
 * stage during the countdown, the countdown starts again for the new song.
 */
export function passSpin(state: RoomState, name: string, input: SpinInput, context: { now: number; newId: () => string }): RoomState | PassRefusal {
	if (!rouletteOn(state.party)) return 'roulette-off';
	const entry = passable(state, name, context.now);
	if (!entry) return 'cannot-pass';
	if (passesLeft(state, name) < 1) return 'no-passes';
	const chosen = pickSong(state, input.songs, input.random, songKey(entry.song));
	if (!chosen) return 'no-songs';
	const roulette = { ...entry.roulette!, from: chosen.from, by: chosen.by, at: context.now };
	if (entry.roulette!.what === 'song') {
		roulette.landed = chosen.song.title;
		roulette.wheel = wheelOf(input.songs.map((s) => s.song.title), chosen.song.title);
	}
	const swapped: QueueEntry = { ...entry, id: context.newId(), song: chosen.song, roulette };
	const next = usePass(state, name);
	if (entry === state.nowPlaying) return { ...next, nowPlaying: swapped, playback: startPlayback(state, context.now + READY_SECONDS * 1000) };
	return { ...next, queue: state.queue.map((item) => (item === entry ? swapped : item)) };
}

/**
 * Most volunteers kept. Each new name makes the list longer and the room is kept as one stored
 * value of at most 2 MB (https://developers.cloudflare.com/durable-objects/platform/limits/), so a
 * script sending names must not grow it for ever (second app review, finding 34). Our own number,
 * far above the people in any room.
 */
export const MAX_VOLUNTEERS = 200;

/** "I'm in": a person puts themselves in (or takes themselves out of) the volunteers; refused while Roulette is off or the list is full. */
export function volunteer(state: RoomState, name: string, on: boolean): RoomState | 'roulette-off' | 'not-allowed' {
	const others = state.roulette.volunteers.filter((n) => !sameSinger(n, name));
	if (on && !rouletteOn(state.party)) return 'roulette-off';
	if (on && others.length >= MAX_VOLUNTEERS) return 'not-allowed';
	return { ...state, roulette: { ...state.roulette, volunteers: on ? [...others, normalizeName(name)] : others } };
}

/**
 * Before the next song, when the host set Roulette to spin by itself: every song, or every third.
 * A spin that finds nothing to pick lets the queue carry on as usual.
 */
export function autoSpin(state: RoomState, input: SpinInput, context: { now: number; newId: () => string }): RoomState {
	const party = state.party;
	if (!rouletteOn(party) || party.spinWhen === 'tap') return state;
	const due = party.spinWhen === 'every' || state.roulette.sinceSpin >= 2;
	const spun = due ? spin(state, input, context) : null;
	if (spun && typeof spun !== 'string') return spun;
	return { ...state, roulette: { ...state.roulette, sinceSpin: state.roulette.sinceSpin + 1 } };
}

/** Whether to hide an entry's title: a mystery spin, until the song starts. */
export function hiddenTitle(entry: QueueEntry, playing: boolean): boolean {
	return !!entry.roulette?.mystery && !playing;
}
