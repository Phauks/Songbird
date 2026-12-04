/**
 * The suggestion lists on the phone's For you tab (approved mockups, 2026-12-03). Two separate
 * engines (Trevor, 2026-12-03: what you would sing well and what you might like "could be
 * separate things"):
 *
 * - "You'd sing these well": voice fit only (fit.ts), from the singer's scored singing.
 * - "You might like": taste only, from favorites, history, tonight's songs and outside
 *   similarity and popularity. Voice fit shows as a badge but does not order this list.
 *
 * The room server gathers the candidates (songs it knows, plus outside ones it could find in the
 * catalogue) and this ranks them. The weights are our own first guesses. Pure TypeScript.
 */
import { foldForSearch } from '../languages/text.ts';
import type { Song } from '../songs/songs.ts';
import { fitSong, FIT_RULES, type FitResult, type FitRules } from './fit.ts';
import { summarizeVoice, type SingerVoice } from './singer-profile.ts';
import type { SongVocalProfile } from './song-profile.ts';

export interface Candidate {
	song: Song;
	/** library.ts songKey. */
	key: string;
	/** Measured (melody) or guessed range; null when not known yet. */
	profile: SongVocalProfile | null;
	/** How an outside source found it. */
	outside?: { kind: 'similar'; to: string; score: number } | { kind: 'popular'; listeners: number };
}

/** What one singer (or a duet together) has liked and sung. */
export interface Taste {
	/** Songs they hearted. */
	favorites: Set<string>;
	/** Artists of their favorites and songs they sang, folded name to display name, most recent first. */
	artists: Map<string, string>;
	/** Songs they sang before, with their best score when scored. */
	sung: Map<string, number | null>;
}

export type SuggestionReason =
	| { kind: 'fit' }
	| { kind: 'best'; score: number }
	| { kind: 'sung' }
	| { kind: 'favorite' }
	| { kind: 'artist'; artist: string }
	| { kind: 'similar'; artist: string }
	| { kind: 'tonight'; count: number }
	| { kind: 'popular' }
	| { kind: 'room'; fits: number; of: number };

/** How the fit looks, for the badge and the How it fits you page. */
export interface FitDetail {
	/** Share of the singing inside the (first) singer's comfortable range, at the suggested key and octave. */
	comfortShare: number;
	/** The song's lowest and highest notes for that singer, after key and octave. */
	bottom: number;
	top: number;
	/** The singer's own range. */
	floor: number;
	ceiling: number;
	comfort: { low: number; high: number };
}

export interface SuggestedSong {
	song: Song;
	key: string;
	fit: FitResult | null;
	detail: FitDetail | null;
	/** The song's range as written (5th to 95th percentile and where most of it sits). */
	range: { low: number; high: number; tessLow: number; tessHigh: number } | null;
	reason: SuggestionReason;
}

/** Weights for "You might like". Our own first guesses. */
export const TASTE_RULES = {
	favorite: 3,
	artist: 2.5,
	similar: 2,
	sung: 1,
	tonight: 1,
	tonightEach: 0.5,
	popular: 1,
	/** Guessed ranges (artist or voice type) count this much of a measured one on the fit list. */
	guess: 0.9
};

function rangeOf(profile: SongVocalProfile | null): SuggestedSong['range'] {
	if (!profile) return null;
	return { low: profile.low, high: profile.high, tessLow: profile.tessitura.low, tessHigh: profile.tessitura.high };
}

function detailOf(voice: SingerVoice, profile: SongVocalProfile, fit: FitResult): FitDetail | null {
	const summary = summarizeVoice(voice);
	if (!summary) return null;
	const shift = fit.keyShift + 12 * (fit.octaves[0] ?? 0);
	let inside = 0;
	for (const [k, s] of Object.entries(profile.pitchTime)) {
		const p = Number(k) + shift;
		if (p >= summary.comfort.low && p <= summary.comfort.high) inside += s;
	}
	return {
		comfortShare: profile.seconds > 0 ? Math.round((inside / profile.seconds) * 100) / 100 : 0,
		bottom: profile.low + shift,
		top: profile.high + shift,
		floor: summary.floor,
		ceiling: summary.ceiling,
		comfort: summary.comfort
	};
}

function fitOf(voices: readonly SingerVoice[], c: Candidate, rules: FitRules): { fit: FitResult | null; detail: FitDetail | null } {
	if (!c.profile || voices.length === 0) return { fit: null, detail: null };
	const fit = fitSong(voices, c.profile, rules);
	return { fit, detail: fit ? detailOf(voices[0], c.profile, fit) : null };
}

/** The score that orders the fit list: the fit, a little lower when the range is only a guess. */
function fitValue(fit: FitResult): number {
	return fit.source === 'melody' ? fit.score : fit.score * TASTE_RULES.guess;
}

function tasteOf(c: Candidate, taste: Taste, tonight: ReadonlyMap<string, number>): { value: number; reason: SuggestionReason } | null {
	const options: { value: number; reason: SuggestionReason }[] = [];
	if (taste.favorites.has(c.key)) options.push({ value: TASTE_RULES.favorite, reason: { kind: 'favorite' } });
	const artist = taste.artists.get(foldForSearch(c.song.artist));
	if (artist && !taste.sung.has(c.key) && !taste.favorites.has(c.key))
		options.push({ value: TASTE_RULES.artist, reason: { kind: 'artist', artist } });
	if (c.outside?.kind === 'similar')
		options.push({ value: TASTE_RULES.similar * Math.max(0, Math.min(1, c.outside.score)), reason: { kind: 'similar', artist: c.outside.to } });
	const count = tonight.get(c.key) ?? 0;
	if (count > 0) options.push({ value: TASTE_RULES.tonight + TASTE_RULES.tonightEach * (count - 1), reason: { kind: 'tonight', count } });
	if (c.outside?.kind === 'popular')
		options.push({ value: TASTE_RULES.popular * popularity(c.outside.listeners), reason: { kind: 'popular' } });
	if (taste.sung.has(c.key)) options.push({ value: TASTE_RULES.sung, reason: { kind: 'sung' } });
	if (options.length === 0) return null;
	options.sort((a, b) => b.value - a.value);
	// The strongest reason is shown; the others still add a little.
	const value = options[0].value + 0.25 * options.slice(1).reduce((sum, o) => sum + o.value, 0);
	return { value, reason: options[0].reason };
}

/** Listeners on a 0 to 1 scale: a million listeners or more is 1. */
function popularity(listeners: number): number {
	return Math.max(0, Math.min(1, Math.log10(Math.max(1, listeners)) / 6));
}

export interface RankInput {
	candidates: readonly Candidate[];
	/** One voice, or two for a duet (same key, each their own octave). Empty when not known yet. */
	voices: readonly SingerVoice[];
	taste: Taste;
	/** Times each song was sung in the room tonight. */
	tonight: ReadonlyMap<string, number>;
	/** Songs to leave out: "Not for me", and songs already in the queue for them. */
	hidden: ReadonlySet<string>;
	rules?: FitRules;
	/** Most songs per list. */
	limit: number;
}

export interface Shelves {
	well: SuggestedSong[];
	like: SuggestedSong[];
}

/** Both lists for one singer or a duet. A song is on one list at most, the fit list first. */
export function rankShelves(input: RankInput): Shelves {
	const rules = input.rules ?? FIT_RULES;
	const seen = new Set<string>();
	const scored = input.candidates
		.filter((c) => {
			if (input.hidden.has(c.key) || seen.has(c.key)) return false;
			seen.add(c.key);
			return true;
		})
		.map((c) => ({ c, ...fitOf(input.voices, c, rules), taste: tasteOf(c, input.taste, input.tonight) }));

	const well = scored
		.filter((s) => s.fit && s.fit.label !== 'out-of-reach')
		.sort(
			(a, b) =>
				Number(b.fit?.label === 'fits') - Number(a.fit?.label === 'fits') ||
				fitValue(b.fit as FitResult) - fitValue(a.fit as FitResult) ||
				(b.taste?.value ?? 0) - (a.taste?.value ?? 0)
		)
		.slice(0, input.limit)
		.map((s): SuggestedSong => {
			const best = input.taste.sung.get(s.c.key);
			return {
				song: s.c.song,
				key: s.c.key,
				fit: s.fit,
				detail: s.detail,
				range: rangeOf(s.c.profile),
				reason: typeof best === 'number' ? { kind: 'best', score: best } : { kind: 'fit' }
			};
		});
	const onWell = new Set(well.map((s) => s.key));

	const like = scored
		.filter((s) => s.taste && !onWell.has(s.c.key))
		.sort((a, b) => (b.taste?.value ?? 0) - (a.taste?.value ?? 0) || (b.fit?.score ?? 0) - (a.fit?.score ?? 0))
		.slice(0, input.limit)
		.map(
			(s): SuggestedSong => ({
				song: s.c.song,
				key: s.c.key,
				fit: s.fit,
				detail: s.detail,
				range: rangeOf(s.c.profile),
				reason: (s.taste as NonNullable<typeof s.taste>).reason
			})
		);
	return { well, like };
}

/**
 * "The room": songs that suit the most people singing tonight, each judged alone (one key for
 * the song, the best for that singer). The second list is what the room has been singing and
 * what is popular, with no one person's taste.
 */
export function rankRoom(input: {
	candidates: readonly Candidate[];
	voices: readonly SingerVoice[];
	tonight: ReadonlyMap<string, number>;
	rules?: FitRules;
	limit: number;
}): Shelves {
	const rules = input.rules ?? FIT_RULES;
	const seen = new Set<string>();
	const unique = input.candidates.filter((c) => !seen.has(c.key) && !!seen.add(c.key));
	const well = unique
		.filter((c) => c.profile && input.voices.length > 0)
		.map((c) => {
			const fits = input.voices.map((v) => fitSong([v], c.profile as SongVocalProfile, rules)).filter((f): f is FitResult => !!f);
			const count = fits.filter((f) => f.label === 'fits').length;
			const mean = fits.length ? fits.reduce((sum, f) => sum + f.score, 0) / fits.length : 0;
			return { c, count, mean, of: fits.length };
		})
		.filter((r) => r.count > 0)
		.sort((a, b) => b.count - a.count || b.mean - a.mean)
		.slice(0, input.limit)
		.map(
			(r): SuggestedSong => ({
				song: r.c.song,
				key: r.c.key,
				fit: null,
				detail: null,
				range: rangeOf(r.c.profile),
				reason: { kind: 'room', fits: r.count, of: r.of }
			})
		);
	const onWell = new Set(well.map((s) => s.key));
	const empty: Taste = { favorites: new Set(), artists: new Map(), sung: new Map() };
	const like = unique
		.filter((c) => !onWell.has(c.key))
		.map((c) => ({ c, taste: tasteOf(c, empty, input.tonight) }))
		.filter((r) => r.taste)
		.sort((a, b) => (b.taste?.value ?? 0) - (a.taste?.value ?? 0))
		.slice(0, input.limit)
		.map(
			(r): SuggestedSong => ({
				song: r.c.song,
				key: r.c.key,
				fit: null,
				detail: null,
				range: rangeOf(r.c.profile),
				reason: (r.taste as NonNullable<typeof r.taste>).reason
			})
		);
	return { well, like };
}
