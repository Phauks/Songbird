/**
 * The room server's song facts addresses (docs/facts.md):
 *
 *   GET  /api/facts?song=<id>       facts for a song in tonight's room (queue, now playing or sung)
 *   POST /api/facts/refresh?song=<id>  host only: ask the sources again
 *   GET  /api/facts/library?count=N facts from songs already saved, for the idle facts channel
 *
 * Only songs the room already holds can be asked about, so a phone cannot make the server look
 * up anything it likes.
 */
import { FACT_SOURCES, visibleFacts, type FactSource } from '../src/lib/core/songs/facts.ts';
import type { RoomState } from '../src/lib/core/room/queue.ts';
import type { Song } from '../src/lib/core/songs/songs.ts';
import type { FactStore } from './facts.ts';

function roomSong(room: RoomState, id: string): Song | null {
	const entries = [room.nowPlaying, ...room.queue, ...room.history];
	return entries.find((entry) => entry?.song.id === id)?.song ?? null;
}

function enabled(room: RoomState): (id: string) => boolean {
	return (id) => FACT_SOURCES.includes(id as FactSource) && room.facts.sources[id as FactSource] === true;
}

export async function handleFacts(
	request: Request,
	url: URL,
	room: RoomState,
	store: FactStore,
	host: boolean
): Promise<Response> {
	if (url.pathname === '/api/facts/library' && request.method === 'GET') {
		const count = Math.min(60, Math.max(1, Number(url.searchParams.get('count')) || 24));
		const hidden = room.hiddenFacts;
		const items = store
			.library()
			.flatMap((saved) => visibleFacts(saved.facts, hidden).map((fact) => ({ song: saved.song, fact })));
		// A fresh shuffle each time, so the channel does not always start on the same song.
		for (let i = items.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			[items[i], items[j]] = [items[j], items[i]];
		}
		return Response.json({ items: items.slice(0, count) });
	}

	const id = (url.searchParams.get('song') ?? '').slice(0, 128);
	const song = roomSong(room, id);
	if (!song) return Response.json({ error: 'That song is not in this room.' }, { status: 404 });

	if (url.pathname === '/api/facts/refresh' && request.method === 'POST') {
		if (!host) return new Response('Host only', { status: 403 });
		const saved = await store.refresh(song, enabled(room));
		return Response.json({ facts: saved?.facts ?? [], fetchedAt: saved?.fetchedAt ?? null, incomplete: saved?.incomplete ?? [] });
	}
	if (url.pathname === '/api/facts' && request.method === 'GET') {
		const saved = await store.get(song, enabled(room));
		return Response.json({ facts: saved?.facts ?? [], fetchedAt: saved?.fetchedAt ?? null, incomplete: saved?.incomplete ?? [] });
	}
	return new Response('Not found', { status: 404 });
}

/** When each song was last tried in the background, so an offline room does not retry on every change. */
const tried = new Map<string, number>();

/** Collects facts for the next few songs in the background, so they are ready when sung. */
export function prefetchFacts(room: RoomState, store: FactStore, now = Date.now()): void {
	const songs = [room.nowPlaying, ...room.queue.slice(0, 5)].flatMap((entry) => (entry ? [entry.song] : []));
	for (const song of songs) {
		if ((tried.get(song.id) ?? 0) > now - 2 * 60_000 || store.saved(song.id)) continue;
		tried.set(song.id, now);
		if (tried.size > 500) tried.delete(tried.keys().next().value!);
		store.get(song, enabled(room)).catch((error) => console.warn(`Facts for ${song.title}: ${error}`));
	}
}
