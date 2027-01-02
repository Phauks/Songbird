import type { Problem } from '../errors/problems.ts';
import type { RoomErrorReason } from './room-errors.ts';
import type { PhoneInfo } from './phones.ts';
import { JOIN_CODE_SHOWS, LANE_STYLES, PARTS_VIEWS, TOGETHER_LANES, MAX_NAME_LENGTH, MAX_PARTNERS, parseQueueSettings, parseStageDelay, type QueueSettings, type DisplaySettings, type MixSettings, type RoomState } from './queue.ts';
import { SCORING_SWITCHES, STRICTNESS_NAMES, type ScoreMessage, type ScoringSettings } from '../singing/live-score.ts';
import { parseMicMessage, type DelayCheckMessage, type DelayHeardMessage, type PitchFramesMessage } from '../singing/mic-protocol.ts';
import { parseFactSettings, type FactSettings } from '../songs/facts.ts';
import { KEY_RANGE, RATE_LIMITS } from '../playback/key-tempo.ts';
import type { SongPrep } from '../prep/prep.ts';
import { parseLookSettings } from '../stage/look.ts';
import { parseMuted, STEMS } from '../sound/mixer.ts';
import { isFaderLevel } from '../sound/levels.ts';
import { parseSoundSettings, type SoundChange } from '../sound/sound.ts';
import { parseLanguageSettings, type LanguageSettings } from '../languages/languages.ts';
import type { Song } from '../songs/songs.ts';
import { isSongArtAddress } from '../songs/art.ts';
import { isSongLength, parseTrimSettings, type EndMode, type SongLength, type TrimSettings } from '../playback/trim.ts';
import { isPartId, MAX_PARTS } from '../lyrics/parts.ts';
import { BATTLE_FORMATS, BATTLE_JUDGES, BATTLE_ROUNDS, parsePartySettings, type PartySettings } from '../party/settings.ts';
import type { BattleRules } from '../party/battle.ts';
import { MAX_TEAM_NAME, TEAM_COLORS, type TeamColor } from '../party/teams.ts';

export type Role = 'stage' | 'admin' | 'guest';

/** The cheers guests can send to the stage, shown as icons (Phone mockup, cheer bar). */
export const REACTIONS = ['applause', 'fire', 'love', 'tambourine', 'party'] as const;
export type Reaction = (typeof REACTIONS)[number];

export type ClientMessage =
	/** `front`: the host puts the song at the front of the queue instead of its fair place (Trevor, 2026-12-04). */
	| { type: 'enqueue'; song: Song; singer: string; partners?: string[]; key?: number; front?: boolean }
	| { type: 'remove'; entryId: string }
	| { type: 'move'; entryId: string; toIndex: number }
	| { type: 'next' }
	| { type: 'stop' }
	/** `at`: the moment of the tap on the room's clock, so the room and the tapping device agree (playback/pause.ts). */
	| { type: 'pause'; at?: number }
	| { type: 'resume'; at?: number }
	| { type: 'restart' }
	/** Go to a point in the song (song time, seconds) or move by some seconds; the host's seek bar and the Soundstage's. */
	| { type: 'seek'; to?: number; by?: number }
	/** Stops the countdown to the next song; the song goes back to the front of the queue. */
	| { type: 'waitNext' }
	/** Puts the queue in a random order (host only). */
	| { type: 'shuffleQueue' }
	/** The Queue card's settings: start the next song by itself, the wait before it, new singers first. */
	| { type: 'queueSettings'; settings: Partial<QueueSettings> }
	| { type: 'display'; display: Partial<DisplaySettings> }
	/** Shows the scan code on the Soundstage for a minute, whatever its display card says. */
	| { type: 'showJoinCode' }
	| { type: 'mix'; mix: Partial<MixSettings> }
	/** Host settings for key and tempo change (key-tempo.ts). */
	| { type: 'setSingers'; entryId: string; singer: string; partners: string[] }
	/** The host takes a phone out of the room (phones.ts); the room closes its sockets. */
	| { type: 'removeGuest'; deviceId: string; block: boolean; dropSongs: boolean }
	/** The host closes the room now (Trevor, 2026-12-04); the room ends it as when its time runs out. */
	| { type: 'closeRoom' }
	/** A phone takes a song the host added with no singer; the first phone to ask gets it. */
	| { type: 'claimSong'; entryId: string }
	/** Which parts one singer of a song takes; null goes back to the default split. */
	| { type: 'setPart'; entryId: string; singer: string; parts: string[] | null }
	| { type: 'assignMic'; micId: string; singer: string | null }
	/** Two mics trade singers, for "Swap mics" when a duet picks up the wrong ones. */
	| { type: 'swapMics'; a: string; b: string }
	| { type: 'setMicDelay'; micId: string; delay: number | null }
	| { type: 'react'; reaction: Reaction; from: string }
	| { type: 'scoring'; scoring: Partial<ScoringSettings> }
	/** A guest's phone starts or stops being their scoring mic. */
	| { type: 'micOn' }
	| { type: 'micOff' }
	/** Ask the stage to play beeps so a mic can measure its delay. */
	| { type: 'checkDelay'; micId: string }
	/** Clock check: the server answers with its time (mic-sync.ts clockOffset). */
	| { type: 'ping'; sent: number }
	/**
	 * A Soundstage, or a host screen that plays the song (screens/outputs.ts): seconds its speakers
	 * play after the room's clock (queue.ts RoomState.stageDelay).
	 */
	| { type: 'stageDelay'; seconds: number }
	| PitchFramesMessage
	| DelayHeardMessage
	| { type: 'factSettings'; facts: Partial<FactSettings> }
	| { type: 'hideFact'; factId: string; hidden: boolean }
	| { type: 'sound'; sound: SoundChange }
	/** The host screen heard someone talk into the Lower music for speech mic (true), or stop (talk-over.ts). */
	| { type: 'talk'; on: boolean }
	| { type: 'trim'; trim: Partial<TrimSettings> }
	/** The TV's language and the host screen's own language. */
	| { type: 'languages'; languages: Partial<LanguageSettings> }
	| { type: 'setLength'; entryId: string; length: SongLength }
	| { type: 'skip' }
	| { type: 'endEarly'; mode: EndMode }
	/** The host takes an early ending back: the song plays on as planned before it. */
	| { type: 'keepPlaying' }
	/** Party games settings from the host (party/settings.ts). */
	| { type: 'party'; party: Partial<PartySettings> }
	/** Clears tonight's standings. */
	| { type: 'partyReset' }
	/**
	 * A phone's crowd vote on a song that just ended: 1 to 5 stars (a thumbs up sends 5). On a
	 * battle song with everyone singing, `singer` is the position of the singer voted on.
	 */
	| { type: 'vote'; entryId: string; value: number; singer?: number }
	/** The host makes a queued song a battle (party/battle.ts), changes it, or (null) ends it. */
	| { type: 'battle'; entryId: string; battle: ({ singers: string[] } & BattleRules) | null }
	/** A phone challenges someone to sing its next queued song with it as a battle. */
	| { type: 'challenge'; entryId: string; to: string }
	/** The challenged phone accepts or turns it down; the challenger can call it off (accept false). */
	| { type: 'answerChallenge'; challengeId: string; accept: boolean }
	/** The host spins the Roulette (party/roulette.ts). */
	| { type: 'spin' }
	/** A phone uses a Roulette pass on its spun song. */
	| { type: 'pass' }
	/** A phone's "I'm in" switch for Roulette volunteers. */
	| { type: 'volunteer'; on: boolean }
	/** The host renames a team (party/teams.ts); an empty name goes back to the default. */
	| { type: 'teamName'; team: TeamColor; name: string }
	/** The host puts someone on a team, or (null) on none. */
	| { type: 'teamMove'; name: string; team: TeamColor | null }
	/** The host shuffles everyone into even teams. */
	| { type: 'teamShuffle' }
	/** The host makes a queued song a team relay, or back to a normal song. */
	| { type: 'teamRelay'; entryId: string; on: boolean }
	/** A phone joins a team; with no team named, the one with the fewest people. */
	| { type: 'joinTeam'; team?: TeamColor }
	/** Twists set to the singer's choice: a phone asks for a twist on its next queued song (party/twists.ts). */
	| { type: 'askTwist' }
	/** A phone uses a pass to drop the twist on its song. */
	| { type: 'dropTwist' };

export type ServerMessage =
	/** `listeners` counts guest phones only. */
	| { type: 'state'; state: RoomState; listeners: number; serverTime: number }
	| { type: 'reaction'; reaction: Reaction; from: string }
	/** The room turned a message down; the screen words the reason (room-errors.ts). */
	| { type: 'error'; reason: RoomErrorReason; heard?: number }
	/** The room's current problems for this screen: all for admin, only their own for the stage and phones. */
	| { type: 'problems'; problems: Problem[] }
	/** What this kind of screen gets of the library (library.ts, libraryViewFor), sent on joining. */
	| { type: 'library'; library: import('../songs/library.ts').LibraryView }
	/** The parts of the library that changed (library.ts, LibraryUpdate), after each change. */
	| { type: 'libraryUpdate'; update: import('../songs/library.ts').LibraryUpdate }
	/** How tonight's songs are getting ready (prep.ts), sent on connect and on every change. */
	| { type: 'prep'; songs: SongPrep[] }
	/** Song suggestions for one phone (suggest/messages.ts). */
	| { type: 'suggestions'; view: import('../suggest/messages.ts').SuggestionsView }
	| { type: 'suggestAdmin'; view: import('../suggest/messages.ts').SuggestAdminView }
	/** Which suggestion lists the host has on, for the phones. */
	| { type: 'suggestOn'; fits: boolean; taste: boolean; rangeCheck: boolean }
	| { type: 'reload' }
	/** The phones in the room, for the host only (phones.ts). */
	| { type: 'phones'; phones: PhoneInfo[] }
	/** Sent to a phone the host removed, just before its socket closes; `blocked` is for the rest of the night. */
	| { type: 'removed'; blocked: boolean }
	| ScoreMessage
	| DelayCheckMessage
	| { type: 'pong'; sent: number; server: number }
	/** Passed on from the host screen: someone talks into the mic, so the Soundstage lowers the music (talk-over.ts). */
	| { type: 'talk'; on: boolean }
	/** To one Soundstage or host screen: whether it plays the song (screens/outputs.ts), on joining and on each change. */
	| { type: 'output'; sound: boolean };

/**
 * Which messages each role may send. Guests can queue, remove their own songs and cheer. The
 * Soundstage has the song controls under its lyrics (Trevor, 2027-01-02: its bar "could be used to
 * navigate the song", and "add a start/pause and skip/next song button"), on a screen added by a
 * code too. Everything else stays with the host, and the room still ends each song itself
 * (relay/src/room.ts endSongIfOver).
 */
export const ALLOWED: Record<Role, readonly ClientMessage['type'][]> = {
	stage: ['ping', 'stageDelay', 'seek', 'pause', 'resume', 'next'],
	admin: [
		'enqueue',
		'remove',
		'move',
		'next',
		'stop',
		'pause',
		'resume',
		'restart',
		'seek',
		'waitNext',
		'shuffleQueue',
		'queueSettings',
		'display',
		'showJoinCode',
		'removeGuest',
		'closeRoom',
		'mix',
		'setSingers',
		'setPart',
		'assignMic',
		'swapMics',
		'setMicDelay',
		'react',
		'scoring',
		'checkDelay',
		'ping',
		'pitchFrames',
		'delayHeard',
		'factSettings',
		'hideFact',
		'sound',
		'talk',
		'trim',
		'setLength',
		'skip',
		'endEarly',
		'keepPlaying',
		'languages',
		'party',
		'partyReset',
		'battle',
		'spin',
		'teamName',
		'teamMove',
		'teamShuffle',
		'teamRelay',
		'stageDelay'
	],
	// Skip from a phone is checked again in room.ts: only the singers on stage, and only when the host allows it.
	guest: ['enqueue', 'claimSong', 'remove', 'react', 'micOn', 'micOff', 'checkDelay', 'ping', 'pitchFrames', 'delayHeard', 'skip', 'setPart', 'vote', 'challenge', 'answerChallenge', 'pass', 'volunteer', 'joinTeam', 'askTwist', 'dropTwist']
};

const FONTS: DisplaySettings['font'][] = ['Space Grotesk', 'Atkinson Hyperlegible', 'Lexend'];
const SIZES: DisplaySettings['size'][] = ['medium', 'large', 'huge', 'giant'];
const HIGHLIGHTS: DisplaySettings['highlight'][] = ['wipe', 'word', 'ball', 'underline'];

function parseDisplay(value: unknown): Partial<DisplaySettings> | null {
	if (typeof value !== 'object' || value === null) return null;
	const input = value as Record<string, unknown>;
	const look = parseLookSettings(input);
	if (!look) return null;
	const out: Partial<DisplaySettings> = { ...look };
	if ('font' in input) {
		if (!FONTS.includes(input.font as DisplaySettings['font'])) return null;
		out.font = input.font as DisplaySettings['font'];
	}
	if ('size' in input) {
		if (!SIZES.includes(input.size as DisplaySettings['size'])) return null;
		out.size = input.size as DisplaySettings['size'];
	}
	if ('highlight' in input) {
		if (!HIGHLIGHTS.includes(input.highlight as DisplaySettings['highlight'])) return null;
		out.highlight = input.highlight as DisplaySettings['highlight'];
	}
	if ('laneStyle' in input) {
		if (!LANE_STYLES.includes(input.laneStyle as DisplaySettings['laneStyle'])) return null;
		out.laneStyle = input.laneStyle as DisplaySettings['laneStyle'];
	}
	if ('partsView' in input) {
		if (!PARTS_VIEWS.includes(input.partsView as DisplaySettings['partsView'])) return null;
		out.partsView = input.partsView as DisplaySettings['partsView'];
	}
	if ('togetherLane' in input) {
		if (!TOGETHER_LANES.includes(input.togetherLane as DisplaySettings['togetherLane'])) return null;
		out.togetherLane = input.togetherLane as DisplaySettings['togetherLane'];
	}
	if ('joinCode' in input) {
		if (!JOIN_CODE_SHOWS.includes(input.joinCode as DisplaySettings['joinCode'])) return null;
		out.joinCode = input.joinCode as DisplaySettings['joinCode'];
	}
	for (const key of ['notesLane', 'video', 'upNext', 'roomCode', 'phones', 'facts'] as const)
		if (key in input) {
			if (typeof input[key] !== 'boolean') return null;
			out[key] = input[key] as boolean;
		}
	return Object.keys(out).length ? out : null;
}

function parseScoring(value: unknown): Partial<ScoringSettings> | null {
	if (typeof value !== 'object' || value === null) return null;
	const input = value as Record<string, unknown>;
	const out: Partial<ScoringSettings> = {};
	if ('strictness' in input) {
		if (!STRICTNESS_NAMES.includes(input.strictness as ScoringSettings['strictness'])) return null;
		out.strictness = input.strictness as ScoringSettings['strictness'];
	}
	for (const key of SCORING_SWITCHES)
		if (key in input) {
			if (typeof input[key] !== 'boolean') return null;
			out[key] = input[key] as boolean;
		}
	return Object.keys(out).length ? out : null;
}

function parseMix(value: unknown): Partial<MixSettings> | null {
	if (typeof value !== 'object' || value === null) return null;
	const input = value as Record<string, unknown>;
	const out: Partial<MixSettings> = {};
	// Song parts and Master go to MAX_LEVEL; mic levels stay 0 to 100.
	for (const key of [...STEMS, 'master', 'mic1', 'mic2'] as const)
		if (key in input) {
			const level = input[key];
			const mic = key === 'mic1' || key === 'mic2';
			if (!isFaderLevel(level) || (mic && level > 100)) return null;
			out[key] = level;
		}
	if ('key' in input) {
		const key = input.key;
		if (typeof key !== 'number' || !Number.isInteger(key) || Math.abs(key) > KEY_RANGE) return null;
		out.key = key;
	}
	if ('tempo' in input) {
		const tempo = input.tempo;
		if (typeof tempo !== 'number' || !Number.isFinite(tempo) || tempo < RATE_LIMITS.min || tempo > RATE_LIMITS.max) return null;
		out.tempo = Math.round(tempo * 100) / 100;
	}
	if ('muted' in input) {
		const muted = parseMuted(input.muted);
		if (!muted) return null;
		out.muted = muted;
	}
	return Object.keys(out).length ? out : null;
}

/** Parses and checks a message from a socket; anything malformed is dropped. */
export function parseClientMessage(text: string): ClientMessage | null {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		return null;
	}
	if (typeof data !== 'object' || data === null) return null;
	const message = data as Record<string, unknown>;
	const isText = (value: unknown, max: number) =>
		typeof value === 'string' && value.trim().length > 0 && value.length <= max;
	const isTeam = (value: unknown): value is TeamColor => (TEAM_COLORS as readonly unknown[]).includes(value);
	switch (message.type) {
		case 'enqueue': {
			const song = parseSong(message.song);
			// An empty singer is a song with no singer yet; only the host may add one (room.ts).
			if (!song || typeof message.singer !== 'string' || message.singer.length > MAX_NAME_LENGTH * 2) return null;
			const out: ClientMessage = { type: 'enqueue', song, singer: message.singer as string };
			// Optional: duet partners and a key change, from a suggestion.
			if (message.partners !== undefined) {
				const partners = message.partners;
				if (!Array.isArray(partners) || partners.length > MAX_PARTNERS || !partners.every((p) => isText(p, MAX_NAME_LENGTH * 2)))
					return null;
				if (partners.length) out.partners = partners as string[];
			}
			if (message.key !== undefined) {
				const key = message.key;
				if (typeof key !== 'number' || !Number.isInteger(key) || key < -6 || key > 6) return null;
				if (key !== 0) out.key = key;
			}
			if (message.front !== undefined) {
				if (typeof message.front !== 'boolean') return null;
				if (message.front) out.front = true;
			}
			return out;
		}
		case 'remove':
			return isText(message.entryId, 64) ? { type: 'remove', entryId: message.entryId as string } : null;
		case 'move':
			return isText(message.entryId, 64) && Number.isInteger(message.toIndex)
				? { type: 'move', entryId: message.entryId as string, toIndex: message.toIndex as number }
				: null;
		case 'pause':
		case 'resume':
			return typeof message.at === 'number' && Number.isFinite(message.at) ? { type: message.type, at: message.at } : { type: message.type };
		case 'next':
		case 'stop':
		case 'restart':
		case 'waitNext':
		case 'shuffleQueue':
			return { type: message.type };
		case 'seek': {
			// Exactly one of: a song time to go to, or seconds to move by (back or forward 15 s).
			const { to, by } = message;
			if ((to === undefined) === (by === undefined)) return null;
			if (to !== undefined) return typeof to === 'number' && Number.isFinite(to) && to >= 0 && to <= 24 * 3600 ? { type: 'seek', to } : null;
			return typeof by === 'number' && Number.isFinite(by) && Math.abs(by) <= 600 ? { type: 'seek', by } : null;
		}
		case 'queueSettings': {
			const settings = parseQueueSettings(message.settings);
			return settings ? { type: 'queueSettings', settings } : null;
		}
		case 'display': {
			const display = parseDisplay(message.display);
			return display ? { type: 'display', display } : null;
		}
		case 'mix': {
			const mix = parseMix(message.mix);
			return mix ? { type: 'mix', mix } : null;
		}
		case 'setSingers': {
			const partners = message.partners ?? [];
			return isText(message.entryId, 64) &&
				isText(message.singer, MAX_NAME_LENGTH * 2) &&
				Array.isArray(partners) &&
				partners.length <= MAX_PARTNERS &&
				partners.every((name) => isText(name, MAX_NAME_LENGTH * 2))
				? {
						type: 'setSingers',
						entryId: message.entryId as string,
						singer: message.singer as string,
						partners: partners as string[]
					}
				: null;
		}
		case 'setPart': {
			const parts = message.parts;
			return isText(message.entryId, 64) &&
				isText(message.singer, MAX_NAME_LENGTH * 2) &&
				(parts === null || (Array.isArray(parts) && parts.length <= MAX_PARTS && parts.every(isPartId)))
				? { type: 'setPart', entryId: message.entryId as string, singer: message.singer as string, parts: parts as string[] | null }
				: null;
		}
		case 'assignMic':
			return isText(message.micId, 32) && (message.singer === null || isText(message.singer, MAX_NAME_LENGTH * 2))
				? { type: 'assignMic', micId: message.micId as string, singer: message.singer as string | null }
				: null;
		case 'swapMics':
			return isText(message.a, 32) && isText(message.b, 32) ? { type: 'swapMics', a: message.a as string, b: message.b as string } : null;
		case 'setMicDelay':
			return isText(message.micId, 32) &&
				(message.delay === null || (typeof message.delay === 'number' && message.delay >= 0 && message.delay <= 2))
				? { type: 'setMicDelay', micId: message.micId as string, delay: message.delay as number | null }
				: null;
		case 'react':
			return REACTIONS.includes(message.reaction as Reaction) && isText(message.from, MAX_NAME_LENGTH * 2)
				? { type: 'react', reaction: message.reaction as Reaction, from: message.from as string }
				: null;
		case 'scoring': {
			const scoring = parseScoring(message.scoring);
			return scoring ? { type: 'scoring', scoring } : null;
		}
		case 'micOn':
		case 'micOff':
			return { type: message.type };
		case 'checkDelay':
			return isText(message.micId, 64) ? { type: 'checkDelay', micId: message.micId as string } : null;
		case 'stageDelay': {
			const seconds = parseStageDelay(message.seconds);
			return seconds === null ? null : { type: 'stageDelay', seconds };
		}
		case 'ping':
			return typeof message.sent === 'number' && Number.isFinite(message.sent) ? { type: 'ping', sent: message.sent } : null;
		case 'pitchFrames':
		case 'delayHeard':
			return parseMicMessage(message);
		case 'factSettings': {
			const facts = parseFactSettings(message.facts);
			return facts ? { type: 'factSettings', facts } : null;
		}
		case 'removeGuest':
			return typeof message.deviceId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(message.deviceId) && typeof message.block === 'boolean' && typeof message.dropSongs === 'boolean'
				? { type: 'removeGuest', deviceId: message.deviceId, block: message.block, dropSongs: message.dropSongs }
				: null;
		case 'claimSong':
			return isText(message.entryId, 64) ? { type: 'claimSong', entryId: message.entryId as string } : null;
		case 'showJoinCode':
			return { type: 'showJoinCode' };
		case 'closeRoom':
			return { type: 'closeRoom' };
		case 'hideFact':
			return isText(message.factId, 64) && typeof message.hidden === 'boolean'
				? { type: 'hideFact', factId: message.factId as string, hidden: message.hidden }
				: null;
		case 'sound': {
			const sound = parseSoundSettings(message.sound);
			return sound ? { type: 'sound', sound } : null;
		}
		case 'talk':
			return typeof message.on === 'boolean' ? { type: 'talk', on: message.on } : null;
		case 'trim': {
			const trim = parseTrimSettings(message.trim);
			return trim ? { type: 'trim', trim } : null;
		}
		case 'languages': {
			const languages = parseLanguageSettings(message.languages);
			return languages ? { type: 'languages', languages } : null;
		}
		case 'setLength':
			return isText(message.entryId, 64) && isSongLength(message.length)
				? { type: 'setLength', entryId: message.entryId as string, length: message.length }
				: null;
		case 'skip':
			return { type: 'skip' };
		case 'endEarly':
			return message.mode === 'after-line' || message.mode === 'now' ? { type: 'endEarly', mode: message.mode } : null;
		case 'party': {
			const party = parsePartySettings(message.party);
			return party ? { type: 'party', party } : null;
		}
		case 'keepPlaying':
			return { type: 'keepPlaying' };
		case 'partyReset':
			return { type: 'partyReset' };
		case 'vote': {
			const value = message.value;
			const singer = message.singer;
			if (singer !== undefined && !(typeof singer === 'number' && Number.isInteger(singer) && singer >= 0 && singer <= MAX_PARTNERS)) return null;
			if (!(isText(message.entryId, 64) && typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5)) return null;
			return singer === undefined
				? { type: 'vote', entryId: message.entryId as string, value }
				: { type: 'vote', entryId: message.entryId as string, value, singer };
		}
		case 'battle': {
			if (!isText(message.entryId, 64)) return null;
			if (message.battle === null) return { type: 'battle', entryId: message.entryId as string, battle: null };
			const battle = message.battle as Record<string, unknown> | undefined;
			const singers = battle?.singers;
			if (
				!battle ||
				!Array.isArray(singers) ||
				singers.length < 2 ||
				singers.length > MAX_PARTNERS + 1 ||
				!singers.every((name) => isText(name, MAX_NAME_LENGTH * 2)) ||
				!(BATTLE_FORMATS as readonly unknown[]).includes(battle.format) ||
				!(BATTLE_JUDGES as readonly unknown[]).includes(battle.judge) ||
				!(BATTLE_ROUNDS as readonly unknown[]).includes(battle.rounds)
			)
				return null;
			return {
				type: 'battle',
				entryId: message.entryId as string,
				battle: {
					singers: singers as string[],
					format: battle.format as BattleRules['format'],
					judge: battle.judge as BattleRules['judge'],
					rounds: battle.rounds as BattleRules['rounds']
				}
			};
		}
		case 'challenge':
			return isText(message.entryId, 64) && isText(message.to, MAX_NAME_LENGTH * 2)
				? { type: 'challenge', entryId: message.entryId as string, to: message.to as string }
				: null;
		case 'spin':
			return { type: 'spin' };
		case 'pass':
			return { type: 'pass' };
		case 'volunteer':
			return typeof message.on === 'boolean' ? { type: 'volunteer', on: message.on } : null;
		case 'teamName':
			return isTeam(message.team) && typeof message.name === 'string' && message.name.length <= MAX_TEAM_NAME * 2
				? { type: 'teamName', team: message.team, name: message.name }
				: null;
		case 'teamMove':
			return isText(message.name, MAX_NAME_LENGTH * 2) && (message.team === null || isTeam(message.team))
				? { type: 'teamMove', name: message.name as string, team: message.team as TeamColor | null }
				: null;
		case 'teamShuffle':
			return { type: 'teamShuffle' };
		case 'askTwist':
			return { type: 'askTwist' };
		case 'dropTwist':
			return { type: 'dropTwist' };
		case 'teamRelay':
			return isText(message.entryId, 64) && typeof message.on === 'boolean' ? { type: 'teamRelay', entryId: message.entryId as string, on: message.on } : null;
		case 'joinTeam':
			if (message.team === undefined) return { type: 'joinTeam' };
			return isTeam(message.team) ? { type: 'joinTeam', team: message.team } : null;
		case 'answerChallenge':
			return isText(message.challengeId, 64) && typeof message.accept === 'boolean'
				? { type: 'answerChallenge', challengeId: message.challengeId as string, accept: message.accept }
				: null;
		default:
			return null;
	}
}

/**
 * The room keeps a copy of each queued song, so it never needs to ask a catalogue: any
 * CatalogProvider can feed the queue. This checks the copy's shape and keeps only known fields.
 */
export function parseSong(value: unknown): Song | null {
	if (typeof value !== 'object' || value === null) return null;
	const song = value as Record<string, unknown>;
	const text = (field: unknown, max: number) => typeof field === 'string' && field.length > 0 && field.length <= max;
	const colors = song.colors;
	if (
		!text(song.id, 128) ||
		!text(song.title, 200) ||
		!text(song.artist, 200) ||
		typeof song.duration !== 'number' ||
		!(song.duration > 0 && song.duration < 3600) ||
		!Array.isArray(colors) ||
		colors.length !== 2 ||
		!colors.every((color) => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color))
	)
		return null;
	const parsed: Song = {
		id: song.id as string,
		title: song.title as string,
		artist: song.artist as string,
		duration: song.duration,
		colors: [colors[0], colors[1]]
	};
	// Art only from the catalogues' own image servers; without it a screen asks the relay (art.ts).
	if (isSongArtAddress(song.art)) parsed.art = song.art;
	if (typeof song.isrc === 'string' && /^[A-Z0-9]{12}$/i.test(song.isrc)) parsed.isrc = song.isrc;
	if (song.guessedLength === true) parsed.guessedLength = true;
	return parsed;
}
