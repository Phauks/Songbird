/**
 * The host screen's places (approved side-menu mockup, option A, Trevor 2026-12-04:
 * https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1). The host page was one page about 18 screens
 * tall; each card now lives in one place, picked from a side menu (a bottom bar on phones).
 * Which card goes where is our own grouping of the cards.
 */

export const PLACES = ['tonight', 'songs', 'sound', 'tv', 'games', 'setup'] as const;
export type PlaceId = (typeof PLACES)[number];

/** Every card on the host screen, named by what it holds. */
export const CARDS = [
	'nowPlaying',
	'whoSings',
	'parts',
	'queue',
	'problems',
	'mix',
	'singerDevices',
	'guestPhotos',
	'addSong',
	'library',
	'suggestions',
	'even',
	'keyTempo',
	'audioProcessing',
	'trims',
	'computerMics',
	'tvDisplay',
	'stageLook',
	'reading',
	'facts',
	'scoring',
	'partyGames',
	'rentedGpu',
	'storage',
	'guestsJoining',
	'languages',
	'controller',
	'updates'
] as const;
export type CardId = (typeof CARDS)[number];

/** The cards in each place, in the order they show. */
export const PLACE_CARDS: Readonly<Record<PlaceId, readonly CardId[]>> = {
	// The night itself: what is on stage, who sings, the queue and the live mix.
	tonight: ['nowPlaying', 'whoSings', 'parts', 'queue', 'problems', 'mix', 'singerDevices', 'guestPhotos'],
	songs: ['addSong', 'library', 'suggestions'],
	sound: ['even', 'keyTempo', 'trims', 'audioProcessing', 'computerMics'],
	tv: ['tvDisplay', 'stageLook', 'reading', 'facts'],
	games: ['scoring', 'partyGames'],
	setup: ['rentedGpu', 'storage', 'guestsJoining', 'languages', 'controller', 'updates']
};

/** The place a card lives in. */
export function placeOf(card: CardId): PlaceId {
	return PLACES.find((place) => PLACE_CARDS[place].includes(card)) ?? 'tonight';
}

/** A place from saved text; anything unknown is Tonight. */
export function parsePlace(text: string | null | undefined): PlaceId {
	return PLACES.find((place) => place === text) ?? 'tonight';
}

/** The place before or after this one, wrapping round, for a controller's bumpers. */
export function stepPlace(place: PlaceId, step: 1 | -1): PlaceId {
	const index = PLACES.indexOf(place);
	return PLACES[(index + step + PLACES.length) % PLACES.length];
}

/** Places on a phone's bottom bar; the rest sit behind More. */
export const BAR_PLACES: readonly PlaceId[] = ['tonight', 'songs', 'sound', 'tv'];

/** One card in the setting search, with the words shown on it: its title, then its setting names. */
export interface SettingWords {
	card: CardId;
	words: readonly string[];
}

export interface SettingMatch {
	card: CardId;
	place: PlaceId;
	/** The words that matched: the card title, or the setting name inside it. */
	label: string;
	/** True when the match is a setting inside the card, not the card's title. */
	inside: boolean;
}

/**
 * Folds case and accents so "musica" finds "Música" and "ÉCRAN" finds "écran" (Spanish and other
 * languages, docs/languages.md).
 */
export function foldText(text: string): string {
	return text
		.normalize('NFD')
		.replace(/\p{M}/gu, '')
		.toLocaleLowerCase()
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * Settings whose words hold every word typed, best first: a card title before a setting inside
 * a card, and a match at the start of a word before one in the middle. Each card shows once.
 */
export function findSettings(index: readonly SettingWords[], query: string, limit = 8): SettingMatch[] {
	const terms = foldText(query).split(' ').filter(Boolean);
	if (!terms.length) return [];
	const scored: { match: SettingMatch; score: number; order: number }[] = [];
	index.forEach((entry, order) => {
		let best: { label: string; score: number; inside: boolean } | null = null;
		entry.words.forEach((label, position) => {
			const folded = foldText(label);
			if (!terms.every((term) => folded.includes(term))) return;
			const atWordStart = terms.every((term) => folded.startsWith(term) || folded.includes(` ${term}`));
			const score = (position === 0 ? 0 : 2) + (atWordStart ? 0 : 1);
			if (!best || score < best.score) best = { label, score, inside: position > 0 };
		});
		if (best) {
			const found: { label: string; score: number; inside: boolean } = best;
			scored.push({ match: { card: entry.card, place: placeOf(entry.card), label: found.label, inside: found.inside }, score: found.score, order });
		}
	});
	return scored
		.sort((a, b) => a.score - b.score || a.order - b.order)
		.slice(0, limit)
		.map((item) => item.match);
}
