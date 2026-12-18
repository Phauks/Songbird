import { DEFAULT_SCORING_SETTINGS, type ScoringSettings, type SongScore } from '../singing/live-score.ts';
import { DEFAULT_LANGUAGES, upgradeLanguages, type LanguageSettings } from '../languages/languages.ts';
import { DEFAULT_FACT_SETTINGS, type FactSettings } from '../songs/facts.ts';
import { allowedKey, allowedRate, realSeconds, playedSecondsAt } from '../playback/key-tempo.ts';
import { DEFAULT_LOOK, upgradeLook, type LookSettings } from '../stage/look.ts';
import { DEFAULT_PARTY, STANDINGS_SECONDS, standingsBetweenSongs, upgradeParty, type PartySettings } from '../party/settings.ts';
import type { Battle, Challenge } from '../party/battle.ts';
import type { RouletteState, Spun } from '../party/roulette.ts';
import type { Team, TeamColor } from '../party/teams.ts';
import { twistMix, type Twist } from '../party/twist-mix.ts';
import type { SongTally } from '../party/tally.ts';
import type { Song } from '../songs/songs.ts';
import { DEFAULT_SOUND, upgradeSound, type SoundSettings } from '../sound/sound.ts';
import { parseMuted, STEMS, type SongLevels } from '../sound/mixer.ts';
import { DEFAULT_TRIM, playedLength, songTimeAt, type PlayPlan, type SongLength, type Span, type TrimSettings } from '../playback/trim.ts';

/** One request in the queue: a song and who will sing it. */
export interface QueueEntry {
	id: string;
	song: Song;
	/**
	 * Empty for a song the host added with no singer yet (approved mockup 2026-12-04): any phone can
	 * take it with `claimSong`, or the host picks a singer.
	 */
	singer: string;
	/**
	 * The singer's turn number when this entry was added: 0 for their first song in the queue,
	 * 1 for their second, and so on. Fair rotation orders entries by it.
	 */
	round: number;
	addedAt: number;
	/** The phone that queued it, so only that phone (or the host) can remove it. */
	deviceId?: string;
	/** Others singing with the main singer, for duets and groups. Rotation counts only `singer`. */
	partners?: string[];
	/** How long this song plays (trim.ts); full when not set. */
	length?: SongLength;
	/**
	 * Who put it in the queue: the guest's name, or "Host" from the admin screen. Unlike `singer`
	 * it never changes, so favorites and history can show who added a song.
	 */
	addedBy?: string;
	/**
	 * Key change in semitones picked when it was added (a suggestion's "Add at -2 keys"). The room's
	 * key moves to it when the song starts; songs without one go back to the written key.
	 */
	key?: number;
	/**
	 * Which song parts each singer takes, by position in singersOf(entry); null or missing means
	 * the default split (see parts.ts). Follows people when the singers change (carryCast).
	 */
	cast?: (string[] | null)[];
	/** A party battle (party/battle.ts): everyone in it, its rules, and which round or turn this song is. */
	battle?: Battle;
	/** A Roulette spin made or picked this entry (party/roulette.ts): the wheel, and passes. */
	roulette?: Spun;
	/** A team relay song (party/teams.ts): the team that sings it together. */
	team?: TeamColor;
	/** A twist drawn for this song (party/twists.ts). */
	twist?: Twist;
}

export const MAX_PARTNERS = 3;

/** A microphone and who is singing on it, so scoring knows whose voice it hears. */
export interface Mic {
	id: string;
	/** The name the host gave it; empty when unnamed, and screens say "Mic 1" or "Ana's phone" (src/lib/ui/mics.ts micName). */
	label: string;
	/** A wired or wireless mic on the host computer, or a guest's phone. */
	kind: 'wired' | 'phone';
	singer: string | null;
	/** The audio input it comes from; for a phone mic, the phone's device id in the room. */
	deviceId?: string;
	/** The input channel on that device, so one two-input interface can be mic 1 and mic 2. */
	channel?: number;
	/** Measured delay from the stage's sound to this mic, in seconds; null until checked. */
	delay: number | null;
}

export const DEFAULT_MICS: readonly Mic[] = [
	{ id: 'mic1', label: '', kind: 'wired', singer: null, channel: 0, delay: null },
	{ id: 'mic2', label: '', kind: 'wired', singer: null, channel: 1, delay: null }
];

/**
 * Where the current song is: started at a time, possibly paused. Times are milliseconds.
 * `startedAt` is when playing began; with a plan, the seconds played since then map to song time
 * through it (trim.ts), so a skip never moves `startedAt`: it only changes pieces still to come.
 */
export interface Playback {
	startedAt: number;
	pausedAt: number | null;
	/** Which pieces of the song play; the whole song when not set. */
	plan?: PlayPlan;
	/** The last skip or early ending, so the stage can say what happened. `at` is server ms. */
	lastSkip?: { kind: 'intro' | 'break' | 'end'; saved: number; at: number };
	/**
	 * Set while the host has ended the song early (room.ts, endEarly): the pieces of the plan that
	 * the ending cut and the fade the plan had, so Keep playing can put them back (trim.ts keepPlaying).
	 */
	endsEarly?: { tail: Span[]; fadeOut?: number };
	/**
	 * Song seconds per real second (key-tempo.ts): 0.9 plays 10% slower. Absent means 1. A tempo
	 * change moves `startedAt` so the song carries on from the same point (changeRate).
	 */
	rate?: number;
	/**
	 * The song's stems are not ready yet, so it waits at the start like a pause (prep.ts,
	 * holdForPrep). The room releases it once they are.
	 */
	held?: boolean;
	/** The mix before this song's start changed it (its key or a twist), so Wait can put it back. */
	mixBefore?: MixSettings;
}

export const JOIN_CODE_SHOWS = ['always', 'between', 'hidden'] as const;
export type JoinCodeShow = (typeof JOIN_CODE_SHOWS)[number];
/** How long tapping the room code on the host page shows the scan code on the TV. */
export const JOIN_CODE_FLASH_MS = 60_000;

/**
 * How the TV shows lyrics and what fills the stage (Admin, "TV display", "Stage look" and
 * "Lyrics and reading"). The look and reading fields are in src/lib/core/stage/look.ts.
 */
export interface DisplaySettings extends LookSettings {
	font: 'Space Grotesk' | 'Atkinson Hyperlegible' | 'Lexend';
	size: 'medium' | 'large' | 'huge' | 'giant';
	/** "underline" marks sung words without relying on colour. */
	highlight: 'wipe' | 'word' | 'ball' | 'underline';
	notesLane: boolean;
	/** How the notes lane draws pitch; every style stays available (Trevor, 2026-12-03). */
	laneStyle: LaneStyle;
	video: boolean;
	/** How a duet or group shows who sings each line (duet mockups A and B, 2026-12-03); sides is for two singers. */
	partsView: PartsView;
	/** Where two singers sing at once: both note tracks in one lane, or a lane each (approved mockup "Two singers at once", 2026-12-06). */
	togetherLane: TogetherLane;
	/** Parts of the TV the host can hide (TV display card, mockup approved 2026-12-04). */
	upNext: boolean;
	roomCode: boolean;
	phones: boolean;
	/** Song facts on the TV at all; the Song facts card says where and which. */
	facts: boolean;
	/** The scan code to join: always, only while no song plays, or never (Trevor, 2026-12-04). */
	joinCode: JoinCodeShow;
}

export const PARTS_VIEWS = ['tags', 'sides'] as const;
export const TOGETHER_LANES = ['one', 'each'] as const;
export type TogetherLane = (typeof TOGETHER_LANES)[number];
export type PartsView = (typeof PARTS_VIEWS)[number];

export const LANE_STYLES = ['staff', 'bars', 'phrase', 'words', 'ribbon', 'meter'] as const;
export type LaneStyle = (typeof LANE_STYLES)[number];

/**
 * Mixer levels from 0 to 100, and the key change in semitones. Each of the seven stems the
 * separator makes has its own level, so a singer can leave some of the original voice in
 * (Trevor, 2026-12-03: "give full control of the audio to people"; 2026-12-04: guitar and piano
 * split out of the rest with HT-Demucs 6-stem, and the lead singer split from the backing vocals
 * with a karaoke model). `vocals` is the lead singer and `backing` the other voices; a song
 * prepared before that split has no backing stem, and its `vocals` holds every voice.
 * The song part levels themselves are SongLevels (STEMS in sound/mixer.ts).
 */
export interface MixSettings extends SongLevels {
	/**
	 * Master volume, 0 to MAX_LEVEL (sound/levels.ts): everything the speakers play, the song and the
	 * mics through the speakers, together (Trevor picked "B: slider under the Mix title", 2026-12-05).
	 * Above 100 it lifts only the song (mic-fx.ts monitorPlan). Muted as "master".
	 */
	master: number;
	mic1: number;
	mic2: number;
	/** Key change in semitones, and tempo as a playback rate (1 = as recorded); key-tempo.ts checks both. */
	key: number;
	tempo: number;
	/**
	 * Channels (stem names or mic ids) muted by tapping their level; each keeps its fader level
	 * for when it is unmuted (mixer mockup, 2026-12-04). sound/mixer.ts has the rules.
	 */
	muted: string[];
}

export interface RoomState {
	/** The room's code, as in `join.code` (relay/src/room.ts claim). */
	code: string;
	nowPlaying: QueueEntry | null;
	playback: Playback | null;
	queue: QueueEntry[];
	/** Songs already sung tonight, newest first. */
	history: QueueEntry[];
	display: DisplaySettings;
	mix: MixSettings;
	/** Addresses phones can open to join, set by the room, not by messages. */
	join: JoinAddresses;
	mics: Mic[];
	/** How singing is scored (Admin, Scoring card). */
	scoring: ScoringSettings;
	/** Song scores tonight, newest first (at most MAX_SCORES). */
	scores: SongScore[];
	/** Where song facts show and which sources fill them (src/lib/core/songs/facts.ts). */
	facts: FactSettings;
	/** Ids of facts the host hid from Admin. */
	hiddenFacts: string[];
	/** Even volume, Speaker tone and the mics (src/lib/core/sound/sound.ts). */
	sound: SoundSettings;
	/** Skipping intros and breaks, faded endings (trim.ts). */
	trim: TrimSettings;
	/** The TV's language and the host screen's (languages.ts). */
	languages: LanguageSettings;
	/**
	 * Goes up each time someone saves a song's parts, so screens fetch them again. Set by the room
	 * server (parts are kept with the song, not in the room).
	 */
	partsRev: number;
	/** Party games: the host's settings (party/settings.ts), off by default. */
	party: PartySettings;
	/** Songs sung with any game or extra on, newest first, for the leaderboard, votes and awards (party/tally.ts). */
	tally: SongTally[];
	/** Battle challenges between phones waiting for an answer (party/battle.ts). */
	challenges: Challenge[];
	/** Roulette's night: volunteers, passes used, songs since the last spin (party/roulette.ts). */
	roulette: RouletteState;
	/** Tonight's teams, when playing Teams (party/teams.ts). */
	teams: Team[];
	/** Server time (ms) until which the TV shows the scan code even when it is set to Hidden or a song plays. */
	joinShownUntil: number;
	/** The Queue card's settings: the next song starting by itself, the wait before it, and new singers first. */
	queueSettings: QueueSettings;
	/**
	 * Seconds the Soundstage's speakers play after the room's clock (its audio output delay), sent by
	 * the Soundstage, so other screens can draw the song where it is heard (OutputWave, part meters).
	 */
	stageDelay: number;
}

/** The longest Soundstage delay the room keeps; stem-player.ts caps its own at the same value. */
export const MAX_STAGE_DELAY = 0.5;

/** The smallest change in the Soundstage delay worth telling the room, and how often it may (our own choices: 20 ms is under a 30 fps frame and a hundredth of the window). */
export const STAGE_DELAY_STEP = 0.02;
export const STAGE_DELAY_EVERY_MS = 2000;

/**
 * Whether the Soundstage should send its delay, at most every STAGE_DELAY_EVERY_MS: it moved a step
 * or more from what it last sent, or the room keeps less than it (a message lost while the
 * connection was down, or the Soundstage that set the room's value has left). `lastSent` is null
 * before the first send on a connection.
 */
export function stageDelayDue(delay: number, lastSent: number | null, room: number, lastSentAt: number, now: number): boolean {
	if (now - lastSentAt < STAGE_DELAY_EVERY_MS) return false;
	return lastSent === null || Math.abs(delay - lastSent) >= STAGE_DELAY_STEP || room <= delay - STAGE_DELAY_STEP;
}

/**
 * Several Soundstages at once (screens added by their code, src/lib/core/screens/screens.ts): the
 * room keeps the largest output delay of the Soundstages open now, and each Soundstage holds its
 * sound back by the difference (`stageHoldBack`), so every screen is heard at the same moment. Our
 * own reasoning: each Soundstage already plays to the room's clock, so only the time from the audio
 * to the speakers differs between screens, and waiting for the slowest is the only way to line up.
 */
export function largestStageDelay(delays: readonly number[]): number {
	return delays.reduce((largest, delay) => Math.max(largest, parseStageDelay(delay) ?? 0), 0);
}

/** How many of a device's latest output delay readings make its steady delay (`steadyStageDelay`), one a second. */
export const STAGE_DELAY_READINGS = 5;

/**
 * A device's output delay from its latest readings: their middle value. The browser's
 * `outputLatency` is an instantaneous estimate that moves from moment to moment
 * (https://developer.mozilla.org/docs/Web/API/AudioContext/outputLatency). Every change the room
 * keeps moves the song on every playing device, heard as a small cut, so a reading that comes and
 * goes must not count. With readings that wandered over 25 to 50 ms, a lone device moved its own
 * song 2 to 8 times in 40 s (our own test in Chromium, thread "Fix slow, choppy playback on phone",
 * 2026-12-11). 0 with no readings.
 */
export function steadyStageDelay(readings: readonly number[]): number {
	const sorted = readings.filter(Number.isFinite).sort((a, b) => a - b);
	if (sorted.length === 0) return 0;
	const middle = sorted.length >> 1;
	return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Seconds one Soundstage holds its sound back to be heard with the slowest one (`largestStageDelay`). */
export function stageHoldBack(room: number, own: number): number {
	return Math.round(Math.max(0, room - own) * 1000) / 1000;
}

/** A Soundstage delay from a message or a saved room: 0 to MAX_STAGE_DELAY seconds, in hundredths; null if not a number. */
export function parseStageDelay(value: unknown): number | null {
	if (typeof value !== 'number' || !Number.isFinite(value)) return null;
	return Math.round(Math.min(MAX_STAGE_DELAY, Math.max(0, value)) * 100) / 100;
}

/**
 * The Queue card's settings (approved "Next song and player controls" mockup, 2026-12-04):
 * - `autoNext`: the room starts the next song when one ends;
 * - `wait`: the countdown before any next song, in seconds, in steps of AUTO_NEXT_STEP (Trevor,
 *   2026-12-04: "a 5 second incrementing item");
 * - `newSingersFirst`: the old fair rotation, now a choice and off by default (Trevor, 2026-12-04:
 *   "You can add it as an option, but it needs to be better identified"); songs otherwise play in
 *   the order they were added.
 */
export interface QueueSettings {
	autoNext: boolean;
	wait: number;
	newSingersFirst: boolean;
}

export const AUTO_NEXT_STEP = 5;
export const AUTO_NEXT_MAX = 60;
export const DEFAULT_QUEUE_SETTINGS: QueueSettings = { autoNext: true, wait: 10, newSingersFirst: false };

/** Settings from a message or a saved room, or null when they are not settings. */
export function parseQueueSettings(input: unknown): Partial<QueueSettings> | null {
	if (!input || typeof input !== 'object') return null;
	const { autoNext, wait, newSingersFirst } = input as Record<string, unknown>;
	const out: Partial<QueueSettings> = {};
	if (autoNext !== undefined) {
		if (typeof autoNext !== 'boolean') return null;
		out.autoNext = autoNext;
	}
	if (newSingersFirst !== undefined) {
		if (typeof newSingersFirst !== 'boolean') return null;
		out.newSingersFirst = newSingersFirst;
	}
	if (wait !== undefined) {
		if (typeof wait !== 'number' || !Number.isInteger(wait) || wait < 0 || wait > AUTO_NEXT_MAX || wait % AUTO_NEXT_STEP !== 0) return null;
		out.wait = wait;
	}
	return Object.keys(out).length ? out : null;
}

/** How phones join tonight: always through the Songbird relay (Trevor, 2026-12-04). */
export interface JoinAddresses {
	/** The address in the QR code, such as https://songbird.trevorgoldsmith.dev/join/KXPTRM, while the room is open on the relay. */
	url: string | null;
	/** Tonight's room code on the relay. */
	code: string | null;
	/** Whether phones can keep Songbird on their home screen from that address (https; src/lib/core/joining/install.ts). */
	installable: boolean;
}

export const DEFAULT_DISPLAY: DisplaySettings = {
	font: 'Space Grotesk',
	size: 'large',
	highlight: 'wipe',
	notesLane: true,
	laneStyle: 'staff',
	video: false,
	partsView: 'tags',
	togetherLane: 'one',
	upNext: true,
	roomCode: true,
	phones: true,
	facts: true,
	joinCode: 'between',
	...DEFAULT_LOOK,
	reactTo: { ...DEFAULT_LOOK.reactTo }
};

export const DEFAULT_MIX: MixSettings = { vocals: 20, backing: 80, drums: 100, bass: 100, guitar: 100, piano: 100, other: 100, mic1: 70, mic2: 0, master: 100, key: 0, tempo: 1, muted: [] };

/** Reads saved levels: a level that is missing or not a number takes its default. */
function upgradeMix(saved: unknown): MixSettings {
	const mix: MixSettings = { ...DEFAULT_MIX, muted: [] };
	if (typeof saved !== 'object' || saved === null) return mix;
	const kept = saved as Record<string, unknown>;
	const level = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
	for (const key of [...STEMS, 'master', 'mic1', 'mic2', 'key', 'tempo'] as const) mix[key] = level(kept[key]) ?? mix[key];
	mix.muted = parseMuted(kept.muted) ?? [];
	return mix;
}

/**
 * Most songs waiting at once. Any guest device can add songs, and every change sends the whole
 * room to every screen, so the queue needs an end that no room reaches by singing: 100 songs are
 * more than six hours at four minutes a song (our own choice and arithmetic).
 */
export const MAX_QUEUE = 100;
export const MAX_NAME_LENGTH = 24;

export function emptyRoom(code: string): RoomState {
	return {
		code,
		nowPlaying: null,
		playback: null,
		queue: [],
		history: [],
		display: { ...DEFAULT_DISPLAY, reactTo: { ...DEFAULT_DISPLAY.reactTo } },
		mix: { ...DEFAULT_MIX },
		join: { url: null, code: null, installable: false },
		mics: DEFAULT_MICS.map((mic) => ({ ...mic })),
		scoring: { ...DEFAULT_SCORING_SETTINGS },
		scores: [],
		facts: { ...DEFAULT_FACT_SETTINGS, sources: { ...DEFAULT_FACT_SETTINGS.sources } },
		hiddenFacts: [],
		sound: { ...DEFAULT_SOUND },
		trim: { ...DEFAULT_TRIM },
		languages: { ...DEFAULT_LANGUAGES },
		partsRev: 0,
		party: { ...DEFAULT_PARTY },
		tally: [],
		challenges: [],
		roulette: { volunteers: [], passesUsed: {}, sinceSpin: 0 },
		teams: [],
		joinShownUntil: 0,
		queueSettings: { ...DEFAULT_QUEUE_SETTINGS },
		stageDelay: 0
	};
}

/**
 * The join address, code and install flag of a saved room, kept whole. The relay loads its room
 * from storage each time the object wakes, so a field left out here is lost from then on: keeping
 * only the address once showed "…" for the code on every screen and on the QR picture's ribbon
 * while the join link still had it (Trevor, 2026-12-12). A room saved while that was so has no
 * code; on the relay `code` is the room code too (relay/src/room.ts `claim`), so it is used then.
 */
function upgradeJoin(saved: Partial<RoomState> & { code: string }): JoinAddresses {
	const url = typeof saved.join?.url === 'string' ? saved.join.url : null;
	const code = typeof saved.join?.code === 'string' ? saved.join.code : url ? saved.code : null;
	return { url, code, installable: saved.join?.installable === true || url !== null };
}

/** Fills in fields a room saved by an older version lacks. */
export function upgradeRoom(saved: Partial<RoomState> & { code: string }): RoomState {
	const fresh = emptyRoom(saved.code);
	return {
		...fresh,
		...saved,
		display: { ...fresh.display, ...saved.display, ...upgradeLook(saved.display) },
		mix: upgradeMix(saved.mix),
		join: upgradeJoin(saved),
		mics: Array.isArray(saved.mics) && saved.mics.length ? saved.mics : fresh.mics,
		scoring: { ...fresh.scoring, ...saved.scoring },
		scores: Array.isArray(saved.scores) ? saved.scores : [],
		facts: { ...fresh.facts, ...saved.facts, sources: { ...fresh.facts.sources, ...saved.facts?.sources } },
		hiddenFacts: Array.isArray(saved.hiddenFacts) ? saved.hiddenFacts.filter((id) => typeof id === 'string') : [],
		sound: upgradeSound(saved.sound),
		trim: { ...fresh.trim, ...saved.trim },
		languages: upgradeLanguages(saved.languages),
		party: upgradeParty(saved.party),
		tally: Array.isArray(saved.tally) ? saved.tally : [],
		challenges: Array.isArray(saved.challenges) ? saved.challenges : [],
		roulette: { ...fresh.roulette, ...saved.roulette },
		teams: Array.isArray(saved.teams) ? saved.teams : [],
		queueSettings: { ...fresh.queueSettings, ...parseQueueSettings(saved.queueSettings) },
		stageDelay: parseStageDelay(saved.stageDelay) ?? 0
	};
}

/** Singer names compare without case or extra spaces, so "Ana" and " ana " are one singer. */
export function sameSinger(a: string, b: string): boolean {
	return normalizeName(a).toLowerCase() === normalizeName(b).toLowerCase();
}

export function normalizeName(name: string): string {
	return name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
}

/**
 * A new song goes to the end of the queue, in the order songs were added (Trevor, 2026-12-04:
 * fair rotation removed). Its round (songs its singer has sung or has waiting) is still kept,
 * since Teams orders each team by it (party/teams.ts).
 */
export function appendEntry(queue: readonly QueueEntry[], entry: Omit<QueueEntry, 'round'>, sung: readonly QueueEntry[] = []): QueueEntry[] {
	const mine = (other: QueueEntry) => sameSinger(other.singer, entry.singer);
	return [...queue, { ...entry, round: queue.filter(mine).length + sung.filter(mine).length }];
}

/**
 * Turn order inside a team (party/teams.ts): a singer's round is how many songs they have sung
 * or have waiting. Someone who has not sung yet goes ahead of someone on their second song, and
 * so on. A new entry goes after the last entry whose round is the same or lower, so earlier
 * requests in a round keep their place. `sung` is everything already sung or singing now.
 */
export function fairInsert(
	queue: readonly QueueEntry[],
	entry: Omit<QueueEntry, 'round'>,
	sung: readonly QueueEntry[] = []
): QueueEntry[] {
	const mine = (other: QueueEntry) => sameSinger(other.singer, entry.singer);
	const round = queue.filter(mine).length + sung.filter(mine).length;
	const placed: QueueEntry = { ...entry, round };
	let index = queue.length;
	while (index > 0 && queue[index - 1].round > round) index--;
	return [...queue.slice(0, index), placed, ...queue.slice(index)];
}

/** Moves an entry to a new position. A manual move is the host's call, so rounds are not touched. */
export function moveEntry(queue: readonly QueueEntry[], id: string, toIndex: number): QueueEntry[] {
	const from = queue.findIndex((entry) => entry.id === id);
	if (from === -1) return [...queue];
	const next = [...queue];
	const [entry] = next.splice(from, 1);
	const target = Math.max(0, Math.min(toIndex, next.length));
	next.splice(target, 0, entry);
	return next;
}

/** A guest device: the name it sings under and the random id it keeps. */
export interface GuestId {
	name?: string;
	deviceId?: string;
}

/** A device owns an entry it queued; an entry from before device ids falls back to the name. */
export function ownsEntry(entry: Pick<QueueEntry, 'singer' | 'deviceId'>, who: GuestId): boolean {
	if (entry.deviceId) return entry.deviceId === who.deviceId;
	return !!who.name && sameSinger(who.name, entry.singer);
}

/**
 * The entry a tap on a song's check takes back out of the queue (Trevor, 2026-12-05: "allow
 * clicking a checkmarked "added to queue" song to uncheckmark it"): the newest entry of that song,
 * any on the host screen (`who` left out), on a guest device only one that device owns, as the
 * room's own remove rule asks. Null when there is none.
 */
export function entryToTakeBack(queue: readonly QueueEntry[], isSong: (entry: QueueEntry) => boolean, who?: GuestId): QueueEntry | null {
	for (let i = queue.length - 1; i >= 0; i--) {
		const entry = queue[i];
		if (isSong(entry) && (!who || ownsEntry(entry, who))) return entry;
	}
	return null;
}

/** Removes an entry and lowers the round of that singer's later entries, so they move up fairly. */
export function removeEntry(queue: readonly QueueEntry[], id: string): QueueEntry[] {
	const removed = queue.find((entry) => entry.id === id);
	if (!removed) return [...queue];
	return queue
		.filter((entry) => entry.id !== id)
		.map((entry) =>
			sameSinger(entry.singer, removed.singer) && entry.round > removed.round
				? { ...entry, round: entry.round - 1 }
				: entry
		);
}

/** Everything sung tonight, including the song on stage now. */
export function sungTonight(state: RoomState): QueueEntry[] {
	return state.nowPlaying ? [state.nowPlaying, ...state.history] : state.history;
}

/** Seconds the stage shows "get ready" before the next song starts (StageReady mockup), unless the host changes the wait (QueueSettings). */
export const READY_SECONDS = DEFAULT_QUEUE_SETTINGS.wait;
/** Extra seconds before that when the song that just ended has a score to show. */
export const SCORE_SECONDS = 10;

/**
 * How long to wait before starting the next song, in ms: get ready, plus the score card if any,
 * plus the leaderboard when Party games shows it between songs.
 */
export function leadBeforeNext(state: RoomState): number {
	const scored = !!state.nowPlaying && state.scores[0]?.entryId === state.nowPlaying.id;
	const standings = standingsBetweenSongs(state.party, state.tally.length) ? STANDINGS_SECONDS : 0;
	return (state.queueSettings.wait + (scored ? SCORE_SECONDS : 0) + standings) * 1000;
}

/**
 * Starts the next song `lead` ms after `now` (the stage counts down meanwhile): the current one
 * goes to history. Rounds stay as they are, because a song that was sung still counts towards
 * its singer's turns tonight.
 */
export function advance(state: RoomState, now = 0, lead = 0): RoomState {
	// Every song sung in the room stays, with no cap (Trevor, 2026-12-05: "why a limit?").
	const history = sungTonight(state);
	const [queued, ...queue] = state.queue;
	if (!queued) return { ...state, nowPlaying: null, playback: null, history };
	// The song before this one: on stage, or the last one sung when the host stopped it.
	const previous = state.nowPlaying ?? state.history[0] ?? null;
	// A song added at a key sets the room's key; the song after it goes back to as written, also
	// after a Stop, unless the host has changed the key since (second app review, finding 30).
	const fromPrevious = state.nowPlaying ? state.nowPlaying.key !== undefined : previous?.key !== undefined && state.mix.key === allowedKey(previous.key);
	const key = queued.key !== undefined ? allowedKey(queued.key) : fromPrevious ? 0 : state.mix.key;
	// A twist can change the tempo and the vocals fader for its song (party/twist-mix.ts).
	const twisted = twistMix(key === state.mix.key ? state.mix : { ...state.mix, key }, queued, previous);
	const mix = twisted.mix;
	const playback = startPlayback({ ...state, mix }, now + lead);
	return {
		...state,
		mix,
		nowPlaying: twisted.next,
		// What the start changed in the mix, so Wait can put it back (finding 30).
		playback: mix === state.mix ? playback : { ...playback, mixBefore: state.mix },
		queue,
		history,
		mics: micsFor(state.mics, twisted.next)
	};
}

/** A fresh playback starting at `at`, at the room's tempo when tempo change is on. */
export function startPlayback(state: Pick<RoomState, 'mix'>, at: number): Playback {
	const rate = allowedRate(state.mix.tempo);
	return rate === 1 ? { startedAt: at, pausedAt: null } : { startedAt: at, pausedAt: null, rate };
}

/** Everyone singing an entry: the main singer first, then partners. */
/** Everyone singing a song; none for a song with no singer yet. */
export function singersOf(entry: QueueEntry): string[] {
	return [entry.singer, ...(entry.partners ?? [])].filter(Boolean);
}

/** A song the host added with no singer yet. */
export function hasNoSinger(entry: QueueEntry): boolean {
	return !entry.singer;
}

/**
 * When a song starts, the wired mics go to its singers in order (mic 1 to the main singer,
 * mic 2 to the first partner); a wired mic with no singer left is cleared. Phone mics stay
 * with whoever owns them, and a singer with their phone as their mic gets no wired one. The
 * host can change any of this afterwards.
 */
export function micsFor(mics: readonly Mic[], entry: QueueEntry): Mic[] {
	const onPhone = (name: string) => mics.some((mic) => mic.kind === 'phone' && mic.singer !== null && sameSinger(mic.singer, name));
	const names = singersOf(entry).filter((name) => !onPhone(name));
	let next = 0;
	return mics.map((mic) => (mic.kind === 'wired' ? { ...mic, singer: names[next++] ?? null } : mic));
}

/**
 * When the host changes who sings the song that is playing, mics follow the people:
 * - a singer still in the song keeps their mic;
 * - a removed singer's mic goes to the new singer who took their place, if that person has
 *   none, or else to nobody;
 * - a singer new to the song with no mic yet gets the first free wired mic, if there is one.
 * Anyone the host deliberately left without a mic stays without one.
 */
export function carryMics(mics: readonly Mic[], before: readonly string[], after: readonly string[]): Mic[] {
	const isIn = (names: readonly string[], name: string) => names.some((other) => sameSinger(other, name));
	const hasMic = (list: readonly Mic[], name: string) => list.some((mic) => mic.singer !== null && sameSinger(mic.singer, name));
	let result = mics.map((mic) => ({ ...mic }));
	for (const mic of result) {
		if (mic.singer === null || !isIn(before, mic.singer) || isIn(after, mic.singer)) continue;
		const slot = before.findIndex((name) => sameSinger(name, mic.singer!));
		const heir = after[slot];
		mic.singer = heir && !isIn(before, heir) && !hasMic(result, heir) ? heir : null;
	}
	for (const name of after) {
		if (isIn(before, name) || hasMic(result, name)) continue;
		const free = result.findIndex((mic) => mic.kind === 'wired' && mic.singer === null);
		if (free === -1) break;
		result = result.map((mic, index) => (index === free ? { ...mic, singer: name } : mic));
	}
	return result;
}

/** Seconds the current song plays for: its plan's length, or the whole song. */
export function playSeconds(state: RoomState): number {
	if (!state.nowPlaying) return 0;
	return state.playback?.plan ? playedLength(state.playback.plan) : state.nowPlaying.song.duration;
}

/** Seconds played of the current song at `now`, or 0 when nothing is playing. */
export function elapsedSeconds(state: RoomState, now: number): number {
	if (!state.nowPlaying || !state.playback) return 0;
	return Math.max(0, Math.min(playSeconds(state), playedSecondsAt(state.playback, now)));
}

/**
 * Where in the song (original song time, seconds) the current song is at `now`: what lyrics, the
 * notes lane and scoring read. Before the start (the get-ready countdown) it is negative. The
 * tempo is in the played seconds (key-tempo.ts playedSecondsAt); the trim plan maps them to song time.
 */
export function songSecondsAt(state: RoomState, now: number): number {
	if (!state.nowPlaying || !state.playback) return 0;
	const played = playedSecondsAt(state.playback, now);
	if (played < 0 || !state.playback.plan) return played;
	return songTimeAt(state.playback.plan, played);
}

/**
 * Seconds until an entry starts: what is left of the current song (half of it when `now` is
 * not given) plus every song ahead of it.
 */
export function secondsUntil(state: RoomState, id: string, now?: number): number | null {
	const index = state.queue.findIndex((entry) => entry.id === id);
	if (index === -1) return null;
	const playing = playSeconds(state);
	const left = now === undefined ? playing / 2 : playing - elapsedSeconds(state, now);
	// The song playing now runs at its tempo (key-tempo.ts realSeconds).
	const current = realSeconds(left, state.playback?.rate);
	const ahead = (entry: QueueEntry) => (typeof entry.length === 'number' ? Math.min(entry.length, entry.song.duration) : entry.song.duration);
	return state.queue.slice(0, index).reduce((total, entry) => total + ahead(entry), current);
}
