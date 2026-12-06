// The song in the host's top bar (NowPlayingMini.svelte). While a song is on stage it is that song.
// With nothing on stage it is the next song in the queue, so the host can start it from any place
// (Trevor, 2026-12-05: "the queue has 1 ready song. This should appear in the header. If there is
// ever a ready song, it should appear there"). Play starts the queue's first song ('next').
import type { QueueEntry, RoomState } from '#lib/core/room/queue.ts';
import { prepBadge, type SongPrep } from '#lib/core/prep/prep.ts';

export type TopBarSong =
	| { kind: 'playing'; entry: QueueEntry }
	/** Nothing on stage: the queue's first song and how its prep is going (the queue row's badge). */
	| { kind: 'next'; entry: QueueEntry; badge: ReturnType<typeof prepBadge> };

export function topBarSong(state: Pick<RoomState, 'nowPlaying' | 'queue'> | null, prep: Readonly<Record<string, SongPrep>>): TopBarSong | null {
	if (!state) return null;
	if (state.nowPlaying) return { kind: 'playing', entry: state.nowPlaying };
	const next = state.queue[0];
	if (!next) return null;
	return { kind: 'next', entry: next, badge: prepBadge(prep[next.song.id]) };
}
