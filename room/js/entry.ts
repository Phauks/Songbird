/**
 * Spike B: the room rules from src/lib/core, bundled into one script for the Rust room server's
 * embedded JavaScript engine (room/src/js.rs). Only what the server calls is exposed; the rules
 * themselves are the same files the screens use.
 */
import './shim.ts';
import { admit, handleSocketText, type Peer } from '../../src/lib/core/room/hub.ts';
import { newRoomCode } from '../../src/lib/core/room/protocol.ts';
import { emptyRoom, upgradeRoom, type RoomState } from '../../src/lib/core/room/queue.ts';
import { searchSongs } from '../../src/lib/core/songs/songs.ts';
import { LiveScoring } from '../../src/lib/core/singing/live-score.ts';

const scoring = new LiveScoring();
let counter = 0;
/** The engine has no crypto; the Rust side passes 16 random bytes per call as hex. */
let seed = '';
const newId = () => `${seed}-${(counter++).toString(36)}`;

const api = {
	/** Returns the peer JSON, or a reject reason. */
	admit(url: string, hostKey: string): string {
		return JSON.stringify(admit(new URL(url), hostKey));
	},
	newRoom(): string {
		return JSON.stringify(emptyRoom(newRoomCode()));
	},
	upgrade(saved: string): string {
		return JSON.stringify(upgradeRoom(JSON.parse(saved) as RoomState));
	},
	/** One socket message: the new state (or null), messages for everyone and a reply. */
	handle(state: string, text: string, peer: string, now: number, listeners: number, random: string): string {
		seed = random;
		const result = handleSocketText(JSON.parse(state) as RoomState, text, JSON.parse(peer) as Peer, {
			now,
			newId,
			listeners,
			scoring,
			random: Math.random
		});
		return JSON.stringify(result);
	},
	search(query: string): string {
		return JSON.stringify(searchSongs(query));
	}
};

(globalThis as unknown as { room: typeof api }).room = api;
