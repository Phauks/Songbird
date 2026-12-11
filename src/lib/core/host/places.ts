/**
 * The host screen's places (approved side-menu mockup, option A, Trevor 2026-12-04:
 * https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1). The host page was one page about 18 screens
 * tall; each card now lives in one place, picked from a side menu (a bottom bar on phones).
 * Which card goes where is our own grouping of the cards. Settings is the last place: a list of
 * sections, one open at a time (approved Settings mockup, Trevor 2026-12-05: "B is better long
 * term, but it needs to look better", https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1#page-settingsab).
 */

export const PLACES = ['queue', 'songs', 'discover', 'mixer', 'mics', 'tv', 'games', 'settings'] as const;
/**
 * The places in groups, with a thin line between groups in the side menu (Trevor, 2026-12-10: "can
 * we add slight lines or delineations in the left sidebar so that the sections make more sense when
 * closed?"). The grouping is our own: the songs (the queue and where songs come from), the show
 * (its sound and its screen), then Games.
 */
export const PLACE_GROUPS = [['queue', 'songs', 'discover'], ['mixer', 'mics', 'tv'], ['games']] as const satisfies readonly (readonly (typeof PLACES)[number][])[];
/**
 * Places pinned to the foot of the side menu, under the groups (Trevor, 2026-12-10: "i think
 * settings should get pinned to the bottom part of the left side bar, and help reimplemented into
 * it"). Help is a section of Settings, not a place of its own.
 */
export const FOOT_PLACES = ['settings'] as const satisfies readonly (typeof PLACES)[number][];
export type PlaceId = (typeof PLACES)[number];

/** Every card on the host screen, named by what it holds. */
export const CARDS = [
	'nowPlaying',
	'whoSings',
	'parts',
	'queue',
	'mix',
	'keyTempo',
	'mics',
	'singerDevices',
	'charts',
	'likedSongs',
	'history',
	'suggestions',
	'soundSettings',
	'queueSettings',
	'lyricsSettings',
	'songParts',
	'trims',
	'computerMics',
	'speakers',
	'screens',
	'tvDisplay',
	'stageLook',
	'reading',
	'facts',
	'battle',
	'roulette',
	'teams',
	'king',
	'leaderboard',
	'crowdVote',
	'twists',
	'awards',
	'fairness',
	'standings',
	'scoring',
	'account',
	'accountDevices',
	'rentedGpu',
	'languages',
	'sideMenu',
	'help',
	'about'
] as const;
export type CardId = (typeof CARDS)[number];

/** The cards in each place, in the order they show. */
export const PLACE_CARDS: Readonly<Record<PlaceId, readonly CardId[]>> = {
	// The queue alone (Trevor, 2026-12-06: "the room just becomes the queue"). The song on stage is
	// in the top bar; its player is in Mixer.
	queue: ['queue'],
	// Song search is the bar at the top of every place. Songs holds the room's own lists: Liked
	// songs, History and playlists (Trevor, 2026-12-05: "songs should be devoted to history, liked
	// songs, and playlists").
	songs: ['likedSongs', 'history'],
	// Lists nobody in the room made, after suggestions for the room: Charts, then editor playlists
	// and genres (approved Discover mockup, Trevor 2026-12-05).
	discover: ['charts'],
	// Mixer is everything the host touches during a song, sized so that all of it fits one laptop
	// screen: the player, the song faders and Key and tempo (Trevor, 2026-12-06: "move the song
	// controls into Sound, which becomes Mixer" and "on my laptop, i could see all controls";
	// approved mockup in /mnt/project-files/songbird/screens/queue-mixer/v2/). Singers and the duet
	// parts open over the page from the player. Its settings live in Settings.
	mixer: ['nowPlaying', 'whoSings', 'parts', 'mix', 'keyTempo'],
	// Mics and speakers, one section at a time like Settings (Trevor, 2026-12-10: "mics should use
	// same as well. combine with a speakers setting area perhaps?"): the mic cards, Mic setup and
	// Singer devices, then the devices that play the song and Speaker tone. Mic setup and Speaker
	// tone came from Settings. Mics has been a place of its own since 2026-12-06 ("move microphone
	// and singer devices to a separate left sidebar area"). MicsPlace.svelte.
	mics: ['mics', 'computerMics', 'singerDevices', 'speakers', 'soundSettings'],
	// One section at a time, like Settings (Trevor, 2026-12-10: "revise soundstage to use similar
	// format as settings and games"). Screens first: the screens that show the Soundstage, added by
	// their code (approved mockup, Trevor 2026-12-06, https://claude.ai/artifact/VLWfT6pyeUxzx12P2t55zp).
	// SoundstagePlace.svelte.
	tv: ['screens', 'tvDisplay', 'stageLook', 'reading', 'facts'],
	// One section at a time, picked from a list, like Settings (Trevor, 2026-12-10: "it becomes
	// like a setting nav, with picking on the left ... and details on the right"). Every game and
	// extra is a section with its own switch in the list, and there is no switch for the whole of
	// Games ("why not just have the individual games toggled on or off?"). Standings is here as
	// guests have it (Trevor, 2026-12-05: "any page the guest has access to, the host should have
	// access to"). GamesPlace.svelte.
	games: ['battle', 'roulette', 'teams', 'king', 'leaderboard', 'crowdVote', 'twists', 'awards', 'fairness', 'standings'],
	// One section at a time, picked from a list (kit/SectionsPlace.svelte). The join link, QR and guests
	// are the room menu in the top bar, not a section. Audio processing changes how songs are
	// prepared, so it sits beside the rented GPU; suggestions moved here too (Trevor, 2026-12-05:
	// "suggestions should move into settings"). Every setting the host sets once comes first: intros
	// and breaks, and the queue, so the mixer and queue keep only live controls (approved "One place
	// for settings" mockup, Trevor 2026-12-05: "all advanced settings should be combined together",
	// then "perfect"; https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro). Mic setup and Speaker tone
	// were here until they joined Mics and speakers (2026-12-10).
	// Lyrics (Word timing) follows the queue (mockup "Lyric timing source setting", 2026-12-07).
	// Pitch and scoring is set once and works without any game, so it left Games for here (Games
	// layout mockup, 2026-12-10). Side menu (collapse to icons, open on hover) is about this screen
	// on this device, so it follows Languages (collapsible side menu mockup, 2026-12-10).
	// Help (topics, reports and checks, HelpView.svelte) is a section here too, beside About (Trevor,
	// 2026-12-10: "help reimplemented into it"). Account and Signed-in devices come first, above a line
	// (approved accounts mockup, Trevor 2026-12-11: https://claude.ai/artifact/8BcGeQmH2R9U92epbQXPHZ;
	// devices as a section of their own, "looks good").
	settings: ['account', 'accountDevices', 'trims', 'queueSettings', 'lyricsSettings', 'songParts', 'scoring', 'languages', 'sideMenu', 'rentedGpu', 'suggestions', 'help', 'about']
};

/** The place a card lives in. */
export function placeOf(card: CardId): PlaceId {
	return PLACES.find((place) => PLACE_CARDS[place].includes(card)) ?? 'queue';
}

/** A place from saved text; anything unknown is Queue. */
export function parsePlace(text: string | null | undefined): PlaceId {
	return PLACES.find((place) => place === text) ?? 'queue';
}

/** Places on a phone's bottom bar; the rest sit behind More. */
export const BAR_PLACES: readonly PlaceId[] = ['queue', 'songs', 'discover', 'mixer'];
