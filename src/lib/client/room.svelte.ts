import type { PhoneInfo } from '#lib/core/room/phones.ts';
import type { SoundReportMessage } from '#lib/core/sound/sound-report.ts';
import { reportFrames } from '#lib/client/frame-report.ts';
import { m } from '#lib/paraglide/messages.js';
import { applyLibraryUpdate, type LibraryMessage, type LibraryView } from '#lib/core/songs/library.ts';
import type { SuggestAdminView, SuggestMessage, SuggestionsView } from '#lib/core/suggest/messages.ts';
import type { ClientMessage, Reaction, Role, ServerMessage } from '#lib/core/room/protocol.ts';
import type { Problem } from '#lib/core/errors/problems.ts';
import type { TracePoint } from '#lib/core/singing/lane.ts';
import type { LiveScore } from '#lib/core/singing/live-score.ts';
import type { DelayCheckMessage } from '#lib/core/singing/mic-protocol.ts';
import { clockOffset, type ClockSample } from '#lib/core/singing/mic-sync.ts';
import { elapsedSeconds, playSeconds, songSecondsAt, type RoomState } from '#lib/core/room/queue.ts';
import type { SongPrep } from '#lib/core/prep/prep.ts';
import { pausePlayback, resumePlayback, TAP_ANSWER_MS, tapShown } from '#lib/core/playback/pause.ts';
import { PROTOCOL_VERSION } from '#lib/core/updates/version.ts';
import { roomErrorWords } from '#lib/client/words.ts';
import { TALK } from '#lib/core/sound/talk-over.ts';
import { fromShowPage, SHOW_PATH } from '#lib/core/screens/screens.ts';
import { readOutputId } from '#lib/core/screens/outputs.ts';

export interface FloatingReaction {
	id: number;
	reaction: Reaction;
	from: string;
	left: number;
}

/** What a screen keeps of one singer's live score: the latest numbers, their line, note colours. */
export interface SingerLive {
	score: Omit<LiveScore, 'frames' | 'notes'>;
	/** The singer's pitch readings, last 12 seconds. */
	trace: TracePoint[];
	/** In-tune share by note index. */
	shares: Map<number, number>;
	/** Latest reading: was it in tune (null between notes or silent). */
	hit: boolean | null;
	midi: number | null;
}

/** Seconds of the singer's line kept for drawing. */
const TRACE_SECONDS = 12;
/**
 * How often a screen checks its connection, and how long it waits for the answer, in ms: our own
 * choice. The room answers 'ping' with 'pong' without waking and with no billed duration
 * (setWebSocketAutoResponse, https://developers.cloudflare.com/durable-objects/platform/pricing/);
 * as an incoming message it counts at most 1/20 of a request, so 6 an hour for each screen.
 */
const KEEP_ALIVE_MS = 30_000;
const KEEP_ALIVE_ANSWER_MS = 10_000;

export interface ConnectionOptions {
	name?: string;
	deviceId?: string;
	/** The host key, for the stage and admin screens. */
	hostKey?: string;
	/** This tab's sound output id (`outputId`), for a Soundstage or host screen. */
	output?: string;
}

/**
 * A live connection to this page's room in the Songbird relay. Reconnects by itself and reloads
 * the page when the room runs a newer protocol.
 */
export class RoomConnection {
	state = $state<RoomState | null>(null);
	listeners = $state(0);
	connected = $state(false);
	error = $state<string | null>(null);
	reactions = $state<FloatingReaction[]>([]);
	/** Liked songs and history, kept in the host's object from room to room. */
	library = $state<LibraryView | null>(null);
	/** How each song is getting ready, by song id (src/lib/core/prep/prep.ts). */
	prep = $state<Record<string, SongPrep>>({});
	/** Ticks every quarter second while a song plays, so timers on screen move. */
	now = $state(Date.now());
	/** Live scores for the song on stage, by mic id. */
	live = $state<{ entryId: string; mics: Record<string, SingerLive> } | null>(null);
	/** Round trip of the best clock ping, in ms; null before any. */
	roundTrip = $state<number | null>(null);
	/** The room's problems this screen may see (src/lib/core/errors/problems.ts), newest first. */
	problems = $state<Problem[]>([]);
	/** Set once the room has answered at least once, so a later drop reads as "reconnecting". */
	everConnected = $state(false);
	/** This phone's song suggestions, once asked for (relay/src/suggestions.ts). */
	suggestions = $state<SuggestionsView | null>(null);
	/** Which suggestion lists the host has on. */
	suggestOn = $state<{ fits: boolean; taste: boolean; rangeCheck: boolean } | null>(null);
	/** The admin page's Suggestions view. */
	suggestAdmin = $state<SuggestAdminView | null>(null);
	/** The phones in the room, for the host's screens (src/lib/core/room/phones.ts). */
	phones = $state<PhoneInfo[]>([]);
	/** Set when the host took this phone out of the room; it does not reconnect by itself. */
	removed = $state<{ blocked: boolean } | null>(null);
	/** Until when (the room clock, like `now`, in ms) someone talks into the Lower music for speech mic (talk-over.ts). */
	talkUntil = $state(0);
	/**
	 * Set when this screen can't be in the room: the host key was refused, or there is no room
	 * (closed for the night, or this browser lost its room cookie). It stops trying; the page
	 * sends the person to the room-code page (`leaveRoom`).
	 */
	lost = $state<'host-key' | 'no-room' | null>(null);
	/** Whether this Soundstage or host screen plays the song (screens/outputs.ts); null until the room says. */
	sound = $state<boolean | null>(null);

	#socket: WebSocket | null = null;
	#retry = 0;
	#retryTimer: ReturnType<typeof setTimeout> | null = null;
	#closed = false;
	#reactionId = 0;
	#clockOffset = 0;
	#ticker: ReturnType<typeof setInterval> | null = null;
	#keepAlive: ReturnType<typeof setInterval> | null = null;
	/** When this screen last heard from the room, in device ms. */
	#heardAt = 0;
	#errorTimer: ReturnType<typeof setTimeout> | null = null;
	#pings: ClockSample[] = [];
	#delayChecks = new Set<(check: DelayCheckMessage) => void>();
	#stopFrameReports: (() => void) | null = null;

	constructor(
		readonly role: Role,
		readonly options: ConnectionOptions = {}
	) {}

	connect(): void {
		this.#closed = false;
		const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
		const params = new URLSearchParams({ v: String(PROTOCOL_VERSION), role: this.role });
		if (this.options.name) params.set('name', this.options.name);
		if (this.options.deviceId) params.set('device', this.options.deviceId);
		if (this.options.hostKey) params.set('key', this.options.hostKey);
		if (this.options.output) params.set('out', this.options.output);
		const socket = new WebSocket(`${protocol}//${location.host}/api/socket?${params}`);
		this.#socket = socket;
		socket.onopen = () => {
			this.connected = true;
			this.everConnected = true;
			this.#retry = 0;
			this.syncClock();
			// This screen's frame report, for the room's log (client/frame-report.ts).
			this.#stopFrameReports ??= reportFrames((message) => {
				if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
			});
		};
		socket.onmessage = (event) => {
			this.#heardAt = Date.now();
			// The room answers a keep-alive itself, without waking (relay/src/room.ts).
			if (event.data === 'pong') return;
			this.#receive(JSON.parse(event.data) as ServerMessage);
		};
		this.#heardAt = Date.now();
		this.#keepAlive ??= setInterval(() => this.#checkAlive(), KEEP_ALIVE_MS);
		socket.onclose = (event) => this.#dropped(socket, event.code);
		this.#ticker ??= setInterval(() => (this.now = Date.now() + this.#clockOffset), 250);
	}

	/**
	 * A connection that died without a word (a phone that slept, a network that changed) still
	 * looks open: every KEEP_ALIVE_MS the screen says something, and a socket that heard nothing
	 * back since the last time is let go and opened again.
	 */
	#checkAlive(): void {
		const socket = this.#socket;
		if (this.#closed || !socket || socket.readyState !== WebSocket.OPEN) return;
		if (Date.now() - this.#heardAt > KEEP_ALIVE_MS + KEEP_ALIVE_ANSWER_MS) {
			socket.onclose = null;
			socket.onmessage = null;
			socket.close();
			this.#dropped(socket, 1006);
			return;
		}
		socket.send('ping');
	}

	#dropped(socket: WebSocket, code: number): void {
		if (this.#socket !== socket) return;
		this.connected = false;
		if (this.#closed || code === 4001) return;
		void this.#checkRoom();
		// Back off up to 10 seconds, so a phone that slept or a restarted app rejoins by itself.
		const delay = Math.min(10_000, 500 * 2 ** this.#retry++);
		this.#retryTimer = setTimeout(() => {
			this.#retryTimer = null;
			if (!this.#closed) this.connect();
		}, delay);
	}

	/**
	 * After a drop, asks whether the room is still there: the relay answers a plain request for the
	 * socket with 404 only when this browser has no open room (relay/src/index.ts), and the room
	 * server with 426.
	 */
	async #checkRoom(): Promise<void> {
		try {
			const response = await fetch('/api/socket', { cache: 'no-store' });
			if (response.status !== 404 || this.#closed) return;
			this.lost = 'no-room';
			this.close();
		} catch {
			// Offline: keep trying.
		}
	}

	/** "Try again": connects now instead of waiting for the next try. */
	retryNow(): void {
		this.removed = null;
		if (this.#closed || this.#socket?.readyState === WebSocket.OPEN || this.#socket?.readyState === WebSocket.CONNECTING) return;
		if (this.#retryTimer) clearTimeout(this.#retryTimer);
		this.#retryTimer = null;
		this.#retry = 0;
		this.connect();
	}

	send(message: ClientMessage | LibraryMessage | SuggestMessage | SoundReportMessage): void {
		if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
		else this.#showError(m.phone_reconnecting());
	}

	/**
	 * Pause or play from this device: its own song stops or starts now, and the room is told the
	 * moment of the tap, so both hold the same song point (playback/pause.ts).
	 */
	playOrPause(type: 'pause' | 'resume'): void {
		const state = this.state;
		const at = this.serverNow();
		const playback = state && (type === 'pause' ? pausePlayback(state.playback, at) : resumePlayback(state.playback, at));
		this.send({ type, at });
		if (!state || !playback || this.#socket?.readyState !== WebSocket.OPEN) return;
		this.state = { ...state, playback };
		this.#tap = { entryId: state.nowPlaying?.id ?? null, paused: type === 'pause', until: Date.now() + TAP_ANSWER_MS };
	}

	/** A pause or play tapped here that the room's state does not show yet. */
	#tap: { entryId: string | null; paused: boolean; until: number } | null = null;
	/** The last state as the room sent it, to go back to when the room refuses a tap. */
	#roomState: RoomState | null = null;

	/** The room's state, keeping this device's tap until the room shows it (playback/pause.ts tapShown). */
	#withTap(next: RoomState): RoomState {
		const tap = this.#tap;
		if (!tap) return next;
		const waiting = Date.now() < tap.until && (next.nowPlaying?.id ?? null) === tap.entryId && !tapShown(next.playback, tap.paused);
		if (!waiting || !this.state) {
			this.#tap = null;
			return next;
		}
		return { ...next, playback: this.state.playback };
	}

	close(): void {
		this.#closed = true;
		if (this.#retryTimer) clearTimeout(this.#retryTimer);
		this.#retryTimer = null;
		this.#socket?.close();
		if (this.#ticker) clearInterval(this.#ticker);
		this.#ticker = null;
		if (this.#keepAlive) clearInterval(this.#keepAlive);
		this.#keepAlive = null;
		this.#stopFrameReports?.();
		this.#stopFrameReports = null;
	}

	/** The server's clock now, in ms. */
	serverNow(): number {
		return Date.now() + this.#clockOffset;
	}

	/** Server ms for a time on this device's Date.now() clock. */
	toServer(deviceMs: number): number {
		return deviceMs + this.#clockOffset;
	}

	/**
	 * Measures this device's clock against the server's with a few pings, keeping the quickest
	 * (mic-sync.ts clockOffset). Mics need it to put readings on the song's timeline.
	 */
	syncClock(count = 6): void {
		this.#pings = [];
		for (let i = 0; i < count; i++) setTimeout(() => this.send({ type: 'ping', sent: Date.now() }), i * 150);
	}

	/** Calls `listener` for every delay check the room starts; returns a function that stops it. */
	onDelayCheck(listener: (check: DelayCheckMessage) => void): () => void {
		this.#delayChecks.add(listener);
		return () => this.#delayChecks.delete(listener);
	}

	/** Seconds played of the current song, on the server's clock. */
	get elapsed(): number {
		return this.state ? elapsedSeconds(this.state, this.now) : 0;
	}

	/** Where in the song it is (original song time, so skips need no re-timing); negative before it starts. */
	get songTime(): number {
		return this.state ? songSecondsAt(this.state, this.now) : 0;
	}

	/** How long the current song plays, after any skips and trims. */
	get playLength(): number {
		return this.state ? playSeconds(this.state) : 0;
	}

	#showError(message: string): void {
		this.error = message;
		if (this.#errorTimer) clearTimeout(this.#errorTimer);
		this.#errorTimer = setTimeout(() => (this.error = null), 4000);
	}

	#receive(message: ServerMessage): void {
		switch (message.type) {
			case 'state':
				// The room took the host key: now it is this browser's to keep (keepHostKey).
				if (this.options.hostKey && this.#roomState === null) keepHostKey(this.options.hostKey);
				this.#roomState = message.state;
				this.state = this.#withTap(message.state);
				this.listeners = message.listeners;
				// Until a ping has measured the clock, the state's time is a fair first guess.
				if (this.roundTrip === null) this.#clockOffset = message.serverTime - Date.now();
				this.now = this.serverNow();
				if (this.live && this.live.entryId !== message.state.nowPlaying?.id) this.live = null;
				break;
			case 'pong': {
				this.#pings.push({ sent: message.sent / 1000, server: message.server / 1000, received: Date.now() / 1000 });
				const best = clockOffset(this.#pings);
				if (best) {
					this.#clockOffset = best.offset * 1000;
					this.roundTrip = best.roundTrip * 1000;
				}
				break;
			}
			case 'score':
				this.#takeScore(message.entryId, message.scores);
				break;
			case 'delayCheck':
				for (const listener of this.#delayChecks) listener(message);
				break;
			case 'library':
				this.library = message.library;
				break;
			case 'libraryUpdate':
				if (this.library) this.library = applyLibraryUpdate(this.library, message.update);
				break;
			case 'suggestions':
				this.suggestions = message.view;
				break;
			case 'suggestOn':
				this.suggestOn = { fits: message.fits, taste: message.taste, rangeCheck: message.rangeCheck };
				break;
			case 'suggestAdmin':
				this.suggestAdmin = message.view;
				break;
			case 'prep':
				this.prep = Object.fromEntries(message.songs.map((song) => [song.songId, song]));
				break;
			case 'error':
				if (message.reason === 'host-key') this.lost = 'host-key';
				if (this.#tap) {
					this.#tap = null;
					this.state = this.#roomState;
				}
				this.#showError(roomErrorWords(message));
				break;
			case 'problems':
				this.problems = message.problems;
				break;
			case 'reload':
				reloadOnce();
				break;
			case 'phones':
				this.phones = message.phones;
				break;
			case 'removed':
				this.removed = { blocked: message.blocked };
				break;
			case 'talk':
				this.talkUntil = message.on ? this.serverNow() + TALK.staleMs : 0;
				break;
			case 'output':
				this.sound = message.sound;
				break;
			case 'reaction': {
				const id = ++this.#reactionId;
				this.reactions = [
					...this.reactions.slice(-20),
					{ id, reaction: message.reaction, from: message.from, left: 10 + Math.random() * 80 }
				];
				setTimeout(() => (this.reactions = this.reactions.filter((item) => item.id !== id)), 3500);
				break;
			}
		}
	}

	#takeScore(entryId: string, scores: LiveScore[]): void {
		const live = this.live?.entryId === entryId ? this.live : { entryId, mics: {} };
		const mics = { ...live.mics };
		for (const { frames, notes, ...score } of scores) {
			const before = mics[score.micId];
			const keep = before && before.score.singer === score.singer;
			const trace = keep ? [...before.trace] : [];
			const shares = keep ? new Map(before.shares) : new Map<number, number>();
			let hit: boolean | null = keep ? before.hit : null;
			let midi: number | null = keep ? before.midi : null;
			for (let i = 0; i + 2 < frames.length; i += 3) {
				midi = frames[i + 1] === 0 ? null : frames[i + 1] / 100;
				hit = frames[i + 2] === -1 ? null : frames[i + 2] === 1;
				trace.push({ t: frames[i], midi });
			}
			const last = trace.length ? trace[trace.length - 1].t : 0;
			const from = trace.findIndex((p) => p.t >= last - TRACE_SECONDS);
			for (const [index, share] of notes) shares.set(index, share);
			mics[score.micId] = { score, trace: from > 0 ? trace.slice(from) : trace, shares, hit, midi };
		}
		this.live = { entryId, mics };
	}
}

/**
 * Takes a host screen or Soundstage that can't be in a room to the room-code page, where the
 * person can join a room or start a new one (Trevor, 2026-12-04: "i deleted cookies and ended up
 * at /admin with no flow out").
 */
const SHOWN_BY_CODE = 'songbird:screen';

/**
 * Call before `hostKey()`: a Soundstage the /show page opened (src/lib/core/screens/screens.ts)
 * goes back there when its room ends, to show a code again.
 */
export function rememberShowPage(): void {
	if (fromShowPage(location.hash)) write(() => sessionStorage, SHOWN_BY_CODE, '1');
}

export async function leaveRoom(): Promise<void> {
	location.replace(read(() => sessionStorage, SHOWN_BY_CODE) === '1' ? SHOW_PATH : '/host');
}

/** Reloads to get the new build, but not in a loop if the server keeps refusing. */
export function reloadOnce(): void {
	const key = 'songbird:reloaded';
	try {
		const last = Number(sessionStorage.getItem(key) ?? 0);
		if (Date.now() - last < 30_000) return;
		sessionStorage.setItem(key, String(Date.now()));
	} catch {
		// Storage blocked: reload anyway.
	}
	location.reload();
}

function read(storage: () => Storage, key: string): string {
	try {
		return storage().getItem(key) ?? '';
	} catch {
		return '';
	}
}

function write(storage: () => Storage, key: string, value: string): void {
	try {
		storage().setItem(key, value);
	} catch {
		// Private browsing or blocked storage: the value lasts for this visit only.
	}
}

/** The guest's name, remembered on this phone. */
export function savedName(): string {
	return read(() => localStorage, 'songbird:name');
}

export function saveName(name: string): void {
	write(() => localStorage, 'songbird:name', name);
}

/**
 * This tab's sound output id (src/lib/core/screens/outputs.ts): random, kept for the tab, so a
 * reload keeps the host's sound choice. Host screens and Soundstages keep separate ids, since a
 * browser may copy a tab's storage into one it opens.
 */
export function outputId(role: 'admin' | 'stage'): string {
	const key = `songbird:output:${role}`;
	let id = read(() => sessionStorage, key);
	if (!readOutputId(id)) {
		const bytes = crypto.getRandomValues(new Uint8Array(12));
		id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
		write(() => sessionStorage, key, id);
	}
	return id;
}

/** A random id for this phone, so it can remove the songs it queued. */
export function deviceId(): string {
	let id = read(() => localStorage, 'songbird:device');
	if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
		const bytes = crypto.getRandomValues(new Uint8Array(12));
		id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
		write(() => localStorage, 'songbird:device', id);
	}
	return id;
}

/**
 * The host key from the address (`#key=…`), where the relay puts it when a night starts, taken out
 * of the address bar so it is not shown or shared; else the one this browser kept. A key from the
 * address is kept only once the room takes it (keepHostKey), so a link with a wrong key cannot
 * replace a good one (second app review, finding 29).
 */
export function hostKey(): string {
	const match = /(?:^#|&)key=([A-Za-z0-9_-]+)/.exec(location.hash);
	if (match) {
		history.replaceState(null, '', location.pathname + location.search);
		return match[1];
	}
	return read(() => localStorage, 'songbird:key');
}

/** Keeps a host key the room took, so the host page and stage can be closed and opened again during the room. */
export function keepHostKey(key: string): void {
	write(() => localStorage, 'songbird:key', key);
}

export function formatDuration(seconds: number): string {
	const whole = Math.max(0, Math.floor(seconds));
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** "about 2 min", rounding up so nobody is caught out. */
export function formatWait(seconds: number): string {
	return m.wait_minutes({ minutes: Math.max(1, Math.ceil(seconds / 60)) });
}

/** "2 min", the same wait in the fewest words (the host's queue rows). */
export function formatWaitShort(seconds: number): string {
	return m.wait_short({ minutes: Math.max(1, Math.ceil(seconds / 60)) });
}
