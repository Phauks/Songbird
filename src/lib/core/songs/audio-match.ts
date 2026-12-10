import type { AudioCandidate, AudioSource } from '../ports.ts';
import type { Song } from './songs.ts';
import { foldForSearch } from '../languages/text.ts';

/**
 * Picks the recording of a song to sing over from what an AudioSource found. Two modes:
 *
 * - Audio (the default, music sourcing decision, Trevor 2026-12-03): prefer YouTube Music's
 *   official audio ("Topic" uploads) and keep its length within a few seconds of the catalogue
 *   track, so the album recording is what gets processed.
 * - Video (Trevor, 2026-12-03): the stage shows the official music video, and the audio comes
 *   from that same upload so video and stems share one timeline. A video's intro, outro or
 *   skit makes it longer than the album track; that is fine, because lyrics are aligned to the
 *   downloaded audio itself, not to the catalogue's timings. A looser bound still rejects a
 *   different song that happens to share words with the title.
 */

export type MatchMode = 'audio' | 'video';

export const MAX_DURATION_GAP_SECONDS = 3;

/**
 * How far a music video's length may stray from the catalogue track. Our own estimate (not a
 * measured figure): intros and skits add up to a minute or so; videos are rarely shorter
 * than the track except for a trimmed fade.
 */
export const VIDEO_MAX_LONGER_SECONDS = 90;
export const VIDEO_MAX_SHORTER_SECONDS = 10;

const KIND_SCORES: Record<MatchMode, Record<AudioCandidate['kind'], number>> = {
	audio: { 'local-file': 50, 'official-audio': 40, other: 0, 'music-video': -20 },
	// A Topic upload is a still image of the album art, so it is only a fallback for video.
	video: { 'music-video': 50, 'local-file': 20, 'official-audio': 10, other: 0 }
};

/** Words that mark a different recording, unless the song's own title has them too. */
const OTHER_VERSIONS = [
	'live',
	'remix',
	'cover',
	'karaoke',
	'instrumental',
	'acoustic',
	'sped up',
	'slowed',
	'nightcore',
	'8d',
	'reverb',
	'demo',
	'edit',
	'version',
	// Re-uploads at another pitch or speed: "Down Tuned" is a whole step or more lower, so the
	// song is in another key (seen 2026-12-05 for "All I Want for Christmas Is You").
	'tuned',
	'pitched',
	'daycore',
	'bass boosted',
	'extended',
	'mashup',
	'medley',
	'parody',
	'loop',
	'1 hour'
];

/**
 * Version words that work both ways: when the song's own title has one, the catalogue track is
 * that version, so an upload without the word is the original or another take. Seen 2026-12-09
 * with music videos on: "Déjà Vu (Goldenloop Remix)", 168 seconds in the catalogue, was matched to
 * the original's upload of 227 seconds (inside the looser length bound for videos), so the remix's
 * lyrics ran out at 1:38 of a longer song. Words like "edit" and "version" stay one-way: a music
 * video of a "Radio Edit" track rarely says so in its title (our own judgement).
 */
const OWN_VERSIONS = ['live', 'remix', 'cover', 'karaoke', 'instrumental', 'acoustic', 'sped up', 'slowed', 'nightcore', 'demo', 'mashup', 'medley', 'parody'];

/**
 * Points for an upload on the artist's own channel (or its Topic channel), over a re-upload by
 * someone else of the same length. Our own choice: enough to beat a lyric channel's copy, less
 * than the gap between official audio and a music video.
 */
const OWN_CHANNEL_POINTS = 10;

export interface Match {
	candidate: AudioCandidate;
	score: number;
	reasons: string[];
}

export interface Rejection {
	candidate: AudioCandidate;
	reason: string;
}

/** Loose form for comparing titles and channel names; keeps every script's letters (text.ts). */
function fold(text: string): string {
	return foldForSearch(text.replace(/&/g, ' and '));
}

/** "Artist - Topic" is how YouTube Music names an artist's official audio channel. */
export function channelArtist(channel: string): string {
	return channel.replace(/\s*-\s*topic\s*$/i, '');
}

function words(text: string): Set<string> {
	return new Set(fold(text).split(' ').filter(Boolean));
}

/** Share of the song's words that the candidate also has, from 0 to 1. */
function overlap(expected: string, found: string): number {
	const want = words(expected);
	if (want.size === 0) return 0;
	const have = words(found);
	let shared = 0;
	for (const word of want) if (have.has(word)) shared++;
	return shared / want.size;
}

function hasPhrase(text: string, phrase: string): boolean {
	return ` ${fold(text)} `.includes(` ${phrase} `);
}

/** How well the length fits, from 1 (exact) to 0 (at the limit), or null when out of bounds. */
function lengthFit(song: Song, candidate: AudioCandidate, mode: MatchMode): number | null {
	const difference = candidate.duration - song.duration;
	if (mode === 'audio') {
		const gap = Math.abs(difference);
		return gap > MAX_DURATION_GAP_SECONDS ? null : 1 - gap / MAX_DURATION_GAP_SECONDS;
	}
	if (difference > VIDEO_MAX_LONGER_SECONDS || -difference > VIDEO_MAX_SHORTER_SECONDS) return null;
	return 1 - Math.abs(difference) / (difference >= 0 ? VIDEO_MAX_LONGER_SECONDS : VIDEO_MAX_SHORTER_SECONDS);
}

/** Scores one candidate, or says why it cannot be the recording to use. */
export function scoreCandidate(song: Song, candidate: AudioCandidate, mode: MatchMode = 'audio'): Match | Rejection {
	const isrcMatch = !!song.isrc && !!candidate.isrc && song.isrc.toUpperCase() === candidate.isrc.toUpperCase();
	const fit = lengthFit(song, candidate, mode);
	if (fit === null && !isrcMatch)
		return {
			candidate,
			reason: `Length differs by ${Math.round(Math.abs(candidate.duration - song.duration))} seconds.`
		};
	for (const phrase of OTHER_VERSIONS)
		if (hasPhrase(candidate.title, phrase) && !hasPhrase(song.title, phrase))
			return { candidate, reason: `Looks like a different version ("${phrase}").` };
	for (const phrase of OWN_VERSIONS)
		if (hasPhrase(song.title, phrase) && !hasPhrase(candidate.title, phrase))
			return { candidate, reason: `Looks like a different version (not "${phrase}").` };

	const reasons: string[] = [];
	let score = 0;
	if (isrcMatch) {
		score += 100;
		reasons.push('Same ISRC');
	}
	score += KIND_SCORES[mode][candidate.kind];
	reasons.push(`Kind: ${candidate.kind}`);
	const titleScore = overlap(song.title, candidate.title);
	const artistScore = overlap(song.artist, `${channelArtist(candidate.artist)} ${candidate.title}`);
	if (!isrcMatch && (titleScore < 0.5 || artistScore < 0.5))
		return { candidate, reason: 'Title or artist does not match.' };
	score += titleScore * 30 + artistScore * 20 + (fit ?? 0) * 10;
	if (fold(channelArtist(candidate.artist)) === fold(song.artist)) {
		score += OWN_CHANNEL_POINTS;
		reasons.push("Artist's own channel");
	}
	return { candidate, score, reasons };
}

/** The best candidate, or null with every rejection so the admin screen can say why. */
export function pickCandidate(
	song: Song,
	candidates: readonly AudioCandidate[],
	mode: MatchMode = 'audio'
): { match: Match | null; rejected: Rejection[] } {
	const matches: Match[] = [];
	const rejected: Rejection[] = [];
	for (const candidate of candidates) {
		const result = scoreCandidate(song, candidate, mode);
		if ('score' in result) matches.push(result);
		else rejected.push(result);
	}
	matches.sort((a, b) => b.score - a.score);
	return { match: matches[0] ?? null, rejected };
}

/**
 * Asks each source in order (a local folder of owned files first, then YouTube) and stops at
 * the first one with an acceptable match. A source that fails is skipped, not fatal.
 */
export async function findOriginal(
	song: Song,
	sources: readonly AudioSource[],
	mode: MatchMode = 'audio'
): Promise<{ source: AudioSource; match: Match } | { source: null; rejected: Rejection[]; errors: string[] }> {
	const rejected: Rejection[] = [];
	const errors: string[] = [];
	for (const source of sources) {
		let candidates: AudioCandidate[];
		try {
			candidates = await source.find(song);
		} catch (error) {
			errors.push(`${source.id}: ${error instanceof Error ? error.message : String(error)}`);
			continue;
		}
		const result = pickCandidate(song, candidates, mode);
		if (result.match) return { source, match: result.match };
		rejected.push(...result.rejected);
	}
	return { source: null, rejected, errors };
}
