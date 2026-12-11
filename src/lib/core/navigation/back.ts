/**
 * The back gesture and the browser's Back go up one level in the app (Trevor, 2026-12-11: "Drag
 * to go back a page on the phone is bad for the app, because it tries to go back to login pages
 * and the like. Can we make that interaction just go up in navigation").
 *
 * Each screen is a stack of levels: on the host screen a place other than Queue, then a section or
 * a library page open in it, then artist, album and song pages; on a guest device a tab other than
 * Discover, then those pages, then About this song or the phone mic over them. Back closes the
 * last level. A sheet (kit/Sheet.svelte) is a `<dialog>`, which the browser itself closes on Back
 * (close requests, https://html.spec.whatwg.org/multipage/interaction.html#close-requests), so it
 * is not a level here.
 *
 * The page keeps one history entry for each level, with the level's number in the entry's state,
 * and one more under them for the screen's home (client/back-steps.svelte.ts). Back at home lands
 * on the page's first entry, the floor, and does nothing; Back again leaves the page. Chrome skips
 * Back over history entries a page added before anyone touched it
 * (https://chromium.googlesource.com/chromium/src/+/127.0.6533.99/docs/history_manipulation_intervention.md),
 * and after a Back it skips any entry added before the next touch, so entries are only added
 * right after a tap or a key press, never on their own.
 */

/** The level a history entry stands for, kept in its state under this name. 0 is the page's first entry. */
export const LEVEL_KEY = 'songbirdLevel';

/** Reads an entry's level from its state; an entry the app did not add is the floor. */
export function entryLevel(state: unknown): number {
	const level = (state as Record<string, unknown> | null)?.[LEVEL_KEY];
	return typeof level === 'number' && Number.isInteger(level) && level > 0 ? level : 0;
}

/** The entry that stands for a screen this many levels deep: its home is level 1, over the floor. */
export function levelFor(depth: number): number {
	return Math.max(0, depth) + 1;
}

/**
 * What history needs so its entry matches the screen: entries to add (only with a tap or key press
 * just made, see above) or entries to step back over (the screen went up by itself or by a tap on
 * its own Back button).
 */
export type HistoryMove = { add: number[] } | { back: number } | null;

export function historyMove(level: number, depth: number, touched: boolean): HistoryMove {
	const want = levelFor(depth);
	if (level > want) return { back: level - want };
	if (level < want && touched) return { add: Array.from({ length: want - level }, (_, i) => level + i + 1) };
	return null;
}

/** How many levels to close after Back lands on an entry of this level: none at the floor of a screen at home. */
export function levelsToClose(level: number, depth: number): number {
	return Math.max(0, depth - Math.max(0, level - 1));
}

/** One level of the host screen, outermost first. */
export type HostLevel = 'place' | 'section' | 'library' | 'page';

export interface HostView {
	/** A place other than Queue is open. */
	away: boolean;
	/**
	 * A section of Settings, Games, Soundstage or Mics and speakers is open over its list. Only on
	 * narrow screens: wide ones show the list beside a section, so moving between sections is not a level.
	 */
	section: boolean;
	/** A library page (Liked songs, History or a playlist) is open in Songs. */
	library: boolean;
	/** Artist, album and song pages and Discover's lists open over the place (client/browse.svelte.ts). */
	pages: number;
}

export function hostLevels(view: HostView): HostLevel[] {
	const levels: HostLevel[] = [];
	if (view.away) levels.push('place');
	if (view.section) levels.push('section');
	if (view.library) levels.push('library');
	for (let i = 0; i < view.pages; i++) levels.push('page');
	return levels;
}

/** One level of a guest device, outermost first. */
export type GuestLevel = 'tab' | 'page' | 'about' | 'mic';

export interface GuestView {
	/** A tab other than Discover (Liked songs, Sung, Standings). */
	away: boolean;
	pages: number;
	/** About this song covers the page. */
	about: boolean;
	/** The phone mic panel is open. */
	mic: boolean;
}

export function guestLevels(view: GuestView): GuestLevel[] {
	const levels: GuestLevel[] = [];
	if (view.away) levels.push('tab');
	for (let i = 0; i < view.pages; i++) levels.push('page');
	if (view.about) levels.push('about');
	if (view.mic) levels.push('mic');
	return levels;
}
