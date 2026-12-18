import type { ClientMessage, Role } from './protocol.ts';
import type { RoomErrorReason } from './room-errors.ts';
import { carryCast } from '../lyrics/parts.ts';
import { ALLOWED } from './protocol.ts';
import { MAX_SCORES, type SongScore } from '../singing/live-score.ts';
import { changeSound } from '../sound/sound.ts';
import { changeFactSettings, setHidden } from '../songs/facts.ts';
import { cutByEnd, endEarly, fullPlan, gapAt, keepPlaying, planEnd, planPlayback, plainMap, playedLength, seekIn, skip, type SongMap } from '../playback/trim.ts';
import { playedSecondsAt } from '../playback/key-tempo.ts';
import { mergeLook } from '../stage/look.ts';
import {
	advance,
	appendEntry,
	fairInsert,
	leadBeforeNext,
	SCORE_SECONDS,
	MAX_PARTNERS,
	MAX_QUEUE,
	carryMics,
	hasNoSinger,
	JOIN_CODE_FLASH_MS,
	moveEntry,
	normalizeName,
	ownsEntry,
	removeEntry,
	sameSinger,
	singersOf,
	startPlayback,
	sungTonight,
	type MixSettings,
	songSecondsAt,
	type QueueEntry,
	type RoomState
} from './queue.ts';
import { dropPhoneSongs } from './phones.ts';
import { shuffled } from './queue-moves.ts';
import { allowedKey, allowedRate, changeRate } from '../playback/key-tempo.ts';
import { battlesOn, teamsOn } from '../party/settings.ts';
import { playedRate } from '../party/locks.ts';
import { askTwist, dropTwist } from '../party/twists.ts';
import { castVote, VOTE_SECONDS } from '../party/tally.ts';
import { battleEntry, battleLead, defaultRules, makeBattle, openChallenges, plainEntry } from '../party/battle.ts';
import { pausePlayback, resumePlayback, tapTime } from '../playback/pause.ts';
import { passSpin, spin, volunteer, type SpinInput } from '../party/roulette.ts';
import { fitTeams, joinTeam, lastTeam, MAX_TEAM_NAME, plainRelay, relayEntry, shuffleTeams, smallestTeam, teamInsert, teamOf, teamTurns } from '../party/teams.ts';

export type Outcome =
	| { kind: 'state'; state: RoomState }
	| { kind: 'broadcast-only' }
	| { kind: 'error'; reason: RoomErrorReason };

export interface MessageContext {
	now: number;
	newId: () => string;
	/** The guest's name, for guests. */
	sender?: string;
	/** A random id the phone keeps, so a guest can remove the songs that phone queued. */
	deviceId?: string;
	/**
	 * A prepared song's map (sung lines, beats, bars) for skips and trims (trim.ts), or null when
	 * the room has none yet. Without it, songs play whole and skips are refused.
	 */
	songMap?: (songId: string) => SongMap | null;
	/** What a Roulette spin picks from (party/roulette.ts), from the room; no spins without it. */
	roulette?: () => SpinInput;
	/** Names of the phones in the room now, given by the relay's room (Teams, Shuffle evenly). */
	present?: () => string[];
	/** A random number source, from the room (Teams, Shuffle evenly). */
	random?: () => number;
}

/**
 * Applies one message to the room. Pure, so both servers and the tests share it. When a new
 * song starts or restarts, its play plan is made from the room's trim settings.
 */
export function applyMessage(state: RoomState, message: ClientMessage, role: Role, context: MessageContext): Outcome {
	const outcome = applyRule(state, message, role, context);
	if (outcome.kind !== 'state') return outcome;
	const started = !!outcome.state.nowPlaying && (outcome.state.nowPlaying.id !== state.nowPlaying?.id || message.type === 'restart');
	if (!started) return outcome;
	// A song starting takes the fairness locks if it is a contest (a battle, say), and plays at the
	// host's own tempo again if it is not (party/locks.ts).
	const next = withMix(outcome.state, outcome.state.mix, context.now);
	return { kind: 'state', state: withPlan(next, context) };
}

/** Gives the song now starting its play plan, or none (the whole song) without a song map. */
export function withPlan(state: RoomState, context: Pick<MessageContext, 'songMap'>): RoomState {
	const entry = state.nowPlaying;
	if (!entry || !state.playback) return state;
	const map = context.songMap?.(entry.song.id) ?? null;
	const { plan: _plan, lastSkip: _skip, endsEarly: _early, ...playback } = state.playback;
	if (!map) return { ...state, playback };
	return { ...state, playback: { ...playback, plan: planPlayback(map, state.trim, entry.length ?? state.trim.length) } };
}

/** Where a new song goes: at the end, or with New singers first on, ahead of singers with more songs (queue.ts fairInsert). */
function placeEntry(state: RoomState, entry: Omit<QueueEntry, 'round'>): QueueEntry[] {
	return (state.queueSettings.newSingersFirst ? fairInsert : appendEntry)(state.queue, entry, sungTonight(state));
}

/** Partner names tidied: blanks, the lead singer and repeats dropped. */
function cleanPartners(singer: string, partners: readonly string[]): string[] {
	return partners
		.map(normalizeName)
		.filter((name, index, all) => name && !sameSinger(name, singer) && all.findIndex((other) => sameSinger(other, name)) === index);
}

/** A song joins the queue at its fair place: fair rotation, or teams taking turns. */
function enqueue(state: RoomState, message: Extract<ClientMessage, { type: 'enqueue' }>, role: Role, context: MessageContext): Outcome {
	const { song } = message;
	const singer = normalizeName(message.singer);
	// Only the host adds a song with no singer yet; phones take it with claimSong.
	if (!singer && role !== 'admin') return { kind: 'error', reason: 'name-first' };
	if (state.queue.length >= MAX_QUEUE) return { kind: 'error', reason: 'queue-full' };
	const addedBy = role === 'admin' ? 'Host' : normalizeName(context.sender ?? '') || singer;
	const entry: Omit<QueueEntry, 'round'> = { id: context.newId(), song, singer, addedAt: context.now, deviceId: context.deviceId, addedBy };
	// It waits its turn like a newcomer would, and has no team until someone takes it.
	if (!singer) return { kind: 'state', state: { ...state, queue: placeEntry(state, entry) } };
	const partners = cleanPartners(singer, message.partners ?? []);
	if (partners.length) entry.partners = partners.slice(0, MAX_PARTNERS);
	if (message.key) entry.key = message.key;
	if (!teamsOn(state.party)) return { kind: 'state', state: { ...state, queue: placeEntry(state, entry) } };
	// Teams: with Shuffle evenly, a newcomer joins the smallest team; then teams take turns.
	let teamed = state;
	const smallest = smallestTeam(state.teams);
	if (state.party.teamJoin === 'shuffle' && !teamOf(state.teams, singer) && smallest) {
		const teams = joinTeam(state.teams, singer, smallest);
		if (typeof teams !== 'string') teamed = { ...state, teams };
	}
	return { kind: 'state', state: { ...teamed, queue: teamInsert(teamed, entry) } };
}

function applyRule(state: RoomState, message: ClientMessage, role: Role, context: MessageContext): Outcome {
	if (!ALLOWED[role].includes(message.type)) return { kind: 'error', reason: 'not-allowed' };
	switch (message.type) {
		case 'enqueue': {
			// The front of the queue is the host's call, like moving a song by hand.
			if (message.front && role !== 'admin') return { kind: 'error', reason: 'not-allowed' };
			const outcome = enqueue(state, message, role, context);
			if (!message.front || outcome.kind !== 'state') return outcome;
			const added = outcome.state.queue.find((entry) => !state.queue.some((old) => old.id === entry.id));
			return added ? { kind: 'state', state: { ...outcome.state, queue: moveEntry(outcome.state.queue, added.id, 0) } } : outcome;
		}
		case 'remove': {
			const entry = state.queue.find((item) => item.id === message.entryId);
			if (!entry) return { kind: 'error', reason: 'not-in-queue' };
			if (role === 'guest' && !ownsQueued(entry, context))
				return { kind: 'error', reason: 'own-songs-only' };
			const challenges = state.challenges.filter((c) => c.entryId !== message.entryId);
			return { kind: 'state', state: { ...state, queue: removeEntry(state.queue, message.entryId), challenges } };
		}
		case 'move':
			return { kind: 'state', state: { ...state, queue: moveEntry(state.queue, message.entryId, message.toIndex) } };
		case 'next': {
			// After a battle's last song the stage also shows who won (party/battle.ts).
			const scored = !!state.nowPlaying && state.scores[0]?.entryId === state.nowPlaying.id;
			const lead = leadBeforeNext(state) + battleLead(state.tally, state.nowPlaying, scored, VOTE_SECONDS, SCORE_SECONDS);
			return { kind: 'state', state: advance(state, context.now, lead) };
		}
		case 'stop':
			return {
				kind: 'state',
				state: state.nowPlaying
					? {
							...state,
							nowPlaying: null,
							playback: null,
							history: [state.nowPlaying, ...state.history]
						}
					: state
			};
		case 'pause': {
			const playback = pausePlayback(state.playback, tapTime(message.at, context.now));
			if (!playback) return { kind: 'error', reason: 'nothing-playing' };
			return { kind: 'state', state: { ...state, playback } };
		}
		case 'resume': {
			// A song held for its stems stays paused until it is ready (prep.ts releaseHeld; second app review, finding 33).
			if (state.playback?.held) return { kind: 'error', reason: 'nothing-paused' };
			// The start moves forward by the pause, so elapsed time carries on where it stopped.
			const playback = resumePlayback(state.playback, tapTime(message.at, context.now));
			if (!playback) return { kind: 'error', reason: 'nothing-paused' };
			return { kind: 'state', state: { ...state, playback } };
		}
		case 'restart':
			if (!state.nowPlaying) return { kind: 'error', reason: 'nothing-playing' };
			return { kind: 'state', state: { ...state, playback: startPlayback(state, context.now) } };
		case 'seek':
			return seekRule(state, message, context);
		case 'waitNext': {
			const entry = state.nowPlaying;
			if (!entry || !state.playback) return { kind: 'error', reason: 'nothing-playing' };
			if (playedSecondsAt(state.playback, context.now) >= 0) return { kind: 'error', reason: 'song-started' };
			// The song that was counting down goes back to the front, and nothing starts until the host
			// says; the mix goes back to how it was before the start changed it (Playback.mixBefore).
			const before = state.playback.mixBefore;
			const mix = before ? { ...state.mix, key: before.key, tempo: before.tempo, vocals: before.vocals } : state.mix;
			return { kind: 'state', state: { ...state, mix, nowPlaying: null, playback: null, queue: [entry, ...state.queue] } };
		}
		case 'shuffleQueue':
			return { kind: 'state', state: { ...state, queue: shuffled(state.queue, context.random ?? Math.random) } };
		case 'queueSettings':
			return { kind: 'state', state: { ...state, queueSettings: { ...state.queueSettings, ...message.settings } } };
		case 'display':
			return { kind: 'state', state: { ...state, display: mergeLook(state.display, message.display) } };
		case 'showJoinCode':
			return { kind: 'state', state: { ...state, joinShownUntil: context.now + JOIN_CODE_FLASH_MS } };
		case 'mix':
			return { kind: 'state', state: withMix(state, { ...state.mix, ...message.mix }, context.now) };
		case 'setSingers': {
			const singer = normalizeName(message.singer);
			if (!singer) return { kind: 'error', reason: 'needs-singer' };
			const partners = cleanPartners(singer, message.partners);
			const change = (entry: QueueEntry): QueueEntry => {
				const cast = carryCast(singersOf(entry), entry.cast, [singer, ...partners]);
				return cast ? { ...entry, singer, partners, cast } : { ...entry, singer, partners };
			};
			if (state.nowPlaying?.id === message.entryId) {
				const nowPlaying = change(state.nowPlaying);
				const mics = carryMics(state.mics, singersOf(state.nowPlaying), singersOf(nowPlaying));
				return { kind: 'state', state: { ...state, nowPlaying, mics } };
			}
			if (!state.queue.some((entry) => entry.id === message.entryId))
				return { kind: 'error', reason: 'not-in-queue' };
			// The song keeps its place: changing who sings it is the host's call, like a move.
			const queue = state.queue.map((entry) => (entry.id === message.entryId ? change(entry) : entry));
			return { kind: 'state', state: { ...state, queue } };
		}
		case 'claimSong': {
			const singer = normalizeName(context.sender ?? '');
			if (!singer) return { kind: 'error', reason: 'name-first' };
			const entry = state.nowPlaying?.id === message.entryId ? state.nowPlaying : state.queue.find((item) => item.id === message.entryId);
			if (!entry) return { kind: 'error', reason: 'not-in-queue' };
			if (!hasNoSinger(entry)) return { kind: 'error', reason: 'song-taken' };
			// The song keeps its place, and the phone that took it can remove it like its own.
			const taken = (item: QueueEntry): QueueEntry => ({ ...item, singer, partners: [], deviceId: context.deviceId });
			if (state.nowPlaying?.id === message.entryId) {
				const nowPlaying = taken(state.nowPlaying);
				return { kind: 'state', state: { ...state, nowPlaying, mics: carryMics(state.mics, [], singersOf(nowPlaying)) } };
			}
			return { kind: 'state', state: { ...state, queue: state.queue.map((item) => (item.id === message.entryId ? taken(item) : item)) } };
		}
		case 'setPart': {
			const entry = state.nowPlaying?.id === message.entryId ? state.nowPlaying : state.queue.find((item) => item.id === message.entryId);
			if (!entry) return { kind: 'error', reason: 'not-in-queue' };
			const names = singersOf(entry);
			const slot = names.findIndex((name) => sameSinger(name, message.singer));
			if (slot === -1) return { kind: 'error', reason: 'not-singing' };
			// A guest picks only their own part; the host can set anyone's.
			if (role === 'guest' && !(context.sender && sameSinger(context.sender, message.singer)))
				return { kind: 'error', reason: 'own-part-only' };
			const cast = names.map((_, i) => (i === slot ? (message.parts ? [...new Set(message.parts)] : null) : entry.cast?.[i] ?? null));
			const changed = { ...entry, cast };
			if (entry === state.nowPlaying) return { kind: 'state', state: { ...state, nowPlaying: changed } };
			return { kind: 'state', state: { ...state, queue: state.queue.map((item) => (item.id === entry.id ? changed : item)) } };
		}
		case 'assignMic': {
			if (!state.mics.some((mic) => mic.id === message.micId)) return { kind: 'error', reason: 'no-such-mic' };
			const singer = message.singer === null ? null : normalizeName(message.singer) || null;
			// One mic per singer, so scores go to the right person: giving someone a mic frees the one they had.
			const mics = state.mics.map((mic) =>
				mic.id === message.micId
					? { ...mic, singer }
					: singer && mic.singer && sameSinger(mic.singer, singer)
						? { ...mic, singer: null }
						: mic
			);
			return { kind: 'state', state: { ...state, mics } };
		}
		case 'swapMics': {
			const a = state.mics.find((mic) => mic.id === message.a);
			const b = state.mics.find((mic) => mic.id === message.b);
			if (!a || !b || a === b) return { kind: 'error', reason: 'no-such-mic' };
			const mics = state.mics.map((mic) =>
				mic === a ? { ...mic, singer: b.singer } : mic === b ? { ...mic, singer: a.singer } : mic
			);
			return { kind: 'state', state: { ...state, mics } };
		}
		case 'setMicDelay': {
			if (!state.mics.some((mic) => mic.id === message.micId)) return { kind: 'error', reason: 'no-such-mic' };
			const mics = state.mics.map((mic) => (mic.id === message.micId ? { ...mic, delay: message.delay } : mic));
			return { kind: 'state', state: { ...state, mics } };
		}
		case 'scoring': {
			const scoring = { ...state.scoring, ...message.scoring };
			// Turning phone mics off takes the phones out of the room's mics.
			const mics = scoring.phoneMics ? state.mics : state.mics.filter((mic) => mic.kind !== 'phone');
			return { kind: 'state', state: { ...state, scoring, mics } };
		}
		case 'micOn': {
			// A guest's phone becomes a scoring mic for the guest, keeping a delay it measured before.
			if (!context.deviceId) return { kind: 'error', reason: 'no-device-id' };
			if (!state.scoring.phoneMics) return { kind: 'error', reason: 'phone-mics-off' };
			const singer = normalizeName(context.sender ?? '');
			if (!singer) return { kind: 'error', reason: 'name-first' };
			const id = phoneMicId(context.deviceId);
			let current = state.mics;
			const existing = current.find((mic) => mic.id === id);
			// At the cap, phone mics of guests no longer in the room make way (second app review, finding 24).
			if (!existing && current.filter((mic) => mic.kind === 'phone').length >= MAX_PHONE_MICS && context.present) {
				const here = context.present();
				current = current.filter((mic) => mic.kind !== 'phone' || (mic.singer !== null && here.some((name) => sameSinger(name, mic.singer!))));
			}
			if (!existing && current.filter((mic) => mic.kind === 'phone').length >= MAX_PHONE_MICS)
				return { kind: 'error', reason: 'enough-phone-mics' };
			const mic = { id, label: '', kind: 'phone' as const, singer, deviceId: context.deviceId, delay: existing?.delay ?? null };
			// One mic per singer: their phone takes over from any other mic they had.
			const others = current.map((m) => (m.id !== id && m.singer !== null && sameSinger(m.singer, singer) ? { ...m, singer: null } : m));
			const mics = existing ? others.map((m) => (m.id === id ? mic : m)) : [...others, mic];
			return { kind: 'state', state: { ...state, mics } };
		}
		case 'micOff': {
			if (!context.deviceId) return { kind: 'error', reason: 'no-device-id' };
			const id = phoneMicId(context.deviceId);
			return { kind: 'state', state: { ...state, mics: state.mics.filter((mic) => mic.id !== id) } };
		}
		case 'react':
		case 'talk':
			return { kind: 'broadcast-only' };
		case 'pitchFrames':
		case 'delayHeard':
		case 'checkDelay':
		case 'ping':
			// Handled by the hub with the room's live scoring (hub.ts); they never change state here.
			return { kind: 'broadcast-only' };
		case 'stageDelay':
			// Kept only when it changed, so a Soundstage repeating itself sends nothing to the screens.
			return message.seconds === state.stageDelay ? { kind: 'broadcast-only' } : { kind: 'state', state: { ...state, stageDelay: message.seconds } };
		case 'closeRoom':
			// Closing every socket and deleting the room are the room's part (relay/src/room.ts).
			return { kind: 'broadcast-only' };
		case 'removeGuest': {
			// Closing the phone's sockets and the block list are the room's part (relay/src/room.ts).
			// The guest's phone mic goes too, so it neither keeps a slot nor the singer's name (finding 24).
			const kept = message.dropSongs ? dropPhoneSongs(state, message.deviceId) : state;
			const micId = phoneMicId(message.deviceId);
			return { kind: 'state', state: kept.mics.some((mic) => mic.id === micId) ? { ...kept, mics: kept.mics.filter((mic) => mic.id !== micId) } : kept };
		}
		case 'factSettings':
			return { kind: 'state', state: { ...state, facts: changeFactSettings(state.facts, message.facts) } };
		case 'hideFact':
			return {
				kind: 'state',
				state: { ...state, hiddenFacts: setHidden(state.hiddenFacts, message.factId, message.hidden) }
			};
		case 'sound':
			return { kind: 'state', state: { ...state, sound: changeSound(state.sound, message.sound) } };
		case 'trim':
			return { kind: 'state', state: { ...state, trim: { ...state.trim, ...message.trim } } };
		case 'languages':
			return { kind: 'state', state: { ...state, languages: { ...state.languages, ...message.languages } } };
		case 'setLength': {
			if (state.nowPlaying?.id === message.entryId) {
				if (songSecondsAt(state, context.now) > 0)
					return { kind: 'error', reason: 'song-started' };
				return { kind: 'state', state: withPlan({ ...state, nowPlaying: { ...state.nowPlaying, length: message.length } }, context) };
			}
			if (!state.queue.some((entry) => entry.id === message.entryId))
				return { kind: 'error', reason: 'not-in-queue' };
			const queue = state.queue.map((entry) => (entry.id === message.entryId ? { ...entry, length: message.length } : entry));
			return { kind: 'state', state: { ...state, queue } };
		}
		case 'skip':
			return skipRule(state, role, context);
		case 'endEarly': {
			const entry = state.nowPlaying;
			const playback = state.playback;
			if (!entry || !playback) return { kind: 'error', reason: 'nothing-playing' };
			const map = context.songMap?.(entry.song.id) ?? plainMap(entry.song.duration, []);
			const plan = playback.plan ?? fullPlan(map, state.trim);
			const now = Math.max(0, songSecondsAt(state, context.now));
			const ended = endEarly(map, plan, now, message.mode, state.trim);
			if (planEnd(ended) >= planEnd(plan) || ended.segments.length === 0)
				return { kind: 'error', reason: 'already-ending' };
			const saved = playedLength(plan) - playedLength(ended);
			// What the first early ending cut is kept, so the host can take any ending back (keepPlaying).
			const endsEarly = playback.endsEarly ?? { tail: cutByEnd(plan, planEnd(ended)), ...(plan.fadeOut !== undefined ? { fadeOut: plan.fadeOut } : {}) };
			return { kind: 'state', state: { ...state, playback: { ...playback, plan: ended, endsEarly, lastSkip: { kind: 'end', saved, at: context.now } } } };
		}
		case 'keepPlaying': {
			const playback = state.playback;
			if (!state.nowPlaying || !playback) return { kind: 'error', reason: 'nothing-playing' };
			if (!playback.plan || !playback.endsEarly) return { kind: 'state', state };
			const { endsEarly, lastSkip: _skip, ...rest } = playback;
			return { kind: 'state', state: { ...state, playback: { ...rest, plan: keepPlaying(playback.plan, endsEarly.tail, endsEarly.fadeOut) } } };
		}
		case 'party': {
			const next = withTeams(state, { ...state, party: { ...state.party, ...message.party } }, context);
			// Turning ranking on or off applies or lifts the fairness locks right away.
			return { kind: 'state', state: withMix(next, next.mix, context.now) };
		}
		case 'partyReset':
			return { kind: 'state', state: { ...state, tally: [] } };
		case 'battle':
			return battleRule(state, message, context);
		case 'challenge':
		case 'answerChallenge':
			return challengeRule(state, message, context);
		case 'spin': {
			if (!context.roulette) return { kind: 'error', reason: 'no-songs' };
			const spun = spin(state, { ...context.roulette(), map: context.songMap }, context);
			return typeof spun === 'string' ? { kind: 'error', reason: spun } : { kind: 'state', state: spun };
		}
		case 'pass': {
			const me = normalizeName(context.sender ?? '');
			if (!me) return { kind: 'error', reason: 'name-first' };
			if (!context.roulette) return { kind: 'error', reason: 'no-songs' };
			const passed = passSpin(state, me, context.roulette(), context);
			return typeof passed === 'string' ? { kind: 'error', reason: passed } : { kind: 'state', state: passed };
		}
		case 'volunteer': {
			const me = normalizeName(context.sender ?? '');
			if (!me) return { kind: 'error', reason: 'name-first' };
			const out = volunteer(state, me, message.on);
			return typeof out === 'string' ? { kind: 'error', reason: out } : { kind: 'state', state: out };
		}
		case 'askTwist':
		case 'dropTwist': {
			const me = normalizeName(context.sender ?? '');
			if (!me) return { kind: 'error', reason: 'name-first' };
			if (message.type === 'askTwist' && state.party.twistOften !== 'choice') return { kind: 'error', reason: 'not-allowed' };
			const map = (entry: QueueEntry | undefined) => (entry ? (context.songMap?.(entry.song.id) ?? null) : null);
			const out =
				message.type === 'askTwist'
					? askTwist(state, me, map(state.queue.find((e) => sameSinger(e.singer, me) && !e.battle)), context.random ?? Math.random, context.now)
					: dropTwist(state, me, context.now);
			return typeof out === 'string' ? { kind: 'error', reason: out } : { kind: 'state', state: out };
		}
		case 'teamName':
		case 'teamMove':
		case 'teamShuffle':
		case 'teamRelay':
		case 'joinTeam':
			return teamRule(state, message, context);
		case 'vote': {
			const tally = castVote(state.tally, state.party, message, { deviceId: context.deviceId, name: context.sender }, context.now);
			if (typeof tally === 'string') return { kind: 'error', reason: tally };
			return { kind: 'state', state: { ...state, tally } };
		}
	}
}

/** The host makes a queued song a battle, changes its singers or rules, or ends it. */
function battleRule(state: RoomState, message: Extract<ClientMessage, { type: 'battle' }>, context: MessageContext): Outcome {
	if (!battlesOn(state.party)) return { kind: 'error', reason: 'battles-off' };
	const entry = state.queue.find((item) => item.id === message.entryId);
	if (!entry) return { kind: 'error', reason: 'not-in-queue' };
	let changed: QueueEntry;
	if (message.battle === null) changed = plainEntry(entry);
	else {
		const { singers, ...rules } = message.battle;
		const battle = makeBattle(entry.battle?.id ?? context.newId(), singers, rules);
		if (!battle) return { kind: 'error', reason: 'battle-singers' };
		changed = battleEntry(entry, battle);
	}
	const queue = state.queue.map((item) => (item === entry ? changed : item));
	return { kind: 'state', state: { ...state, queue, challenges: state.challenges.filter((c) => c.entryId !== entry.id) } };
}

/**
 * Challenges between phones: a guest offers their next queued song as a battle; the person named
 * accepts (the song becomes a battle with the host's default rules) or turns it down, and the
 * challenger can call it off. Names are what phones joined with, as for parts (setPart).
 */
function challengeRule(
	state: RoomState,
	message: Extract<ClientMessage, { type: 'challenge' } | { type: 'answerChallenge' }>,
	context: MessageContext
): Outcome {
	if (!battlesOn(state.party)) return { kind: 'error', reason: 'battles-off' };
	const me = normalizeName(context.sender ?? '');
	if (!me) return { kind: 'error', reason: 'name-first' };
	const open = openChallenges(state.challenges, context.now);
	if (message.type === 'challenge') {
		if (!state.party.challenges) return { kind: 'error', reason: 'challenges-off' };
		const to = normalizeName(message.to);
		if (!to || sameSinger(to, me)) return { kind: 'error', reason: 'challenge-self' };
		const entry = state.queue.find((item) => item.id === message.entryId);
		if (!entry) return { kind: 'error', reason: 'not-in-queue' };
		if (!ownsQueued(entry, context) || !sameSinger(entry.singer, me)) return { kind: 'error', reason: 'own-songs-only' };
		if (entry.battle || entry.partners?.length) return { kind: 'error', reason: 'already-battle' };
		// A new challenge on the same song replaces the last one.
		const challenge = { id: context.newId(), entryId: entry.id, from: me, to, at: context.now };
		return { kind: 'state', state: { ...state, challenges: [...open.filter((c) => c.entryId !== entry.id), challenge] } };
	}
	const challenge = open.find((c) => c.id === message.challengeId);
	if (!challenge) return { kind: 'error', reason: 'no-challenge' };
	const answering = sameSinger(challenge.to, me);
	if (!answering && !(sameSinger(challenge.from, me) && !message.accept)) return { kind: 'error', reason: 'not-for-you' };
	const rest = open.filter((c) => c !== challenge);
	if (!message.accept) return { kind: 'state', state: { ...state, challenges: rest } };
	const entry = state.queue.find((item) => item.id === challenge.entryId);
	if (!entry || entry.battle) return { kind: 'state', state: { ...state, challenges: rest } };
	const battle = makeBattle(context.newId(), [entry.singer, challenge.to], defaultRules(state.party));
	if (!battle) return { kind: 'error', reason: 'battle-singers' };
	const queue = state.queue.map((item) => (item === entry ? battleEntry(entry, battle) : item));
	return { kind: 'state', state: { ...state, queue, challenges: rest.filter((c) => c.entryId !== entry.id) } };
}

/**
 * After a change to the party settings: playing Teams, the night's teams follow the team count,
 * and Shuffle evenly deals everyone out when it is picked (or when Teams starts with it). Teams
 * then take turns in the queue.
 */
function withTeams(before: RoomState, state: RoomState, context: MessageContext): RoomState {
	if (!teamsOn(state.party)) return state;
	let teams = fitTeams(state.teams, state.party.teamCount);
	const shuffleNow = state.party.teamJoin === 'shuffle' && (!teamsOn(before.party) || before.party.teamJoin !== 'shuffle');
	if (shuffleNow) teams = shuffleTeams(teams, everyone(state, context), context.random ?? Math.random);
	const teamed = { ...state, teams };
	return { ...teamed, queue: teamTurns(state.queue, teams, lastTeam(teamed)) };
}

/** Everyone here or singing tonight, and everyone on a team: who Shuffle evenly deals out. */
function everyone(state: RoomState, context: MessageContext): string[] {
	const entries = [...(state.nowPlaying ? [state.nowPlaying] : []), ...state.queue, ...state.history];
	return [...(context.present?.() ?? []), ...entries.flatMap(singersOf), ...state.teams.flatMap((team) => team.members)];
}

/** Teams: the host renames, moves, shuffles and makes relay songs; phones join a team. */
function teamRule(
	state: RoomState,
	message: Extract<ClientMessage, { type: 'teamName' | 'teamMove' | 'teamShuffle' | 'teamRelay' | 'joinTeam' }>,
	context: MessageContext
): Outcome {
	if (!teamsOn(state.party)) return { kind: 'error', reason: 'teams-off' };
	const reorder = (teams: RoomState['teams']): Outcome => {
		const next = { ...state, teams };
		return { kind: 'state', state: { ...next, queue: teamTurns(state.queue, teams, lastTeam(next)) } };
	};
	switch (message.type) {
		case 'teamName': {
			if (!state.teams.some((team) => team.id === message.team)) return { kind: 'error', reason: 'no-such-team' };
			const name = normalizeName(message.name).slice(0, MAX_TEAM_NAME);
			return { kind: 'state', state: { ...state, teams: state.teams.map((team) => (team.id === message.team ? { ...team, name } : team)) } };
		}
		case 'teamMove': {
			const name = normalizeName(message.name);
			if (!name) return { kind: 'error', reason: 'needs-singer' };
			const teams = joinTeam(state.teams, name, message.team);
			return typeof teams === 'string' ? { kind: 'error', reason: teams } : reorder(teams);
		}
		case 'teamShuffle':
			return reorder(shuffleTeams(state.teams, everyone(state, context), context.random ?? Math.random));
		case 'teamRelay': {
			const entry = state.queue.find((item) => item.id === message.entryId);
			if (!entry) return { kind: 'error', reason: 'not-in-queue' };
			let changed = plainRelay(entry);
			if (message.on) {
				const team = teamOf(state.teams, entry.singer);
				if (!team) return { kind: 'error', reason: 'no-team' };
				changed = relayEntry(entry, team);
			}
			return { kind: 'state', state: { ...state, queue: state.queue.map((item) => (item === entry ? changed : item)) } };
		}
		case 'joinTeam': {
			const me = normalizeName(context.sender ?? '');
			if (!me) return { kind: 'error', reason: 'name-first' };
			const join = state.party.teamJoin;
			// Picking is for phones only when people pick; otherwise a phone can only ask to be put somewhere.
			if (join === 'host' || (join === 'shuffle' && (message.team || teamOf(state.teams, me)))) return { kind: 'error', reason: 'host-picks-teams' };
			const id = message.team ?? smallestTeam(state.teams);
			if (!id) return { kind: 'error', reason: 'no-such-team' };
			const teams = joinTeam(state.teams, me, id);
			return typeof teams === 'string' ? { kind: 'error', reason: teams } : reorder(teams);
		}
	}
}

/**
 * The host's seek bar and its back and forward 15 s (approved player mockup, 2026-12-04): the
 * song moves to a song time, paused or not, and every screen follows from the new start time. A
 * point the play plan skips is put back (trim.ts seekIn). Never right at the end, which would end
 * the song; during the countdown it starts the song at once from that point.
 */
function seekRule(state: RoomState, message: Extract<ClientMessage, { type: 'seek' }>, context: MessageContext): Outcome {
	const entry = state.nowPlaying;
	const playback = state.playback;
	if (!entry || !playback || playback.held) return { kind: 'error', reason: 'nothing-playing' };
	const duration = context.songMap?.(entry.song.id)?.duration ?? entry.song.duration;
	const from = Math.max(0, songSecondsAt(state, context.now));
	const wanted = message.to ?? from + (message.by ?? 0);
	const t = Math.max(0, Math.min(duration - 1, wanted));
	const { plan, lastSkip: _skip, endsEarly, ...kept } = playback;
	const sought = plan ? seekIn(plan, t, duration) : { plan: undefined, played: t };
	// A point past an early ending plays the song on (seekIn), so the ending is no longer set.
	const rest = endsEarly && plan && sought.plan && planEnd(sought.plan) === planEnd(plan) ? { ...kept, endsEarly } : kept;
	const at = playback.pausedAt ?? context.now;
	const startedAt = at - (sought.played * 1000) / (playback.rate ?? 1);
	return { kind: 'state', state: { ...state, playback: { ...rest, ...(sought.plan ? { plan: sought.plan } : {}), startedAt } } };
}

/** Skip intro or Skip break, from the host or (when allowed) the singers' own phones. */
function skipRule(state: RoomState, role: Role, context: MessageContext): Outcome {
	const entry = state.nowPlaying;
	const playback = state.playback;
	if (!entry || !playback) return { kind: 'error', reason: 'nothing-playing' };
	if (role === 'guest') {
		if (!state.trim.phoneSkips) return { kind: 'error', reason: 'host-skips-only' };
		const sender = normalizeName(context.sender ?? '');
		if (!sender || !singersOf(entry).some((name) => sameSinger(name, sender)))
			return { kind: 'error', reason: 'singers-skip-only' };
	}
	if (playback.pausedAt !== null) return { kind: 'error', reason: 'resume-first' };
	const map = context.songMap?.(entry.song.id) ?? null;
	if (!map) return { kind: 'error', reason: 'not-ready-to-skip' };
	const now = Math.max(0, songSecondsAt(state, context.now));
	const gap = gapAt(map, now, state.trim.longGap);
	if (gap?.kind === 'intro' && state.trim.intro === 'off') return { kind: 'error', reason: 'intro-skips-off' };
	if (gap?.kind === 'break' && state.trim.breaks === 'off') return { kind: 'error', reason: 'break-skips-off' };
	const plan = playback.plan ?? fullPlan(map, state.trim);
	const result = skip(map, plan, now, state.trim);
	if (!result) return { kind: 'error', reason: 'nothing-to-skip' };
	const saved = playedLength(plan) - playedLength(result.plan);
	return {
		kind: 'state',
		state: { ...state, playback: { ...playback, plan: result.plan, lastSkip: { kind: result.kind, saved, at: context.now } } }
	};
}

/** Phone mics in a room at once: plenty for a party, and it keeps the update traffic small. */
export const MAX_PHONE_MICS = 8;

/** A guest phone's mic id, from the phone's device id. */
export function phoneMicId(deviceId: string): string {
	return `phone-${deviceId.slice(0, 24)}`;
}

/** Adds a finished song's score to the room, newest first. */
export function withScore(state: RoomState, score: SongScore | null): RoomState {
	return score ? { ...state, scores: [score, ...state.scores].slice(0, MAX_SCORES) } : state;
}

/**
 * The room with a new mix: key and tempo kept within what the host allows (key-tempo.ts), and the
 * tempo applied to the song playing now, which carries on from the same point. The mix stays the
 * host's own; while the song is a contest, the fairness locks decide what plays (party/locks.ts:
 * tempo 1.00x, lead vocals 0), and the host's levels are heard again when the contest ends.
 */
function withMix(state: RoomState, mix: MixSettings, now: number): RoomState {
	const next = { ...state, mix: { ...mix, key: allowedKey(mix.key), tempo: allowedRate(mix.tempo) } };
	const playback = state.playback ? changeRate(state.playback, playedRate(next), now) : null;
	return { ...next, playback };
}

/** A phone owns an entry it queued (queue.ts ownsEntry). */
function ownsQueued(entry: QueueEntry, context: MessageContext): boolean {
	return ownsEntry(entry, { name: context.sender, deviceId: context.deviceId });
}
