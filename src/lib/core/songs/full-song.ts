/**
 * Full songs on a song page: the whole original recording in YouTube's own player, with no song
 * prep (Trevor, 2026-12-05: "can we actually just listen to the song without processing?", then
 * "guests and hosts"; mockup https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-full-song).
 * YouTube streams it straight to the device, so it costs no rented GPU time or relay traffic.
 *
 * The room finds the video without a YouTube API key (Trevor, 2026-12-05: "I would prefer A if no
 * ads and no api"), asking in this order and stopping at the first video YouTube lets other sites
 * play:
 *   1. the upload song prep already matched for this song,
 *   2. MusicBrainz's YouTube links for the song's ISRC (open data, no key),
 *   3. the rented machine's YouTube search, only while a machine is already running.
 * A song none of these finds shows no Full song button. YouTube's oEmbed answer says whether a
 * video can play on another site, since owners can turn embedding off
 * (https://support.google.com/youtube/answer/6301625): 200 when it can, 401 for a video that
 * is private or not embeddable (https://oembed.com, section 2.3.4; reported for videos with
 * embedding off at https://forum.ghost.org/t/youtube-oembed-fails-on-one-video/21185), 404 for
 * one that does not exist (our own check on 2026-12-05, along with 200 for four public videos).
 *
 * YouTube's player rules (https://developers.google.com/youtube/terms/required-minimum-functionality
 * and the developer policies guide): the player is at least 200 by 200 px and stays visible while
 * it plays, nothing covers it, and it does not play on in the background. Ads are YouTube's to
 * show; an embed cannot turn them off. Pure TypeScript.
 */
import type { SongVideoFinder, VideoEmbedCheck } from '../ports.ts';
import { youtubeCandidates, type YouTubeFound } from '../prep/prep.ts';
import { scoreCandidate } from './audio-match.ts';
import type { Song } from './songs.ts';

/** Where a screen asks the room for a song's video. */
export const FULL_SONG_PATH = '/api/full-song';

/** A YouTube video id (always 11 characters of this set). */
export const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** Videos tried from each finder before going on to the next (our own choice). */
export const VIDEOS_TRIED_PER_FINDER = 3;

/** How long a song with no video waits before the room looks again, since a machine may start (our own choice). */
export const NO_VIDEO_RETRY_MS = 10 * 60_000;

/** The video id in a YouTube address (watch, music, short or embed links), or null. */
export function youtubeIdFromUrl(address: string): string | null {
	let url: URL;
	try {
		url = new URL(address);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
	const host = url.hostname.toLowerCase().replace(/^www\.|^m\./, '');
	let id: string | null = null;
	if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0] ?? null;
	else if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
		if (url.pathname === '/watch') id = url.searchParams.get('v');
		else id = /^\/(?:embed|shorts|v|live)\/([^/]+)/.exec(url.pathname)?.[1] ?? null;
	}
	return id && YOUTUBE_VIDEO_ID.test(id) ? id : null;
}

/**
 * YouTube videos that MusicBrainz links to the recordings with an ISRC, from
 * `/ws/2/isrc/<ISRC>?inc=url-rels&fmt=json` (https://musicbrainz.org/doc/MusicBrainz_API), in the
 * order MusicBrainz lists them, each once.
 */
export function youtubeIdsFromMusicBrainz(value: unknown): string[] {
	const ids: string[] = [];
	const recordings = (value as { recordings?: unknown } | null)?.recordings;
	if (!Array.isArray(recordings)) return ids;
	for (const recording of recordings) {
		const relations = (recording as { relations?: unknown } | null)?.relations;
		if (!Array.isArray(relations)) continue;
		for (const relation of relations) {
			const resource = (relation as { url?: { resource?: unknown } } | null)?.url?.resource;
			const id = typeof resource === 'string' ? youtubeIdFromUrl(resource) : null;
			if (id && !ids.includes(id)) ids.push(id);
		}
	}
	return ids;
}

/**
 * YouTube search results that are this song, best first, by the same rules song prep uses
 * (audio-match.ts). Video mode, so the official music video comes before the still-picture
 * Topic upload (Trevor, 2026-12-05: "I like how A could let us see the source and the video").
 */
export function rankedVideoIds(song: Song, found: readonly YouTubeFound[]): string[] {
	const scored: { id: string; score: number }[] = [];
	for (const candidate of youtubeCandidates(found, song)) {
		const result = scoreCandidate(song, candidate, 'video');
		if ('score' in result) scored.push({ id: candidate.ref, score: result.score });
	}
	scored.sort((a, b) => b.score - a.score);
	return scored.map((entry) => entry.id);
}

/** What YouTube's oEmbed status says about playing a video on another site. */
export function embedFromStatus(status: number): 'ok' | 'blocked' | 'missing' | 'unknown' {
	if (status === 200) return 'ok';
	if (status === 401 || status === 403) return 'blocked';
	if (status === 404 || status === 400) return 'missing';
	return 'unknown';
}

/**
 * The first video that can play on another site: each finder in order, a few of its videos each.
 * A finder that fails is skipped; so is a video whose check fails, since another may work.
 */
export async function findFullSongVideo(song: Song, finders: readonly SongVideoFinder[], embed: VideoEmbedCheck): Promise<{ video: string; from: string } | null> {
	const checked = new Set<string>();
	for (const finder of finders) {
		let ids: string[];
		try {
			ids = await finder.find(song);
		} catch {
			continue;
		}
		let tried = 0;
		for (const id of ids) {
			if (tried >= VIDEOS_TRIED_PER_FINDER) break;
			if (!YOUTUBE_VIDEO_ID.test(id) || checked.has(id)) continue;
			checked.add(id);
			tried++;
			try {
				if ((await embed.check(id)) === 'ok') return { video: id, from: finder.id };
			} catch {
				// Could not ask YouTube about this one; try the next.
			}
		}
	}
	return null;
}

/** What the room keeps for a song it looked up. */
export interface FullSongEntry {
	video: string | null;
	at: number;
}

/** True while a kept answer still stands: a video for the room's life, no video for a while. */
export function fullSongEntryFresh(entry: FullSongEntry | undefined, now: number): entry is FullSongEntry {
	if (!entry) return false;
	return entry.video !== null || now - entry.at < NO_VIDEO_RETRY_MS;
}

/** The room's answer to a screen: the video to play, or null when the song has none. */
export interface FullSongAnswer {
	video: string | null;
}

/** Reads the room's answer; anything odd counts as no video. */
export function parseFullSongAnswer(value: unknown): FullSongAnswer {
	const video = (value as { video?: unknown } | null)?.video;
	return { video: typeof video === 'string' && YOUTUBE_VIDEO_ID.test(video) ? video : null };
}

/**
 * The address of YouTube's player for a video. `origin` is the page's own origin, which the
 * player asks for when the page sends it commands (https://developers.google.com/youtube/player_parameters).
 * It starts at once (the person just pressed Full song) unless `autoplay` is false, plays in place
 * on phones and shows no other channels' videos at the end.
 */
export function youtubePlayerAddress(video: string, origin: string, { autoplay = true }: { autoplay?: boolean } = {}): string {
	const query = new URLSearchParams({ autoplay: autoplay ? '1' : '0', playsinline: '1', rel: '0', enablejsapi: '1', origin });
	return `https://www.youtube.com/embed/${video}?${query}`;
}

/** The message that pauses YouTube's player from the page (the IFrame API's postMessage form). */
export const PAUSE_PLAYER_MESSAGE = JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] });

/**
 * Asks YouTube's player to send its state to the page, so the song page's lyrics can follow it
 * (approved mockup, Trevor 2026-12-05). This is the message YouTube's own IFrame API script sends
 * (https://developers.google.com/youtube/iframe_api_reference); the player then posts
 * "infoDelivery" messages with `currentTime` a few times a second.
 */
export const LISTEN_PLAYER_MESSAGE = JSON.stringify({ event: 'listening', id: 'songbird', channel: 'widget' });

/**
 * The error code from one of the player's messages, or null for any other message. YouTube's
 * player says `{"event":"onError","info":150}` when it can't play the video here, for instance
 * when its owner does not allow it on other sites (codes 101 and 150), it is gone (100) or the
 * page sent no referrer (153); https://developers.google.com/youtube/iframe_api_reference#onError.
 * The player shows "Video unavailable" then, so the song page goes back to the art (Trevor,
 * 2026-12-05: a Queen song showed "Video unavailable").
 */
export function playerError(data: unknown): number | null {
	if (typeof data !== 'string' || data.length > 20_000) return null;
	try {
		const message = JSON.parse(data) as { event?: unknown; info?: unknown };
		return message?.event === 'onError' && typeof message.info === 'number' ? message.info : null;
	} catch {
		return null;
	}
}

/**
 * Whether YouTube's player says it is not playing: true for ended (0), paused (2) or cued (5),
 * false for playing (1) or buffering (3), null when the message does not say. The states are
 * YouTube's (https://developers.google.com/youtube/iframe_api_reference#Playback_status). The player
 * sends the state as `info.playerState` in the same `infoDelivery` messages that `playerTime` reads;
 * that message form is the IFrame API's own and YouTube does not document it.
 */
export function playerStopped(data: unknown): boolean | null {
	if (typeof data !== 'string' || data.length > 20_000) return null;
	try {
		const message = JSON.parse(data) as { event?: unknown; info?: { playerState?: unknown } | null };
		const state = message?.event === 'infoDelivery' ? message.info?.playerState : undefined;
		if (state === 0 || state === 2 || state === 5) return true;
		if (state === 1 || state === 3) return false;
		return null;
	} catch {
		return null;
	}
}

/** The player's time in seconds from one of its messages (a JSON string); null for any other message. */
export function playerTime(data: unknown): number | null {
	if (typeof data !== 'string' || data.length > 20_000) return null;
	try {
		const message = JSON.parse(data) as { event?: unknown; info?: { currentTime?: unknown } | null };
		const time = message?.event === 'infoDelivery' ? message.info?.currentTime : undefined;
		return typeof time === 'number' && Number.isFinite(time) && time >= 0 ? time : null;
	} catch {
		return null;
	}
}
