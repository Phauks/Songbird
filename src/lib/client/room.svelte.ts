import type { ClientMessage, Reaction, Role, ServerMessage } from '#lib/core/protocol.ts';
import type { RoomState } from '#lib/core/queue.ts';

export interface FloatingReaction {
	id: number;
	reaction: Reaction;
	from: string;
	left: number;
}

/**
 * A live connection to one room. The same code works against the website (Cloudflare) and a
 * Songbird Box, because both answer at `/api/rooms/<code>/socket` on the page's own host.
 */
export class RoomConnection {
	state = $state<RoomState | null>(null);
	listeners = $state(0);
	connected = $state(false);
	error = $state<string | null>(null);
	reactions = $state<FloatingReaction[]>([]);

	#socket: WebSocket | null = null;
	#retry = 0;
	#closed = false;
	#reactionId = 0;

	constructor(
		readonly code: string,
		readonly role: Role,
		readonly name?: string
	) {}

	connect(): void {
		this.#closed = false;
		const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
		const params = new URLSearchParams({ role: this.role });
		if (this.name) params.set('name', this.name);
		const socket = new WebSocket(`${protocol}//${location.host}/api/rooms/${this.code}/socket?${params}`);
		this.#socket = socket;
		socket.onopen = () => {
			this.connected = true;
			this.#retry = 0;
		};
		socket.onmessage = (event) => this.#receive(JSON.parse(event.data) as ServerMessage);
		socket.onclose = () => {
			this.connected = false;
			if (this.#closed) return;
			// Back off up to 10 seconds, so a phone that slept or a Box that restarted rejoins by itself.
			const delay = Math.min(10_000, 500 * 2 ** this.#retry++);
			setTimeout(() => !this.#closed && this.connect(), delay);
		};
	}

	send(message: ClientMessage): void {
		if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
		else this.error = 'Not connected yet. Trying again.';
	}

	close(): void {
		this.#closed = true;
		this.#socket?.close();
	}

	#receive(message: ServerMessage): void {
		switch (message.type) {
			case 'state':
				this.state = message.state;
				this.listeners = message.listeners;
				this.error = null;
				break;
			case 'error':
				this.error = message.message;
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

/** The guest's name, remembered on this phone. */
export function savedName(): string {
	try {
		return localStorage.getItem('songbird:name') ?? '';
	} catch {
		return '';
	}
}

export function saveName(name: string): void {
	try {
		localStorage.setItem('songbird:name', name);
	} catch {
		// Private browsing: the name lasts for this visit only.
	}
}

export function formatDuration(seconds: number): string {
	const minutes = Math.floor(seconds / 60);
	return `${minutes}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
}
