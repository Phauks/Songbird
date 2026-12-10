/**
 * YouTube search without a rented machine (Trevor, 2026-12-10: "interested in youtube's own
 * search"). The relay sends the request the youtube.com page itself sends, the way yt-dlp's
 * `ytsearch` does (yt-dlp, yt_dlp/extractor/youtube/_search.py and `_search_results` in _tab.py,
 * read 2026-12-10): one POST to /youtubei/v1/search with the web client's name and version, the
 * query and a filter for videos only. No key and no sign-in. It is not a documented API, so
 * YouTube can change or refuse it at any time: every caller falls back to the rented machine's
 * own yt-dlp search (relay/src/youtube-search.ts, `searchInOrder`).
 *
 * These are the pure parts: the queries, the request body and reading the reply.
 */
import type { UploadSearch } from '../ports.ts';
import type { YouTubeFound } from './prep.ts';

/** Uploads kept from each query, as the worker's search keeps (processor/src/youtube.rs RESULTS_PER_QUERY). */
export const YOUTUBE_RESULTS_PER_QUERY = 10;

/** YouTube's search filter for "videos only", as yt-dlp sends it (`_SEARCH_PARAMS` in _search.py). */
export const YOUTUBE_VIDEOS_ONLY = 'EgIQAfABAQ==';

/**
 * The queries for one song, the same as the worker's (processor/src/youtube.rs `queries`, which
 * says why each is there): the plain "artist title", two that name the Topic channel, and for
 * music videos "official music video" first.
 */
export function youtubeQueries(title: string, artist: string, video: boolean): string[] {
	const list = [`${artist} ${title}`, `${artist} - Topic ${title}`, `${artist} ${title} topic`];
	if (video) list.unshift(`${artist} ${title} official music video`);
	return list;
}

/** The JSON body of one search, for the web client at this version. */
export function youtubeSearchBody(query: string, clientVersion: string): { context: { client: { clientName: string; clientVersion: string; hl: string } }; query: string; params: string } {
	return { context: { client: { clientName: 'WEB', clientVersion, hl: 'en' } }, query, params: YOUTUBE_VIDEOS_ONLY };
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** YouTube writes text as `{ simpleText }` or as `{ runs: [{ text }] }`. */
function textOf(value: unknown): string {
	if (!isObject(value)) return '';
	if (typeof value.simpleText === 'string') return value.simpleText;
	return list(value.runs)
		.map((run) => (isObject(run) && typeof run.text === 'string' ? run.text : ''))
		.join('');
}

/** "3:32" or "1:02:03" as seconds; null for anything else (a live video has no length). */
export function uploadSeconds(text: string): number | null {
	const parts = text.trim().split(':');
	if (parts.length < 2 || parts.length > 3 || parts.some((part) => !/^\d{1,3}$/.test(part))) return null;
	return parts.reduce((total, part) => total * 60 + Number(part), 0);
}

/**
 * The videos in one search reply, in order, at most `limit`. Throws when the reply does not have
 * the shape of a search result, so the caller falls back instead of reading "nothing found" into
 * a changed or refused reply. The fields are the ones yt-dlp reads (`_extract_video` in _tab.py):
 * `videoId`, `title`, `ownerText` or the byline for the channel, `lengthText` for the length.
 */
export function parseYouTubeSearch(reply: unknown, query: string, limit = YOUTUBE_RESULTS_PER_QUERY): YouTubeFound[] {
	const root = isObject(reply) ? reply : {};
	const results = isObject(root.contents) && isObject(root.contents.twoColumnSearchResultsRenderer) ? root.contents.twoColumnSearchResultsRenderer : null;
	const sections = isObject(results?.primaryContents) && isObject(results.primaryContents.sectionListRenderer) ? results.primaryContents.sectionListRenderer.contents : null;
	if (!Array.isArray(sections)) throw new Error('YouTube answered with no search results list');
	const found: YouTubeFound[] = [];
	for (const section of sections) {
		const items = isObject(section) && isObject(section.itemSectionRenderer) ? list(section.itemSectionRenderer.contents) : [];
		for (const item of items) {
			const video = isObject(item) && isObject(item.videoRenderer) ? item.videoRenderer : null;
			if (!video || typeof video.videoId !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(video.videoId)) continue;
			if (found.length >= limit) return found;
			const seconds = typeof video.lengthSeconds === 'string' && /^\d+$/.test(video.lengthSeconds) ? Number(video.lengthSeconds) : uploadSeconds(textOf(video.lengthText));
			found.push({
				id: video.videoId,
				title: textOf(video.title),
				channel: textOf(video.ownerText) || textOf(video.longBylineText) || textOf(video.shortBylineText),
				duration: seconds,
				query
			});
		}
	}
	return found;
}

/** Every distinct upload of several searches, in the order found (the first query's first). */
export function mergeFound(lists: readonly (readonly YouTubeFound[])[]): YouTubeFound[] {
	const seen = new Set<string>();
	const out: YouTubeFound[] = [];
	for (const found of lists)
		for (const upload of found) {
			if (seen.has(upload.id)) continue;
			seen.add(upload.id);
			out.push(upload);
		}
	return out;
}

/**
 * The first search that answers. A search that throws (YouTube refused or changed its reply, no
 * machine is running) hands over to the next; `onFail` hears why. Throws when none answers.
 */
export function searchInOrder(searches: readonly UploadSearch[], onFail?: (search: UploadSearch, error: unknown) => void): UploadSearch {
	return {
		id: searches.map((search) => search.id).join('+'),
		async search(title, artist, video) {
			const errors: string[] = [];
			for (const search of searches) {
				try {
					return await search.search(title, artist, video);
				} catch (error) {
					onFail?.(search, error);
					errors.push(`${search.id}: ${String(error).slice(0, 200)}`);
				}
			}
			throw new Error(errors.length ? `No YouTube search answered (${errors.join('; ')})` : 'No YouTube search is set up');
		}
	};
}
