/**
 * Song previews for the relay: Deezer's 30-second clips (src/lib/core/songs/preview.ts). The
 * relay looks a fresh link up each time a screen plays one, because Deezer's links stop working
 * after about 15 minutes, then sends the screen there. The clip itself goes straight from Deezer
 * to the screen; nothing passes through the room or the rented GPU.
 */
import type { SongPreviews } from '../../src/lib/core/ports.ts';
import { deezerTrackPath, previewFromDeezer, previewRequest } from '../../src/lib/core/songs/preview.ts';

const API = 'https://api.deezer.com';

export class DeezerPreviews implements SongPreviews {
	async find(song: Parameters<SongPreviews['find']>[0]): Promise<string | null> {
		const path = deezerTrackPath(song);
		if (!path) return null;
		const response = await fetch(API + path, { signal: AbortSignal.timeout(6000) });
		if (!response.ok) throw new Error(`Deezer answered ${response.status}`);
		// A track Deezer does not know answers 200 with an `error` object, which has no preview.
		return previewFromDeezer(await response.json());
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
