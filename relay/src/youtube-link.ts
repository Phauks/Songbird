/**
 * A pasted YouTube link in the song search (src/lib/core/songs/youtube-link.ts; Trevor,
 * 2026-12-06: "we should make it so you are able to upload your own youtube link without
 * search"). `/api/search?q=<link>` answers `{ songs: [song], link: 'video' }`, or no songs and
 * `link: 'not-video'` (a playlist or channel) or `'missing'` (no such video).
 *
 * The video's title and channel come from YouTube's oEmbed, which needs no key and answers 404 for
 * a video that does not exist (https://oembed.com section 2.3.4; 401 for a private one). The
 * recording comes from MusicBrainz's URL relationships (https://musicbrainz.org/doc/MusicBrainz_API).
 */
import type { CatalogProvider, LinkedVideos } from '../../src/lib/core/ports.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { linkedVideo, songFromLink, type LinkAnswer, type LinkRead } from '../../src/lib/core/songs/youtube-link.ts';
import { pastedRecording, type Recording } from '../../src/lib/core/prep/recording.ts';
import { youtubeOembed } from './recordings.ts';

/** Answers are kept a while, since a pasted link is often searched again (our own choice). */
const CACHE_MS = 10 * 60_000;
const CACHE_SIZE = 200;

/** YouTube's oEmbed for title and channel, MusicBrainz for the recording. */
export class YouTubeLinkedVideos implements LinkedVideos {
	constructor(private readonly musicBrainz: { recordingsForVideo(video: string): Promise<Song[]> }) {}

	async details(video: string): Promise<{ title: string; channel: string } | null> {
		const answer = await youtubeOembed(video);
		if ([400, 401, 403, 404].includes(answer.status)) return null;
		const body = answer.body as { title?: unknown; author_name?: unknown } | null;
		if (answer.status !== 200 || typeof body?.title !== 'string' || !body.title.trim()) throw new Error(`YouTube oEmbed answered ${answer.status}`);
		return { title: body.title.slice(0, 200), channel: typeof body.author_name === 'string' ? body.author_name.slice(0, 200) : '' };
	}

	recordings(video: string): Promise<Song[]> {
		return this.musicBrainz.recordingsForVideo(video);
	}
}

const cache = new Map<string, { at: number; song: Song | null }>();

/** The search's answer for a YouTube link. */
export async function linkSearch(read: NonNullable<LinkRead>, videos: LinkedVideos, catalog: Pick<CatalogProvider, 'search' | 'get'>): Promise<Response> {
	const answer = (link: LinkAnswer, songs: Song[] = [], status = 200) => Response.json({ songs, link }, { status });
	if (read.kind !== 'video') return answer('not-video');
	const kept = cache.get(read.video);
	let song: Song | null;
	if (kept && Date.now() - kept.at < CACHE_MS) song = kept.song;
	else {
		let partial = false;
		try {
			song = await songFromLink(read.video, videos, catalog, { partial: () => (partial = true) });
		} catch {
			return Response.json({ songs: [], error: 'Song search is not available right now.', code: 'search-down' }, { status: 502 });
		}
		// An answer found while MusicBrainz was busy is not kept, so the next paste asks again.
		cache.delete(read.video);
		if (!partial) cache.set(read.video, { at: Date.now(), song });
		if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
	}
	return song ? answer('video', [song]) : answer('missing');
}

/**
 * The upload a song added from a link is prepared from: its own video, with no YouTube search.
 * Its kind (official audio, music video) comes from the video's title and channel, so a pasted
 * music video still plays on the Soundstage in video mode. Null for any other song.
 */
export async function linkedRecording(song: Song): Promise<Recording | null> {
	const video = linkedVideo(song);
	if (!video) return null;
	const answer = await youtubeOembed(video).catch(() => ({ status: 0, body: null }));
	return pastedRecording(video, answer.body, song);
}
