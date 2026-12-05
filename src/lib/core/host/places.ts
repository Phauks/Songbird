/**
 * The host screen's places (approved side-menu mockup, option A, Trevor 2026-12-04:
 * https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1). The host page was one page about 18 screens
 * tall; each card now lives in one place, picked from a side menu (a bottom bar on phones).
 * Which card goes where is our own grouping of the cards. Setup is not a place: its cards open from
 * the Settings cog in the top bar (approved Settings cog mockup, Trevor 2026-12-04: "just add a cog
 * to the top right of the screen").
 */

export const PLACES = ['tonight', 'songs', 'sound', 'tv', 'games'] as const;
export type PlaceId = (typeof PLACES)[number];

/** Every card on the host screen, named by what it holds. */
export const CARDS = [
	'nowPlaying',
	'whoSings',
	'parts',
	'queue',
	'mix',
	'singerDevices',
	'guestPhotos',
	'charts',
	'likedSongs',
	'history',
	'suggestions',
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
	'languages',
	'updates'
] as const;
export type CardId = (typeof CARDS)[number];

/** The cards in each place, in the order they show. */
export const PLACE_CARDS: Readonly<Record<PlaceId, readonly CardId[]>> = {
	// The room itself: what is on stage, who sings and the queue.
	tonight: ['nowPlaying', 'whoSings', 'parts', 'queue', 'singerDevices', 'guestPhotos'],
	// Song search is the bar at the top of every place, so Songs holds what to sing next: charts
	// first (approved charts mockup, Trevor 2026-12-04), then Liked songs and History.
	songs: ['charts', 'likedSongs', 'history', 'suggestions'],
	// The mixer leads Sound (the song on stage is in the top bar, NowPlayingMini.svelte); even volume, the key and tempo settings
	// and Mic setup (computerMics) fold inside it, and Intros, breaks and length follows (approved
	// "Sound with the mixer" mockup, Trevor 2026-12-04: "Okay with top of sound").
	sound: ['mix', 'computerMics', 'trims'],
	tv: ['tvDisplay', 'stageLook', 'reading', 'facts'],
	games: ['scoring', 'partyGames']
};

/**
 * The cards behind the Settings cog, in the order they show. The join link, QR and guests are the
 * room menu in the top bar (RoomMenu.svelte), not a card. Audio processing changes how songs are
 * prepared, so it sits beside the rented GPU (approved "Sound with the mixer" mockup, 2026-12-04).
 */
export const SETTINGS_CARDS: readonly CardId[] = ['rentedGpu', 'audioProcessing', 'languages', 'updates'];

/** Where a card is: one of the places, or Settings. */
export function cardHome(card: CardId): PlaceId | 'settings' {
	return SETTINGS_CARDS.includes(card) ? 'settings' : placeOf(card);
}

/** The place a card lives in. */
export function placeOf(card: CardId): PlaceId {
	return PLACES.find((place) => PLACE_CARDS[place].includes(card)) ?? 'tonight';
}

/** A place from saved text; anything unknown is Tonight. */
export function parsePlace(text: string | null | undefined): PlaceId {
	return PLACES.find((place) => place === text) ?? 'tonight';
}

/** Places on a phone's bottom bar; the rest sit behind More. */
export const BAR_PLACES: readonly PlaceId[] = ['tonight', 'songs', 'sound', 'tv'];
