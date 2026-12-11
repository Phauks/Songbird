/**
 * The host's song parts settings, from Settings > Song parts on the host page (mockup "Separation
 * model setting", https://claude.ai/artifact/6qySTL9d9ynh7gqkVF7CED). They belong to the host, so
 * they live in the host's own object (src/host.ts) and stay from room to room; song prep reads them
 * each time it sends a song to the rented GPU (src/prep.ts), and a machine installs the chosen model
 * when it starts (src/machines.ts). The rules are in src/lib/core/prep/separation-model.ts.
 *
 * The room (src/room.ts) passes these on, host only:
 *
 *   GET  /api/song-parts/settings   { model }
 *   POST /api/song-parts/settings   a change, such as { model: 'htdemucs6' }; answers the settings
 */
import { parseSongPartsSettings, type SongPartsSettings } from '../../src/lib/core/prep/separation-model.ts';

export const SONG_PARTS_SETTINGS_PATH = '/api/song-parts/settings';

/** Where the settings are kept: the host's object, or a stand-in in tests. */
export interface SongPartsSettingsStore {
	songPartsSettings(): Promise<SongPartsSettings>;
	saveSongPartsSettings(settings: SongPartsSettings): Promise<void>;
}

/** Answers a request the room has already checked comes from the host. */
export async function handleSongPartsSettings(request: Request, store: SongPartsSettingsStore): Promise<Response> {
	if (request.method === 'GET') return Response.json(await store.songPartsSettings());
	if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
	const change = parseSongPartsSettings(await request.json().catch(() => null));
	if (!change) return Response.json({ error: 'bad-settings' }, { status: 400 });
	const settings = { ...(await store.songPartsSettings()), ...change };
	await store.saveSongPartsSettings(settings);
	return Response.json(settings);
}
