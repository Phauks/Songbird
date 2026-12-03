import type { ClientMessage, Reaction, Role, ServerMessage } from '#lib/core/protocol.ts';
import type { SongPrep } from '#lib/core/prep.ts';
import { elapsedSeconds, type RoomState } from '#lib/core/queue.ts';
import { PROTOCOL_VERSION } from '#lib/core/version.ts';

export interface FloatingReaction {
	id: number;
	reaction: Reaction;
	from: string;
	left: number;
}

export interface ConnectionOptions {
	name?: string;
	deviceId?: string;
	/** The host key, for the stage and admin screens. */
	hostKey?: string;
}

/**
 * A live connection to the room on the server that served this page (the desktop app, a
 * Songbird Box, or a tunnel to either). Reconnects by itself and reloads the page when the
 * server runs a newer protocol.
 */
export class RoomConnection {
	state = $state<RoomState | null>(null);
	listeners = $state(0);
	connected = $state(false);
	error = $state<string | null>(null);
	reactions = $state<FloatingReaction[]>([]);
	/** How each song is getting ready, by song id (src/lib/core/prep.ts). */
	prep = $state<Record<string, SongPrep>>({});
	/** Ticks every quarter second while a song plays, so timers on screen move. */
	now = $state(Date.now());

	#socket: WebSocket | null = null;
	#retry = 0;
	#closed = false;
	#reactionId = 0;
	#clockOffset = 0;
	#ticker: ReturnType<typeof setInterval> | null = null;
	#errorTimer: ReturnType<typeof setTimeout> | null = null;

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
		const socket = new WebSocket(`${protocol}//${location.host}/api/socket?${params}`);
		this.#socket = socket;
		socket.onopen = () => {
			this.connected = true;
			this.#retry = 0;
		};
		socket.onmessage = (event) => this.#receive(JSON.parse(event.data) as ServerMessage);
		socket.onclose = (event) => {
			this.connected = false;
			if (this.#closed || event.code === 4001) return;
			// Back off up to 10 seconds, so a phone that slept or a restarted app rejoins by itself.
			const delay = Math.min(10_000, 500 * 2 ** this.#retry++);
			setTimeout(() => !this.#closed && this.connect(), delay);
		};
		this.#ticker ??= setInterval(() => (this.now = Date.now() + this.#clockOffset), 250);
	}

	send(message: ClientMessage): void {
		if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
		else this.#showError('Not connected yet. Trying again.');
	}

	close(): void {
		this.#closed = true;
		this.#socket?.close();
		if (this.#ticker) clearInterval(this.#ticker);
		this.#ticker = null;
	}

	/** The server's clock now, in milliseconds (this device's clock plus the measured offset). */
	serverNow(): number {
		return Date.now() + this.#clockOffset;
	}

	/** Seconds into the current song, on the server's clock. */
	get elapsed(): number {
		return this.state ? elapsedSeconds(this.state, this.now) : 0;
	}

	#showError(message: string): void {
		this.error = message;
		if (this.#errorTimer) clearTimeout(this.#errorTimer);
		this.#errorTimer = setTimeout(() => (this.error = null), 4000);
	}

	#receive(message: ServerMessage): void {
		switch (message.type) {
			case 'state':
				this.state = message.state;
				this.listeners = message.listeners;
				this.#clockOffset = message.serverTime - Date.now();
				this.now = message.serverTime;
				break;
			case 'prep':
				this.prep = Object.fromEntries(message.songs.map((song) => [song.songId, song]));
				break;
			case 'error':
				this.#showError(message.message);
				break;
			case 'reload':
				reloadOnce();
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
}

/** Reloads to get the new build, but not in a loop if the server keeps refusing. */
function reloadOnce(): void {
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
 * The host key from the address (`#key=…`), which the desktop app puts on its own windows.
 * It is kept for this window and taken out of the address bar so it is not shown or shared.
 */
export function hostKey(): string {
	const match = /(?:^#|&)key=([A-Za-z0-9_-]+)/.exec(location.hash);
	if (match) {
		write(() => sessionStorage, 'songbird:key', match[1]);
		history.replaceState(null, '', location.pathname + location.search);
		return match[1];
	}
	return read(() => sessionStorage, 'songbird:key');
}

export function formatDuration(seconds: number): string {
	const whole = Math.max(0, Math.floor(seconds));
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** "about 2 min", rounding up so nobody is caught out. */
export function formatWait(seconds: number): string {
	const minutes = Math.ceil(seconds / 60);
	return minutes <= 1 ? 'about 1 min' : `about ${minutes} min`;
}

export function ordinal(n: number): string {
	const tens = n % 100;
	if (tens >= 11 && tens <= 13) return `${n}th`;
	return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th'}`;
}
