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
	'likedSongs',
	'history',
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
	// Song search is the bar at the top of every place, so Songs holds what to sing next.
	songs: ['likedSongs', 'history', 'suggestions'],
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
