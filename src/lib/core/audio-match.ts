import type { AudioCandidate, AudioSource } from './ports.ts';
import type { Song } from './songs.ts';

/**
 * Picks the original recording of a song from what an AudioSource found. The rules come from
 * the music sourcing decision (Trevor, 2026-12-03): prefer YouTube Music's official audio
 * ("Topic" uploads) over music videos, and reject anything whose length differs by more than a
 * few seconds, since a music video's intro or a live take would put the lyrics out of sync.
 */

export const MAX_DURATION_GAP_SECONDS = 3;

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
	'version'
];

export interface Match {
	candidate: AudioCandidate;
	score: number;
	reasons: string[];
}

export interface Rejection {
	candidate: AudioCandidate;
	reason: string;
}

function fold(text: string): string {
	return text
		.normalize('NFD')
		.replace(/\p{Diacritic}/gu, '')
		.toLowerCase()
		.replace(/&/g, ' and ')
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();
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

/** Scores one candidate, or says why it cannot be the original recording. */
export function scoreCandidate(song: Song, candidate: AudioCandidate): Match | Rejection {
	const isrcMatch = !!song.isrc && !!candidate.isrc && song.isrc.toUpperCase() === candidate.isrc.toUpperCase();
	const gap = Math.abs(candidate.duration - song.duration);
	if (gap > MAX_DURATION_GAP_SECONDS && !isrcMatch)
		return { candidate, reason: `Length differs by ${Math.round(gap)} seconds.` };
	for (const phrase of OTHER_VERSIONS)
		if (hasPhrase(candidate.title, phrase) && !hasPhrase(song.title, phrase))
			return { candidate, reason: `Looks like a different version ("${phrase}").` };

	const reasons: string[] = [];
	let score = 0;
	if (isrcMatch) {
		score += 100;
		reasons.push('Same ISRC');
	}
	const kindScore = { 'local-file': 50, 'official-audio': 40, other: 0, 'music-video': -20 }[candidate.kind];
	score += kindScore;
	reasons.push(`Kind: ${candidate.kind}`);
	const titleScore = overlap(song.title, candidate.title);
	const artistScore = overlap(song.artist, `${channelArtist(candidate.artist)} ${candidate.title}`);
	if (!isrcMatch && (titleScore < 0.5 || artistScore < 0.5))
		return { candidate, reason: 'Title or artist does not match.' };
	score += titleScore * 30 + artistScore * 20 + (1 - gap / MAX_DURATION_GAP_SECONDS) * 10;
	return { candidate, score, reasons };
}

/** The best candidate, or null with every rejection so the admin screen can say why. */
export function pickCandidate(
	song: Song,
	candidates: readonly AudioCandidate[]
): { match: Match | null; rejected: Rejection[] } {
	const matches: Match[] = [];
	const rejected: Rejection[] = [];
	for (const candidate of candidates) {
		const result = scoreCandidate(song, candidate);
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
	sources: readonly AudioSource[]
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
		const result = pickCandidate(song, candidates);
		if (result.match) return { source, match: result.match };
		rejected.push(...result.rejected);
	}
	return { source: null, rejected, errors };
}
