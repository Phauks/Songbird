/**
 * YouTube search for a song's uploads (the `UploadSearch` port), so finding a recording, Change
 * recording and the Full song player do not need a rented machine (Trevor, 2026-12-10:
 * "interested in youtube's own search, how does yt-dlp do it?"). Two adapters:
 *
 *   YouTubeSearch   the relay asks YouTube's own search, the request the youtube.com page sends
 *                   and yt-dlp's `ytsearch` copies (rules and sources in
 *                   src/lib/core/prep/youtube-search.ts). No key, no sign-in, nothing rented.
 *   MachineSearch   the running machine's yt-dlp search (processor/src/youtube.rs), as before.
 *
 * YouTube's search is not a documented API: it can change or refuse the relay at any time. So
 * the relay's search is only ever the first try, the machine's search stays behind it
 * (`searchInOrder`, and song prep's own order in src/prep.ts), and a failure is written to the
 * room's log.
 */
import type { UploadSearch } from '../../src/lib/core/ports.ts';
import type { YouTubeFound } from '../../src/lib/core/prep/prep.ts';
import { mergeFound, parseYouTubeSearch, youtubeQueries, youtubeSearchBody } from '../../src/lib/core/prep/youtube-search.ts';
import { APP_VERSION } from '../../src/lib/core/updates/version.ts';
import type { WorkerApi } from './machine-link.ts';

const ENDPOINT = 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false';
/**
 * The web client's name number and version, as yt-dlp sends them (`INNERTUBE_CLIENTS['web']` in
 * yt_dlp/extractor/youtube/_base.py, read 2026-12-10). YouTube answers by client version, so an
 * old one may stop working: the fix is to copy yt-dlp's current value here.
 */
const CLIENT_NAME = '1';
const CLIENT_VERSION = '2.20260708.00.00';
/** The relay says what it is, as it does to MusicBrainz and YouTube's oEmbed (src/full-song.ts). */
const USER_AGENT = `Songbird/${APP_VERSION} ( https://github.com/Phauks/Songbird )`;
/** One search may take this long (our own choice: the machine's search is the fallback, so a slow answer is not waited for). */
const TIMEOUT_MS = 5000;
/**
 * After YouTube fails every query of a song, the relay does not ask again for this long and the
 * machine's search is used straight away. Our own choice: a refused caller that keeps asking is
 * more likely to stay refused, and each song would wait for the failure first.
 */
export const YOUTUBE_SEARCH_PAUSE_MS = 10 * 60_000;

export class YouTubeSearch implements UploadSearch {
	readonly id = 'youtube-search';
	#pausedUntil = 0;
	#why = '';

	constructor(
		private readonly send: typeof fetch = (input, init) => fetch(input, init),
		private readonly now: () => number = Date.now
	) {}

	async search(title: string, artist: string, video: boolean): Promise<YouTubeFound[]> {
		if (this.now() < this.#pausedUntil) throw new Error(`YouTube search from the relay is paused after a failure (${this.#why})`);
		const answers = await Promise.allSettled(youtubeQueries(title, artist, video).map((query) => this.#one(query)));
		const found = answers.flatMap((answer) => (answer.status === 'fulfilled' ? [answer.value] : []));
		if (!found.length) {
			const failed = answers.find((answer) => answer.status === 'rejected');
			this.#why = String(failed?.reason instanceof Error ? failed.reason.message : failed?.reason).slice(0, 200);
			this.#pausedUntil = this.now() + YOUTUBE_SEARCH_PAUSE_MS;
			throw new Error(this.#why);
		}
		return mergeFound(found);
	}

	async #one(query: string): Promise<YouTubeFound[]> {
		const response = await this.send(ENDPOINT, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				origin: 'https://www.youtube.com',
				'user-agent': USER_AGENT,
				'x-youtube-client-name': CLIENT_NAME,
				'x-youtube-client-version': CLIENT_VERSION
			},
			body: JSON.stringify(youtubeSearchBody(query, CLIENT_VERSION)),
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
		if (!response.ok) throw new Error(`YouTube search from the relay answered ${response.status}`);
		return parseYouTubeSearch(await response.json(), query);
	}
}

/** The yt-dlp search of a machine that is already running; it never rents one. */
export class MachineSearch implements UploadSearch {
	readonly id = 'machine-search';
	constructor(private readonly worker: () => Promise<Pick<WorkerApi, 'search'> | null>) {}
	async search(title: string, artist: string, video: boolean): Promise<YouTubeFound[]> {
		const worker = await this.worker();
		if (!worker) throw new Error('no rented machine is running');
		return (await worker.search(title, artist, video)).found as YouTubeFound[];
	}
}

/** The same search, with each failure told to the log before it is passed on. */
export function loggedSearch(search: UploadSearch, log: (message: string, detail?: string) => void): UploadSearch {
	return {
		id: search.id,
		async search(title, artist, video) {
			try {
				return await search.search(title, artist, video);
			} catch (error) {
				log(`${search.id} failed for "${title}"`, String(error instanceof Error ? error.message : error).slice(0, 300));
				throw error;
			}
		}
	};
}
