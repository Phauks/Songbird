import { MAX_NAME_LENGTH, type RoomState } from './queue.ts';
import type { Song } from './songs.ts';

export type Role = 'stage' | 'admin' | 'guest';

/** The reactions guests can send to the stage. */
export const REACTIONS = ['👏', '🔥', '❤️', '🎉', '🥁', '😂'] as const;
export type Reaction = (typeof REACTIONS)[number];

export type ClientMessage =
	| { type: 'enqueue'; song: Song; singer: string }
	| { type: 'remove'; entryId: string }
	| { type: 'move'; entryId: string; toIndex: number }
	| { type: 'next' }
	| { type: 'stop' }
	| { type: 'react'; reaction: Reaction; from: string };

export type ServerMessage =
	| { type: 'state'; state: RoomState; listeners: number }
	| { type: 'reaction'; reaction: Reaction; from: string }
	| { type: 'error'; message: string };

/** Which messages each role may send. Guests can queue, remove their own songs and react. */
export const ALLOWED: Record<Role, readonly ClientMessage['type'][]> = {
	stage: ['next', 'stop'],
	admin: ['enqueue', 'remove', 'move', 'next', 'stop', 'react'],
	guest: ['enqueue', 'remove', 'react']
};

/** Room codes: four letters with no easily confused ones (no I, O, L). */
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';

export function isRoomCode(code: string): boolean {
	return new RegExp(`^[${CODE_LETTERS}]{4}$`).test(code);
}

export function newRoomCode(random: () => number = Math.random): string {
	return Array.from({ length: 4 }, () => CODE_LETTERS[Math.floor(random() * CODE_LETTERS.length)]).join('');
}

export function isRole(value: string | null): value is Role {
	return value === 'stage' || value === 'admin' || value === 'guest';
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
	switch (message.type) {
		case 'enqueue': {
			const song = parseSong(message.song);
			return song && isText(message.singer, MAX_NAME_LENGTH * 2)
				? { type: 'enqueue', song, singer: message.singer as string }
				: null;
		}
		case 'remove':
			return isText(message.entryId, 64) ? { type: 'remove', entryId: message.entryId as string } : null;
		case 'move':
			return isText(message.entryId, 64) && Number.isInteger(message.toIndex)
				? { type: 'move', entryId: message.entryId as string, toIndex: message.toIndex as number }
				: null;
		case 'next':
		case 'stop':
			return { type: message.type };
		case 'react':
			return REACTIONS.includes(message.reaction as Reaction) && isText(message.from, MAX_NAME_LENGTH * 2)
				? { type: 'react', reaction: message.reaction as Reaction, from: message.from as string }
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
	return {
		id: song.id as string,
		title: song.title as string,
		artist: song.artist as string,
		duration: song.duration,
		colors: [colors[0], colors[1]]
	};
}
