/**
 * Song previews: a short part of the original recording that a guest or the host can hear in
 * search before picking a song (Trevor, 2026-12-04: "we need a way to preview the audio of a song
 * before picking it, this does not need to be processed"). The clips are Deezer's own 30-second
 * previews, which its API gives without a sign-in
 * (https://support.deezer.com/hc/en-gb/articles/360011538897-Deezer-FAQs-For-Developers).
 *
 * A preview link from Deezer stops working a short time after it is made: one fetched on
 * 2026-12-04 at 22:08 UTC carried `exp=` 22:23 UTC, 15 minutes later (our own check). So
 * screens never keep a link: they ask the relay's `/api/preview` each time, and it looks up a
 * fresh one. Pure TypeScript.
 */
import type { Song } from './songs.ts';

/** How long a Deezer preview plays, in seconds (Deezer FAQ above). */
export const PREVIEW_SECONDS = 30;

/**
 * The room's song level on a screen while a preview or a Full song plays there: a fifth (about
 * -14 dB), so the host hears the preview and can still follow the singer (Trevor picked "Lower the
 * song" on 2026-12-18; the fifth is from that card). Only that screen's sound changes.
 */
export const LISTEN_DUCK = 0.2;

/** The room's song gain on this screen: `LISTEN_DUCK` while a preview or Full song plays here, else 1. */
export function listenDuck(listening: boolean): number {
	return listening ? LISTEN_DUCK : 1;
}

/** Where the relay finds a song's preview. */
export const PREVIEW_PATH = '/api/preview';

const DEEZER_ID = /^deezer:(\d{1,20})$/;
const ISRC = /^[A-Z0-9]{12}$/i;

/**
 * The Deezer API path that gives this song's track, with its preview link: by Deezer id for a
 * Deezer song, else by ISRC (`/track/isrc:<ISRC>`, which Deezer answers like `/track/<id>`;
 * checked 2026-12-04). Null when neither is known, so the song has no preview.
 */
export function deezerTrackPath(song: Pick<Song, 'id' | 'isrc'>): string | null {
	const id = DEEZER_ID.exec(song.id)?.[1];
	if (id) return `/track/${id}`;
	if (song.isrc && ISRC.test(song.isrc)) return `/track/isrc:${song.isrc.toUpperCase()}`;
	return null;
}

/** True when a preview can be looked up for this song, so its art gets a play button. */
export function hasPreview(song: Pick<Song, 'id' | 'isrc'>): boolean {
	return deezerTrackPath(song) !== null;
}

/** The address a screen plays for this song's preview, or null when it has none. */
export function previewAddress(song: Pick<Song, 'id' | 'isrc'>): string | null {
	if (!hasPreview(song)) return null;
	const query = new URLSearchParams({ id: song.id });
	if (song.isrc) query.set('isrc', song.isrc);
	return `${PREVIEW_PATH}?${query}`;
}

/** Reads the song a screen asked about from `/api/preview?id=…&isrc=…`; anything odd gives null. */
export function previewRequest(search: URLSearchParams): Pick<Song, 'id' | 'isrc'> | null {
	const id = search.get('id') ?? '';
	const isrc = search.get('isrc') ?? undefined;
	if (!id || id.length > 200) return null;
	if (isrc !== undefined && !ISRC.test(isrc)) return null;
	const song = { id, ...(isrc ? { isrc } : {}) };
	return hasPreview(song) ? song : null;
}

/**
 * The preview link in a Deezer track, only when it is an https address on Deezer's own preview
 * servers (`*.dzcdn.net`), so the relay never sends a screen anywhere else. An empty `preview`
 * (Deezer gives one for tracks it cannot play) gives null.
 */
export function previewFromDeezer(value: unknown): string | null {
	if (typeof value !== 'object' || value === null) return null;
	const preview = (value as Record<string, unknown>).preview;
	if (typeof preview !== 'string' || !preview) return null;
	let url: URL;
	try {
		url = new URL(preview);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' || !(url.hostname === 'dzcdn.net' || url.hostname.endsWith('.dzcdn.net'))) return null;
	return url.href;
}

/** How far through the preview it is, from 0 to 1, for the ring around the art. */
export function previewProgress(seconds: number, length = PREVIEW_SECONDS): number {
	if (!Number.isFinite(seconds) || !(length > 0)) return 0;
	return Math.min(1, Math.max(0, seconds / length));
}
