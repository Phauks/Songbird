/**
 * The leaderboard and awards, worked out from the night's tally (tally.ts) and the host's
 * settings (settings.ts). Screens call these; nothing here is stored. Pure TypeScript.
 */
import { normalizeName } from '../room/queue.ts';
import { crowdResult, votesPerSinger, type SongTally, type TallySinger } from './tally.ts';
import type { PartySettings } from './settings.ts';

/** Points for 1st, 2nd and 3rd within a round of turns, when ranking by placings. */
export const PLACING_POINTS = [3, 2, 1] as const;

export interface Standing {
	place: number;
	name: string;
	/** The number shown: a score, points, cheers, stars or thumbs, per `rankBy` and `score`. */
	value: number;
	/** The song behind the value, when one song gives it. */
	song: { title: string; artist: string } | null;
	songs: number;
}

const keyOf = (name: string) => normalizeName(name).toLowerCase();

/** Placing points per tally entry and singer, round by round (QueueEntry.round of the main singer). */
function placings(tally: readonly SongTally[]): Map<SongTally, Map<string, number>> {
	const byRound = new Map<number, { song: SongTally; singer: TallySinger; value: number }[]>();
	for (const song of tally)
		for (const singer of song.singers) {
			const value = singer.fair ?? singer.score;
			if (value === null) continue;
			const list = byRound.get(song.round) ?? [];
			list.push({ song, singer, value });
			byRound.set(song.round, list);
		}
	const points = new Map<SongTally, Map<string, number>>();
	for (const list of byRound.values()) {
		list.sort((a, b) => b.value - a.value);
		list.forEach((item, i) => {
			const map = points.get(item.song) ?? new Map<string, number>();
			map.set(keyOf(item.singer.name), PLACING_POINTS[i] ?? 0);
			points.set(item.song, map);
		});
	}
	return points;
}

/** The night's ranking, best first. People with nothing to rank by are left out. */
export function standings(tally: readonly SongTally[], party: Pick<PartySettings, 'rankBy' | 'score'>): Standing[] {
	const points = party.score === 'placings' ? placings(tally) : null;
	const people = new Map<string, { name: string; items: { value: number; song: SongTally }[]; cheers: number; first: number; songs: number }>();
	// Oldest first, so "first" is when someone first sang and the newest spelling of a name wins.
	for (const song of [...tally].reverse())
		for (const singer of song.singers) {
			const key = keyOf(singer.name);
			const person = people.get(key) ?? { name: singer.name, items: [], cheers: 0, first: song.at, songs: 0 };
			person.name = singer.name;
			person.songs++;
			person.cheers += song.cheers;
			const value = songValue(song, singer, party, points);
			if (value !== null) person.items.push({ value, song });
			people.set(key, person);
		}
	const ranked: (Omit<Standing, 'place'> & { cheers: number; first: number })[] = [];
	for (const person of people.values()) {
		const { items } = person;
		if (party.rankBy === 'cheers') {
			if (person.cheers > 0) ranked.push({ name: person.name, value: person.cheers, song: null, songs: person.songs, cheers: person.cheers, first: person.first });
			continue;
		}
		if (!items.length) continue;
		const sorted = [...items].sort((a, b) => b.value - a.value);
		const best = sorted[0];
		let value = best.value;
		let song: Standing['song'] = { title: best.song.title, artist: best.song.artist };
		if (party.rankBy === 'top3') {
			const top = sorted.slice(0, 3);
			value = Math.round((top.reduce((total, item) => total + item.value, 0) / top.length) * 10) / 10;
			if (top.length > 1) song = null;
		} else if (party.rankBy === 'total') {
			value = Math.round(sorted.reduce((total, item) => total + item.value, 0) * 10) / 10;
			if (sorted.length > 1) song = null;
		}
		ranked.push({ name: person.name, value, song, songs: person.songs, cheers: person.cheers, first: person.first });
	}
	// Ties: more cheers first, then whoever sang first (design, "Fairness").
	ranked.sort((a, b) => b.value - a.value || b.cheers - a.cheers || a.first - b.first);
	return ranked.map(({ cheers: _cheers, first: _first, ...rest }, i) => ({ ...rest, place: i + 1 }));
}

function songValue(
	song: SongTally,
	singer: TallySinger,
	party: Pick<PartySettings, 'rankBy' | 'score'>,
	points: Map<SongTally, Map<string, number>> | null
): number | null {
	if (party.rankBy === 'votes') return crowdResult(song, votesPerSinger(song) ? song.singers.indexOf(singer) : undefined)?.value ?? null;
	if (party.rankBy === 'cheers') return null;
	if (points) return points.get(song)?.get(keyOf(singer.name)) ?? null;
	return party.score === 'fair' ? (singer.fair ?? singer.score) : singer.score;
}

export const AWARDS = ['steadiest', 'on-beat', 'vibrato', 'crowd', 'bravest'] as const;
export type AwardKind = (typeof AWARDS)[number];

export interface Award {
	kind: AwardKind;
	name: string;
	song: { title: string; artist: string };
}

/** Vibrato shorter than this over a song does not win "Best vibrato" (seconds; our own floor). */
const VIBRATO_MIN = 1;

/**
 * Titles so more people win something: the steadiest singer, the one most on the beat, the most
 * vibrato, the crowd's favorite (best stars with at least two votes, else most cheers), and the
 * bravest: whoever sang the most songs with a twist (twists.ts).
 */
export function awards(tally: readonly SongTally[]): Award[] {
	const out: Award[] = [];
	const best = (pick: (s: TallySinger) => number | undefined, floor: number, kind: AwardKind) => {
		let top: { value: number; name: string; song: SongTally } | null = null;
		for (const song of tally)
			for (const singer of song.singers) {
				const value = pick(singer);
				if (value === undefined || value < floor) continue;
				if (!top || value > top.value) top = { value, name: singer.name, song };
			}
		if (top) out.push({ kind, name: top.name, song: { title: top.song.title, artist: top.song.artist } });
	};
	best((s) => s.steadiness, 0.01, 'steadiest');
	best((s) => s.timing, 0.01, 'on-beat');
	best((s) => s.vibrato, VIBRATO_MIN, 'vibrato');
	// A battle song with everyone singing has votes for each singer; other songs, one set for all.
	let crowd: { score: number; song: SongTally; names: string[] } | null = null;
	for (const song of tally) {
		const groups = votesPerSinger(song)
			? song.singers.map((singer, slot) => ({ result: crowdResult(song, slot), names: [singer.name] }))
			: [{ result: crowdResult(song), names: song.singers.map((singer) => singer.name) }];
		for (const { result, names } of groups) {
			const score = result && result.count >= 2 ? 1000 + result.value : song.cheers;
			if (score > 0 && (!crowd || score > crowd.score)) crowd = { score, song, names };
		}
	}
	if (crowd)
		for (const name of crowd.names) out.push({ kind: 'crowd', name, song: { title: crowd.song.title, artist: crowd.song.artist } });
	// Bravest: most twisted songs; on a tie, whoever got there first. Tally is newest first.
	const brave = new Map<string, { name: string; count: number; reached: number; song: SongTally }>();
	for (const [index, song] of [...tally].reverse().entries())
		if (song.twist)
			for (const singer of song.singers) {
				const key = keyOf(singer.name);
				const had = brave.get(key);
				brave.set(key, { name: singer.name, count: (had?.count ?? 0) + 1, reached: index, song });
			}
	let bravest: { name: string; count: number; reached: number; song: SongTally } | null = null;
	for (const one of brave.values()) if (!bravest || one.count > bravest.count || (one.count === bravest.count && one.reached < bravest.reached)) bravest = one;
	if (bravest) out.push({ kind: 'bravest', name: bravest.name, song: { title: bravest.song.title, artist: bravest.song.artist } });
	return out;
}
