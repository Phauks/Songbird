import type { LiveScoring } from '../singing/live-score.ts';
import { ALLOWED, parseClientMessage, type ClientMessage, type Role, type ServerMessage } from './protocol.ts';
import { songSecondsAt, type QueueEntry, type RoomState } from './queue.ts';
import type { FairInput } from '../party/fair-score.ts';
import { recordSong } from '../party/tally.ts';
import { followUp } from '../party/battle.ts';
import { autoSpin, type SpinInput } from '../party/roulette.ts';
import { entryTeam } from '../party/teams.ts';
import { drawTwist } from '../party/twists.ts';
import { partyOn, teamsOn } from '../party/settings.ts';
import { readOutputId } from '../screens/outputs.ts';
import type { SongMap } from '../playback/trim.ts';
import { applyMessage, withScore } from './room.ts';
import { PROTOCOL_VERSION } from '../updates/version.ts';

/** Who is on a socket, kept by the room. */
export interface Peer {
	role: Role;
	/** The guest's name, sent when they join. */
	name?: string;
	/** A random id the phone keeps, so it can remove the songs it queued. */
	deviceId?: string;
	/** A Soundstage's or host screen's sound output id (screens/outputs.ts OUTPUT_ID), for its sound switch. */
	output?: string;
}

/** What the room knows about a song as it ends, for the party tally (party/tally.ts). */
export interface PartyFacts {
	/** Cheers sent during the song. */
	cheers: (entryId: string) => number;
	/** What the song-fair score needs, or null when nothing is known. */
	fair: (entry: QueueEntry) => FairInput | null;
}

export interface HubResult {
	/** The new state to save and send to everyone, when it changed. */
	state?: RoomState;
	/** Messages for every socket in the room. */
	broadcast: ServerMessage[];
	/** A message for the sender only. */
	reply?: ServerMessage;
}

/**
 * The one place a room handles a socket message. The room object (relay/src/room.ts) only
 * stores the state and sends what this returns.
 */
export function handleSocketText(
	state: RoomState,
	text: string,
	peer: Peer,
	context: {
		now: number;
		newId: () => string;
		listeners: number;
		scoring?: LiveScoring;
		songMap?: (songId: string) => SongMap | null;
		party?: PartyFacts;
		/** What a Roulette spin picks from (party/roulette.ts). */
		roulette?: () => SpinInput;
		/** Names of the phones in the room now, and a random source (Teams, Shuffle evenly). */
		present?: () => string[];
		random?: () => number;
	}
): HubResult {
	const message = parseClientMessage(text);
	if (!message) return { broadcast: [], reply: { type: 'error', reason: 'not-understood' } };
	if (!ALLOWED[peer.role].includes(message.type))
		return { broadcast: [], reply: { type: 'error', reason: 'not-allowed' } };
	const mic = micMessage(state, message, peer, context);
	if (mic) return mic;
	// A song that ends is scored before it goes to history, so the stage can show the score.
	if ((message.type === 'next' || message.type === 'stop') && state.nowPlaying) {
		const ended = state.nowPlaying;
		const score = context.scoring ? context.scoring.finish(ended, context.now, songSecondsAt(state, context.now)) : null;
		state = withScore(state, score);
		// With any game or extra on, the song joins the room's tally for the leaderboard, votes and awards.
		if (partyOn(state.party)) {
			const team = teamsOn(state.party) ? entryTeam(state.teams, ended) : null;
			const extras = { cheers: context.party?.cheers(ended.id) ?? 0, fair: context.party?.fair(ended) ?? null, team };
			state = { ...state, tally: recordSong(state.tally, state.party, ended, score, extras, context.now) };
			// A battle's next turn or round goes to the front of the queue, so it comes straight after.
			const next = followUp(state.tally, ended, context.newId);
			if (next) state = { ...state, queue: [next, ...state.queue] };
		}
	}
	// Roulette set to spin by itself puts its spin first before the next song starts.
	if (message.type === 'next' && context.roulette && !state.queue[0]?.battle) state = autoSpin(state, { ...context.roulette(), map: context.songMap }, context);
	// Twists set to come up by themselves may put one on the song about to start.
	if (message.type === 'next' && state.queue[0]) {
		const map = context.songMap?.(state.queue[0].song.id) ?? null;
		state = drawTwist(state, map, context.random ?? Math.random, context.now);
	}
	const outcome = applyMessage(state, message, peer.role, {
		now: context.now,
		newId: context.newId,
		sender: peer.name,
		deviceId: peer.deviceId,
		songMap: context.songMap,
		roulette: context.roulette,
		present: context.present,
		random: context.random
	});
	switch (outcome.kind) {
		case 'error':
			return { broadcast: [], reply: { type: 'error', reason: outcome.reason } };
		case 'broadcast-only':
			if (message.type === 'react') return { broadcast: [{ type: 'reaction', reaction: message.reaction, from: message.from }] };
			if (message.type === 'talk') return { broadcast: [{ type: 'talk', on: message.on }] };
			return { broadcast: [] };
		case 'state':
			return {
				state: outcome.state,
				broadcast: [{ type: 'state', state: outcome.state, listeners: context.listeners, serverTime: context.now }]
			};
	}
}

/**
 * Mic messages: pitch readings, delay checks and clock pings. A phone may only speak for its own
 * phone mic; the host's screens for any mic. Returns null for every other message.
 */
function micMessage(
	state: RoomState,
	message: ClientMessage,
	peer: Peer,
	context: { now: number; listeners: number; scoring?: LiveScoring }
): HubResult | null {
	if (message.type === 'ping') return { broadcast: [], reply: { type: 'pong', sent: message.sent, server: context.now } };
	if (message.type !== 'pitchFrames' && message.type !== 'delayHeard' && message.type !== 'checkDelay') return null;
	const mic = state.mics.find((m) => m.id === message.micId);
	if (!mic) return { broadcast: [], reply: { type: 'error', reason: 'no-such-mic' } };
	if (peer.role === 'guest' && (mic.kind !== 'phone' || !peer.deviceId || mic.deviceId !== peer.deviceId))
		return { broadcast: [], reply: { type: 'error', reason: 'not-your-mic' } };
	const scoring = context.scoring;
	if (!scoring) return { broadcast: [] };
	switch (message.type) {
		case 'pitchFrames':
			scoring.frames(state, message);
			return { broadcast: [] };
		case 'checkDelay':
			return { broadcast: [scoring.planCheck(mic.id, context.now)] };
		case 'delayHeard': {
			const result = scoring.heard(message, context.now);
			if (!result) return { broadcast: [], reply: { type: 'error', reason: 'delay-timeout' } };
			if (result.delay === null)
				return {
					broadcast: [],
					reply: { type: 'error', reason: 'delay-heard', heard: result.heard }
				};
			const delay = Math.round(result.delay * 1000) / 1000;
			const next = { ...state, mics: state.mics.map((m) => (m.id === mic.id ? { ...m, delay } : m)) };
			return { state: next, broadcast: [{ type: 'state', state: next, listeners: context.listeners, serverTime: context.now }] };
		}
	}
}

export type Admission = { peer: Peer } | { reject: 'reload' | 'role' | 'host-key' | 'device' };

/**
 * Decides who a new socket is, from its URL: `?v=1&role=guest&name=Ana&device=…`.
 * The stage and admin screens need the host key, which the host's browser keeps after starting
 * the room; a screen added by its code may open the Soundstage with its own key (`stageKey`);
 * anyone else is a guest. A screen built for another protocol version is told to reload. `hostKey` is the key itself, or a check for rooms that keep only a hash of it (the
 * relay, relay/src/room.ts).
 */
export function admit(url: URL, hostKey: string | ((given: string) => boolean), stageKey: (given: string) => boolean = () => false): Admission {
	if (url.searchParams.get('v') !== String(PROTOCOL_VERSION)) return { reject: 'reload' };
	const role = url.searchParams.get('role');
	if (role !== 'stage' && role !== 'admin' && role !== 'guest') return { reject: 'role' };
	const given = url.searchParams.get('key') ?? '';
	const isHost = typeof hostKey === 'function' ? hostKey(given) : isHostKey(given, hostKey);
	// A screen added by its code (src/lib/core/screens/screens.ts) has a key that opens the Soundstage only.
	const isStage = role === 'stage' && !isHost && given.length > 0 && stageKey(given);
	if (role !== 'guest' && !isHost && !isStage) return { reject: 'host-key' };
	const name = url.searchParams.get('name')?.slice(0, 48) || undefined;
	const device = url.searchParams.get('device');
	const deviceId = device && /^[A-Za-z0-9_-]{8,64}$/.test(device) ? device : undefined;
	// A guest without an id could queue and cheer but never be seen, removed or blocked by the host
	// (second app review, finding 25); the guest page always sends one (deviceId in room.svelte.ts).
	if (role === 'guest' && !deviceId) return { reject: 'device' };
	const output = role === 'guest' ? null : readOutputId(url.searchParams.get('out'));
	return { peer: { role, name, deviceId, ...(output ? { output } : {}) } };
}

/** True when `given` is the host key. Compares in time that does not depend on where they differ. */
export function isHostKey(given: string, expected: string): boolean {
	if (!expected || given.length !== expected.length) return false;
	let difference = 0;
	for (let i = 0; i < given.length; i++) difference |= given.charCodeAt(i) ^ expected.charCodeAt(i);
	return difference === 0;
}
