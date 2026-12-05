/**
 * The host screen's places (approved side-menu mockup, option A, Trevor 2026-12-04:
 * https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1). The host page was one page about 18 screens
 * tall; each card now lives in one place, picked from a side menu (a bottom bar on phones).
 * Which card goes where is our own grouping of the cards. Settings is the last place: a list of
 * sections, one open at a time (approved Settings mockup, Trevor 2026-12-05: "B is better long
 * term, but it needs to look better", https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1#page-settingsab).
 */

export const PLACES = ['tonight', 'songs', 'discover', 'sound', 'tv', 'games', 'settings'] as const;
/**
 * Help sits at the foot of the side menu (in More on phones) but opens like any other place, in the
 * page (Trevor, 2026-12-05: "help shouldn't be a right side bar thing, it should open like any other
 * page").
 */
export const ALL_PLACES = [...PLACES, 'help'] as const;
export type PlaceId = (typeof ALL_PLACES)[number];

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
	'soundSettings',
	'queueSettings',
	'trims',
	'computerMics',
	'tvDisplay',
	'stageLook',
	'reading',
	'facts',
	'standings',
	'scoring',
	'partyGames',
	'rentedGpu',
	'languages',
	'about'
] as const;
export type CardId = (typeof CARDS)[number];

/** The cards in each place, in the order they show. */
export const PLACE_CARDS: Readonly<Record<PlaceId, readonly CardId[]>> = {
	// The room itself: what is on stage and what comes next (Trevor, 2026-12-05). Singers (whoSings,
	// with the duet parts) open over the page from the player; Singer devices are in Sound and Guest
	// photos in Soundstage.
	tonight: ['nowPlaying', 'whoSings', 'parts', 'queue'],
	// Song search is the bar at the top of every place. Songs holds the room's own lists: Liked
	// songs, History and playlists (Trevor, 2026-12-05: "songs should be devoted to history, liked
	// songs, and playlists").
	songs: ['likedSongs', 'history'],
	// Lists nobody in the room made, after suggestions for the room: Charts, then editor playlists
	// and genres (approved Discover mockup, Trevor 2026-12-05).
	discover: ['charts'],
	// Sound is the mixer (the song on stage is in the top bar, NowPlayingMini.svelte): only what the
	// host changes during a song ("Okay with top of sound", Trevor 2026-12-04), then Singer devices
	// (Trevor, 2026-12-05). Its settings live in Settings.
	sound: ['mix', 'singerDevices'],
	tv: ['tvDisplay', 'stageLook', 'guestPhotos', 'reading', 'facts'],
	// Standings first while a game has them, as guests have them (Trevor, 2026-12-05: "any page the
	// guest has access to, the host should have access to").
	games: ['standings', 'scoring', 'partyGames'],
	// One section at a time, picked from a list (SettingsPlace.svelte). The join link, QR and guests
	// are the room menu in the top bar, not a section. Audio processing changes how songs are
	// prepared, so it sits beside the rented GPU; suggestions moved here too (Trevor, 2026-12-05:
	// "suggestions should move into settings"). Every setting the host sets once comes first: the
	// sound (even volume, key and tempo), the mics (Mic setup and each mic), intros and breaks, and
	// the queue, so the mixer and queue keep only live controls (approved "One place for settings"
	// mockup, Trevor 2026-12-05: "all advanced settings should be combined together", then "perfect";
	// https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro).
	settings: ['soundSettings', 'computerMics', 'trims', 'queueSettings', 'languages', 'rentedGpu', 'audioProcessing', 'suggestions', 'about'],
	// Help is its own page of topics, reports and checks (HelpView.svelte), not cards.
	help: []
};

/** The place a card lives in. */
export function placeOf(card: CardId): PlaceId {
	return PLACES.find((place) => PLACE_CARDS[place].includes(card)) ?? 'tonight';
}

/** A place from saved text; anything unknown is Tonight. */
export function parsePlace(text: string | null | undefined): PlaceId {
	return ALL_PLACES.find((place) => place === text) ?? 'tonight';
}

/** Places on a phone's bottom bar; the rest sit behind More. */
export const BAR_PLACES: readonly PlaceId[] = ['tonight', 'songs', 'discover', 'sound'];
