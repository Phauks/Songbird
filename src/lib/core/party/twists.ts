/**
 * Twists (party extra): dares drawn before a song, made only from switches Songbird already has
 * (party modes design, approved by Trevor 2026-12-04): key up 2, a bit faster (1.15x), lyrics
 * vanish for one chorus, no guide vocals, notes lane only, slow ballad (0.85x). Twitch Sings had
 * audiences vote on challenges for the singer (Wikipedia, cited in the design). The host picks
 * which can come up and how often; the singer can use a pass to drop one before the song starts.
 * A twist only comes up when it would do something: the host's key and tempo limits and the
 * fairness locks leave some out. Pure TypeScript; randomness comes in from the caller.
 */
import { normalizeName, sameSinger, songSecondsAt, type QueueEntry, type RoomState } from '../room/queue.ts';
import { allowedKey, allowedRate, changeRate } from '../playback/key-tempo.ts';
import { repeatsOf, type SongMap, type SungLine } from '../playback/trim.ts';
import { battlesOn, ranked, type TwistKind } from './settings.ts';
import { passesLeft, usePass } from './passes.ts';
import { BALLAD_RATE, FASTER_RATE, TWIST_KEY, twistRate } from './twist-mix.ts';

export { TWIST_BONUS } from './twist-mix.ts';

/** "Sometimes" draws a twist for about one song in three (our own pick). */
export const SOMETIMES = 1 / 3;

export type TwistRefusal = 'twists-off' | 'no-twists' | 'no-passes' | 'cannot-pass' | 'not-in-queue' | 'own-songs-only';

/**
 * The chorus that "Lyrics vanish" hides: the first time a run of lines is sung again (usually the
 * second chorus), found from the lyrics as Shorter finds repeats (trim.ts repeatsOf).
 */
export function vanishSpan(lines: readonly SungLine[]): { from: number; to: number } | null {
	const first = repeatsOf(lines)[0];
	return first ? { from: lines[first.first].from, to: lines[first.last].to } : null;
}

/** Whether a twist would hold the fairness locks' tempo or vocals the other way. */
function locked(state: RoomState): boolean {
	return ranked(state.party) || (state.party.on && (state.party.game === 'teams' || state.party.game === 'king'));
}

/** The twists the host allows that would change something for this song. */
export function possibleTwists(state: RoomState, entry: QueueEntry, map: SongMap | null): TwistKind[] {
	const party = state.party;
	const sameSpeed = locked(state) && party.sameSpeed;
	const works = (kind: TwistKind): boolean => {
		switch (kind) {
			case 'keyUp': {
				const key = (entry.key ?? 0) + TWIST_KEY;
				return allowedKey(state.keyTempo, key) === key;
			}
			case 'faster':
				return !sameSpeed && allowedRate(state.keyTempo, FASTER_RATE) === FASTER_RATE;
			case 'ballad':
				return !sameSpeed && allowedRate(state.keyTempo, BALLAD_RATE) === BALLAD_RATE;
			case 'noGuide':
				return !(locked(state) && party.noGuide) && state.mix.vocals > 0 && !state.mix.muted.includes('vocals');
			case 'vanish':
				return !!map && !!vanishSpan(map.lines);
			case 'notesOnly':
				return true;
		}
	};
	return party.twistKinds.filter(works);
}

/** The entry with a twist on it; Key up moves its key change (QueueEntry.key) up by 2. */
export function withTwist(entry: QueueEntry, kind: TwistKind, now: number): QueueEntry {
	const plain = withoutTwist(entry);
	if (kind !== 'keyUp') return { ...plain, twist: { kind, at: now } };
	return { ...plain, key: (plain.key ?? 0) + TWIST_KEY, twist: { kind, at: now, keyFrom: plain.key ?? null } };
}

/** The entry with its twist taken off, its own key change back as it was. */
export function withoutTwist(entry: QueueEntry): QueueEntry {
	if (!entry.twist) return entry;
	const { twist, key: _key, ...rest } = entry;
	if (twist.kind !== 'keyUp') return entry.key === undefined ? rest : { ...rest, key: entry.key };
	return twist.keyFrom === null || twist.keyFrom === undefined ? rest : { ...rest, key: twist.keyFrom };
}

/** Whether twists can come up tonight: Party games and the Twists extra on, and not during battles. */
export function twistsOn(state: Pick<RoomState, 'party'>): boolean {
	return state.party.on && state.party.twists && !battlesOn(state.party);
}

/**
 * Before the next song (the room server calls it as Next is pressed): with twists coming up
 * sometimes or every song, the song at the front of the queue may get one. Battle songs, songs
 * with a twist already and songs where no twist would work are left alone.
 */
export function drawTwist(state: RoomState, map: SongMap | null, random: () => number, now: number): RoomState {
	const next = state.queue[0];
	if (!twistsOn(state) || !next || next.twist || next.battle || state.party.twistOften === 'choice') return state;
	if (state.party.twistOften === 'sometimes' && random() >= SOMETIMES) return state;
	const kinds = possibleTwists(state, next, map);
	if (!kinds.length) return state;
	const kind = kinds[Math.min(kinds.length - 1, Math.floor(random() * kinds.length))];
	return { ...state, queue: [withTwist(next, kind, now), ...state.queue.slice(1)] };
}

/** A singer's own next queued song, the one their phone can ask a twist for. */
export function myNextSong(state: RoomState, name: string): QueueEntry | null {
	return state.queue.find((entry) => sameSinger(entry.singer, name) && !entry.battle) ?? null;
}

/** "Singer's choice": the singer asks for a twist on their next queued song, and one is drawn. */
export function askTwist(state: RoomState, name: string, map: SongMap | null, random: () => number, now: number): RoomState | TwistRefusal {
	if (!twistsOn(state)) return 'twists-off';
	const entry = myNextSong(state, normalizeName(name));
	if (!entry) return 'not-in-queue';
	const kinds = possibleTwists(state, entry, map).filter((kind) => kind !== entry.twist?.kind);
	if (!kinds.length) return 'no-twists';
	const kind = kinds[Math.min(kinds.length - 1, Math.floor(random() * kinds.length))];
	return { ...state, queue: state.queue.map((item) => (item === entry ? withTwist(entry, kind, now) : item)) };
}

/** The twisted song a person can still drop: theirs, queued or on stage in its countdown. */
export function droppable(state: RoomState, name: string, now: number): QueueEntry | null {
	const mine = (entry: QueueEntry | null | undefined) => !!entry?.twist && sameSinger(entry.singer, name);
	if (mine(state.nowPlaying) && songSecondsAt(state, now) < 0) return state.nowPlaying;
	return state.queue.find(mine) ?? null;
}

/**
 * A pass on a twist: the twist is dropped and one of the person's passes (shared with Roulette)
 * is used. On stage in the countdown, the key, tempo and vocals go back to the song's own.
 */
export function dropTwist(state: RoomState, name: string, now: number): RoomState | TwistRefusal {
	if (!twistsOn(state)) return 'twists-off';
	const entry = droppable(state, name, now);
	if (!entry) return 'cannot-pass';
	if (passesLeft(state, name) < 1) return 'no-passes';
	const next = usePass(state, name);
	const plain = withoutTwist(entry);
	if (entry !== state.nowPlaying) return { ...next, queue: state.queue.map((item) => (item === entry ? plain : item)) };
	let mix = { ...state.mix, key: allowedKey(state.keyTempo, plain.key ?? 0) };
	if (twistRate(entry) !== null) mix = { ...mix, tempo: 1 };
	if (entry.twist?.kind === 'noGuide' && entry.twist.vocals !== undefined) mix = { ...mix, vocals: entry.twist.vocals };
	const playback = state.playback ? changeRate(state.playback, allowedRate(state.keyTempo, mix.tempo), now) : null;
	return { ...next, mix, nowPlaying: plain, playback };
}

/** Whether the lyrics hide at song time `t`: the whole song for Notes lane only, one chorus for Lyrics vanish. */
export function lyricsHidden(entry: Pick<QueueEntry, 'twist'> | null, t: number, span: { from: number; to: number } | null): boolean {
	if (entry?.twist?.kind === 'notesOnly') return t >= 0;
	return entry?.twist?.kind === 'vanish' && !!span && t >= span.from && t < span.to;
}
