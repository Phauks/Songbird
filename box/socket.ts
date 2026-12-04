/**
 * The room socket, /api/socket: who may join (src/lib/core/room/hub.ts `admit`), what each screen gets
 * when it joins, and what happens to each message. Room rules run in `handleSocketText`; this file
 * stores the result and sends what it returns.
 */
import type { WebSocketHandler } from 'bun';
import { handleSocketText, type Admission, type Peer } from '../src/lib/core/room/hub.ts';
import { parseLibraryMessage } from '../src/lib/core/songs/library.ts';
import { fairInputFor } from '../src/lib/core/party/fair-input.ts';
import { rouletteSongs } from '../src/lib/core/party/roulette-pool.ts';
import type { LiveScoring } from '../src/lib/core/singing/live-score.ts';
import type { Audience } from '../src/lib/core/errors/problems.ts';
import type { ServerMessage } from '../src/lib/core/room/protocol.ts';
import { parseSong } from '../src/lib/core/room/protocol.ts';
import type { RoomState } from '../src/lib/core/room/queue.ts';
import { parseSuggestMessage } from '../src/lib/core/suggest/messages.ts';
import type { LiveLibrary } from './library-live.ts';
import type { LiveRoom } from './live-room.ts';
import type { SongPrep } from './prep.ts';
import type { SongData } from './song-data.ts';
import type { Suggestions } from '../relay/src/suggestions.ts';

export type SocketData = { admission: Admission };

export interface SocketOptions {
	live: LiveRoom;
	library: LiveLibrary;
	songs: SongData;
	scoring: LiveScoring;
	prep: SongPrep;
	suggestions: Suggestions;
	/** Runs after every change to the room from a message (facts, prep, scoring and storage follow the room). */
	afterChange: (before: RoomState, after: RoomState, now: number) => void;
}

export function roomSocket({ live, library, songs, scoring, prep, suggestions, afterChange }: SocketOptions): WebSocketHandler<SocketData> {
	/** Names of the phones in the room now, for Roulette's "everyone here". */
	const present = new Map<object, string>();
	return {
		open(ws) {
			const { admission } = ws.data;
			if ('reject' in admission) {
				const message: ServerMessage =
					admission.reject === 'reload'
						? { type: 'reload' }
						: { type: 'error', reason: admission.reject === 'host-key' ? 'host-key' : 'unknown-screen' };
				ws.send(JSON.stringify(message));
				ws.close(4001, admission.reject);
				return;
			}
			ws.subscribe('room');
			const audience: Audience = admission.peer.role;
			ws.subscribe(`problems:${audience}`);
			ws.send(JSON.stringify(live.problemsMessage(audience)));
			if (admission.peer.role === 'guest') {
				live.listeners++;
				if (admission.peer.name) present.set(ws, admission.peer.name);
			}
			live.announce();
			ws.send(JSON.stringify(library.message()));
			ws.send(JSON.stringify({ type: 'prep', songs: prep.all() } satisfies ServerMessage));
			ws.send(JSON.stringify(suggestions.flags()));
		},
		message(ws, text) {
			const { admission } = ws.data;
			if (typeof text !== 'string' || !('peer' in admission)) return;
			const libraryRequest = parseLibraryMessage(text);
			if (libraryRequest) return library.handle(ws, libraryRequest, admission.peer as Peer);
			const suggestRequest = parseSuggestMessage(text, parseSong);
			if (suggestRequest) return void suggestions.handle(ws, suggestRequest, admission.peer as Peer);
			const now = Date.now();
			const result = handleSocketText(live.room, text, admission.peer as Peer, {
				now,
				newId: () => crypto.randomUUID(),
				listeners: live.listeners,
				scoring,
				songMap: songs.songMap,
				party: {
					cheers: (id) => library.cheersFor(id),
					fair: (entry) => fairInputFor(library.library, entry.song, songs.difficulty(entry.song.id))
				},
				roulette: () => ({
					songs: rouletteSongs(library.library, (song) => prep.isPrepared(song.id), live.room.party),
					present: [...present.values()],
					random: Math.random
				}),
				present: () => [...present.values()],
				random: Math.random
			});
			if (result.state) {
				const before = live.room;
				library.recordRoomChange(before, result.state, now);
				// Each scored singer's voice learns from the song that just ended.
				suggestions.learn(scoring.takePerformances());
				live.room = result.state;
				live.save();
				afterChange(before, result.state, now);
			}
			const playing = live.room.nowPlaying;
			if (playing && result.broadcast.some((message) => message.type === 'reaction')) library.cheer(playing.id);
			if (result.reply) ws.send(JSON.stringify(result.reply));
			// afterChange may have changed the room again (holding a song that is not ready), so
			// screens get the room as it is now.
			for (const message of result.broadcast) live.publish(message.type === 'state' ? { ...message, state: live.room } : message);
		},
		close(ws) {
			const { admission } = ws.data;
			if (!('peer' in admission)) return;
			if (admission.peer.role === 'guest') live.listeners = Math.max(0, live.listeners - 1);
			present.delete(ws);
			suggestions.close(ws);
			live.announce();
		}
	};
}
