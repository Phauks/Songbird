/**
 * Song previews for the relay: Deezer's 30-second clips (src/lib/core/songs/preview.ts). The
 * relay looks a fresh link up each time a screen plays one, because Deezer's links stop working
 * after about 15 minutes, then sends the screen there. The clip itself goes straight from Deezer
 * to the screen; nothing passes through the room or the rented GPU.
 */
import type { SongPreviews } from '../../src/lib/core/ports.ts';
import { deezerTrackPath, previewFromDeezer, previewRequest } from '../../src/lib/core/songs/preview.ts';
import { artFromDeezer, wantsArtAddress } from '../../src/lib/core/songs/art.ts';
import { playableTrack } from './playable.ts';

export class DeezerPreviews implements SongPreviews {
	async find(song: Parameters<SongPreviews['find']>[0]): Promise<string | null> {
		const path = deezerTrackPath(song);
		if (!path) return null;
		// A track Deezer does not know answers 200 with an `error` object, which has no preview. One
		// it has taken down plays the same song from a release that still plays (src/playable.ts).
		return previewFromDeezer(await playableTrack(path));
	}
}

export const previews: SongPreviews = new DeezerPreviews();

/** GET /api/preview?id=…&isrc=…: a redirect to the song's preview, 404 when it has none. */
export async function previewResponse(url: URL, source: SongPreviews = previews): Promise<Response> {
	const headers = { 'cache-control': 'no-store' };
	const song = previewRequest(url.searchParams);
	if (!song) return new Response('This song has no preview.', { status: 404, headers });
	try {
		const link = await source.find(song);
		if (!link) return new Response('This song has no preview.', { status: 404, headers });
		return new Response(null, { status: 302, headers: { ...headers, location: link } });
	} catch {
		return new Response('Song previews are not available right now.', { status: 502, headers });
	}
}

/**
 * GET /api/art?id=…&isrc=…: a redirect to the song's album cover on Deezer, for songs the
 * library kept without art (src/lib/core/songs/art.ts). Covers don't change, so the browser keeps
 * the answer for a week and asks again only after that. With `as=address` the answer is the
 * cover's address as JSON, for a playlist cover that picks four different pictures (art.ts).
 */
export async function artResponse(url: URL, track: (path: string) => Promise<unknown> = playableTrack): Promise<Response> {
	const missing = { 'cache-control': 'no-store' };
	const song = previewRequest(url.searchParams);
	const path = song && deezerTrackPath(song);
	if (!path) return new Response('This song has no art.', { status: 404, headers: missing });
	try {
		const cover = artFromDeezer(await track(path));
		if (!cover) return new Response('This song has no art.', { status: 404, headers: missing });
		const keep = { 'cache-control': 'public, max-age=604800' };
		if (wantsArtAddress(url.searchParams)) return Response.json({ art: cover }, { headers: keep });
		return new Response(null, { status: 302, headers: { ...keep, location: cover } });
	} catch {
		return new Response('Album art is not available right now.', { status: 502, headers: missing });
	}
}
