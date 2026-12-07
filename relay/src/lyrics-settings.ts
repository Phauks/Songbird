/**
 * The host's lyrics settings, from Settings > Lyrics on the host page (approved mockup "Lyric timing
 * source setting", https://claude.ai/artifact/PnoPjDUzsQTVzLdydN5tWn). They belong to the host, so
 * they live in the host's own object (src/host.ts) and stay from room to room; song prep reads
 * them each time it sends a song to the rented GPU (src/prep.ts). The rules are in
 * src/lib/core/lyrics/word-timing.ts.
 *
 * The room (src/room.ts) passes these on, host only:
 *
 *   GET  /api/lyrics/settings   { wordTiming }
 *   POST /api/lyrics/settings   a change, such as { wordTiming: 'lrclib-first' }; answers the settings
 */
import { parseLyricsSettings, type LyricsSettings } from '../../src/lib/core/lyrics/word-timing.ts';

export const LYRICS_SETTINGS_PATH = '/api/lyrics/settings';

/** Where the settings are kept: the host's object, or a stand-in in tests. */
export interface LyricsSettingsStore {
	lyricsSettings(): Promise<LyricsSettings>;
	saveLyricsSettings(settings: LyricsSettings): Promise<void>;
}

/** Answers a request the room has already checked comes from the host. */
export async function handleLyricsSettings(request: Request, store: LyricsSettingsStore): Promise<Response> {
	if (request.method === 'GET') return Response.json(await store.lyricsSettings());
	if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
	const change = parseLyricsSettings(await request.json().catch(() => null));
	if (!change) return Response.json({ error: 'bad-settings' }, { status: 400 });
	const settings = { ...(await store.lyricsSettings()), ...change };
	await store.saveLyricsSettings(settings);
	return Response.json(settings);
}
