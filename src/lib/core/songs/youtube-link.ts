/**
 * Adding a song from a pasted YouTube link instead of a search (Trevor, 2026-12-06: "we should
 * make it so you are able to upload your own youtube link without search"; mockup
 * https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-link). The link goes in the same song
 * search box on host and guest screens, and the search answers that one song (relay/src/index.ts).
 *
 * The song's id carries the video (`youtube:<video id>`), so song prep uses exactly that upload and
 * skips its YouTube search (relay/src/prep.ts), on any screen and without the host's own storage.
 * Title, artist, art and length, which lyrics and the queue need, come from the first of:
 *
 *   1. MusicBrainz, whose recordings list their official YouTube videos (URL relationships,
 *      https://musicbrainz.org/doc/MusicBrainz_API#Lookups), then the catalogue's copy of that
 *      recording (same ISRC, else the same title and artist, else looked up by its ISRC as
 *      `isrc:<code>`), for its art and preview;
 *   2. the catalogue, searched with the video's title once words such as "Official Video" are
 *      taken off (`guessFromVideo`), when one result has the same title and artist;
 *   3. the video's own title and channel, with a picture from the video and a length that is
 *      only a guess until song prep has downloaded it (`withRecordingLength` in prep.ts).
 *
 * In our own test on 2026-12-06, MusicBrainz named 6 of 10 well-known official videos; the other
 * 4 had "Artist - Title" names the catalogue search found. Pure TypeScript.
 */
import type { CatalogProvider, LinkedVideos } from '../ports.ts';
import { foldForSearch } from '../languages/text.ts';
import { colorsFor, isMbid } from './catalog.ts';
import type { Song } from './songs.ts';

/** The start of the id of a song added from a link; the video id follows. */
export const LINK_SONG_PREFIX = 'youtube:';

/** Length given to a song from a video no catalogue knows, until it is downloaded (our own pick: a typical song). */
export const GUESSED_SECONDS = 240;

/** Longest link read (our own choice: YouTube links with every extra part stay well under this). */
export const MAX_LINK_LENGTH = 500;

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com']);
const SHORT_HOSTS = new Set(['youtu.be', 'www.youtu.be']);
/** Paths whose next part is the video id. */
const ID_PATHS = new Set(['shorts', 'embed', 'live', 'v', 'e']);

/**
 * What a pasted text is: a link to one YouTube video, a YouTube link to something else (a
 * playlist, a channel), or null when it is not a YouTube link at all and is searched as words.
 */
export type LinkRead = { kind: 'video'; video: string } | { kind: 'other' } | null;

/** Reads a YouTube link: youtube.com, m., music., youtu.be, Shorts, embed and live links, with or without https://. */
export function readYouTubeLink(text: string): LinkRead {
	const typed = text.trim();
	if (!typed || typed.length > MAX_LINK_LENGTH || /\s/.test(typed)) return null;
	let url: URL;
	try {
		url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
	const host = url.hostname.toLowerCase();
	const parts = url.pathname.split('/').filter(Boolean);
	let video: string | null = null;
	if (SHORT_HOSTS.has(host)) video = parts[0] ?? null;
	else if (HOSTS.has(host)) {
		if (parts[0] === 'watch') video = url.searchParams.get('v');
		else if (ID_PATHS.has(parts[0] ?? '')) video = parts[1] ?? null;
	} else return null;
	return video && VIDEO_ID.test(video) ? { kind: 'video', video } : { kind: 'other' };
}

/** The id of the song for a video. */
export function linkSongId(video: string): string {
	return `${LINK_SONG_PREFIX}${video}`;
}

/** The video a song added from a link is prepared from, or null for any other song. */
export function linkedVideo(song: Pick<Song, 'id'>): string | null {
	if (!song.id.startsWith(LINK_SONG_PREFIX)) return null;
	const video = song.id.slice(LINK_SONG_PREFIX.length);
	return VIDEO_ID.test(video) ? video : null;
}

/** The address MusicBrainz keeps for a video in its URL relationships. */
export function watchAddress(video: string): string {
	return `https://www.youtube.com/watch?v=${video}`;
}

/**
 * The recordings a MusicBrainz URL lookup (`/ws/2/url?resource=…&inc=recording-rels`) links to the
 * video, each once, audio recordings before those marked as videos: the audio one is the one the
 * catalogues sell, with the ISRC.
 */
export function recordingIdsFromUrl(value: unknown): string[] {
	const relations = (value as { relations?: unknown } | null)?.relations;
	if (!Array.isArray(relations)) return [];
	const audio: string[] = [];
	const video: string[] = [];
	for (const relation of relations) {
		const recording = (relation as { recording?: { id?: unknown; video?: unknown } } | null)?.recording;
		if (!recording || !isMbid(recording.id) || audio.includes(recording.id) || video.includes(recording.id)) continue;
		(recording.video === true ? video : audio).push(recording.id);
	}
	return [...audio, ...video];
}

/** A picture from the video (YouTube's own 320x180 still), for a song no catalogue has art for. */
export function videoPicture(video: string): string {
	return `https://i.ytimg.com/vi/${video}/mqdefault.jpg`;
}

/** Bracketed parts of a video title that only describe the upload, not the song. */
const NOISE =
	/\b(official|video|audio|lyrics?|visuali[sz]er|remaster(ed)?|4k|hd|hq|uhd|1080p|720p|m\/?v|clip|explicit|clean|color coded|full song|topic)\b/i;
/** The rest of a title from "ft.", "feat." or "featuring" on: the guest singers, then often more noise. */
const FEATURING = /\s*\b(ft\.?|feat\.?|featuring)\s.*$/i;
/** Plain words after the song's name that only describe the upload. */
const TAIL = /\s*\b(official\s+(music\s+)?(video|audio|lyric\s+video|visuali[sz]er)|lyric\s+video|lyrics|m\/v|mv|4k|hd)\s*$/i;
/** "Artist - Title", with any kind of dash between. */
const SPLIT = /\s+[-\u2013\u2014]\s+/;

/** Channel names often add these to the artist's name. */
function artistFromChannel(channel: string): string {
	return channel
		.trim()
		.replace(/\s*-\s*topic$/i, '')
		.replace(/vevo$/i, '')
		.replace(/\s+(official|music|tv|channel)$/i, '')
		.replace(/^official\s*/i, '')
		.trim();
}

function cleanTitle(title: string): string {
	let text = title.replace(/[([{【]([^)\]}】]*)[)\]}】]/g, (whole, inside: string) => (NOISE.test(inside) ? ' ' : whole));
	text = text.replace(FEATURING, '');
	for (let i = 0; i < 3; i++) text = text.replace(TAIL, '');
	return text.replace(/\s+/g, ' ').replace(/^["'\s]+|["'\s]+$/g, '').trim();
}

/**
 * The title and artist a video's own name suggests: "Artist - Title (Official Video)" gives both,
 * any other name gives the title and takes the artist from the channel. Words such as "Official
 * Video", "Lyrics", "4K Remaster" and guest singers after "ft." are taken off (our own rules,
 * from the titles of popular uploads).
 */
export function guessFromVideo(title: string, channel: string): { title: string; artist: string } {
	// Whatever follows " | " is about the upload ("Hello | Official Video").
	const name = title.split(/\s+\|\s+/)[0].trim();
	const fromChannel = artistFromChannel(channel);
	const topic = /\s-\s*topic$/i.test(channel.trim());
	const parts = topic ? [name] : name.split(SPLIT);
	if (parts.length >= 2 && parts[0].trim() && parts.slice(1).join(' - ').trim()) {
		const artist = cleanTitle(parts[0]);
		const song = cleanTitle(parts.slice(1).join(' - '));
		if (artist && song) return { title: song, artist };
	}
	return { title: cleanTitle(name) || name, artist: fromChannel || channel.trim() };
}

/** Loose form for comparing names: no case, accents or "&" against "and", and bracketed parts left out. */
function fold(text: string): string {
	return foldForSearch(text.replace(/&/g, ' and ').replace(/[([][^)\]]*[)\]]/g, ' ').replace(/\s+-\s+.*$/, ''));
}

/** True when the guessed names fit a catalogue song: the same title, and either artist name holds the other. */
export function fitsGuess(guess: { title: string; artist: string }, song: Pick<Song, 'title' | 'artist'>): boolean {
	const title = fold(guess.title);
	if (!title || title !== fold(song.title)) return false;
	const a = fold(guess.artist).replace(/\s+/g, '');
	const b = fold(song.artist).replace(/\s+/g, '');
	return !!a && !!b && (a.includes(b) || b.includes(a));
}

/** The song for a link from a song a catalogue knows: its names and art, with the link's id. */
function fromCatalogue(video: string, song: Song): Song {
	const linked: Song = { ...song, id: linkSongId(video) };
	delete linked.guessedLength;
	return linked;
}

/**
 * The song for a pasted video, or null when YouTube has no such video. Throws when YouTube could
 * not be asked, so the screen can offer to try again. `partial` hears when MusicBrainz could not
 * be asked, so the answer, found without it, is not kept for long.
 */
export async function songFromLink(
	video: string,
	videos: LinkedVideos,
	catalog: Pick<CatalogProvider, 'search' | 'get'>,
	options: { partial?: () => void } = {}
): Promise<Song | null> {
	const [details, known] = await Promise.all([
		videos.details(video),
		videos.recordings(video).catch(() => {
			options.partial?.();
			return [] as Song[];
		})
	]);
	if (!details) return null;
	const search = (words: string) => catalog.search(words).catch(() => [] as Song[]);
	const recording = known[0];
	if (recording) {
		const found = await search(`${recording.artist} ${recording.title}`);
		const same = found.find((song) => !!song.isrc && song.isrc === recording.isrc) ?? found.find((song) => fitsGuess(recording, song));
		if (same) return fromCatalogue(video, same);
		// The catalogue's copy by ISRC can be a reissue titled "(Remastered 2022)": its art and album
		// with MusicBrainz's own names, which lyrics are found by.
		const byIsrc = recording.isrc ? await catalog.get(`isrc:${recording.isrc}`).catch(() => undefined) : undefined;
		return fromCatalogue(video, byIsrc ? { ...byIsrc, title: recording.title, artist: recording.artist } : recording);
	}
	const guess = guessFromVideo(details.title, details.channel);
	const found = await search(`${guess.artist} ${guess.title}`);
	const match = found.find((song) => fitsGuess(guess, song));
	if (match) return fromCatalogue(video, match);
	const id = linkSongId(video);
	return {
		id,
		title: guess.title.slice(0, 200),
		artist: (guess.artist || details.channel || details.title).slice(0, 200),
		duration: GUESSED_SECONDS,
		guessedLength: true,
		art: videoPicture(video),
		colors: colorsFor(id)
	};
}

/** What /api/search answers for a link: the song, or why there is none. */
export type LinkAnswer = 'video' | 'not-video' | 'missing';
