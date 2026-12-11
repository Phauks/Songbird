// The place the host screen shows (side menu, src/lib/core/host/places.ts). Kept for the browser
// tab, so a reload comes back to the same place. Parts that point the host at a card (the
// problems banner, Help) call `reveal`, which opens the card's place first, and in a place made of
// sections (Settings, Games, Soundstage, Mics and speakers) the card's section.
import { tick } from 'svelte';
import { browsing } from '#lib/client/browse.svelte.ts';
import { parsePlace, placeOf, type CardId, type PlaceId } from '#lib/core/host/places.ts';
import { hostLevels, type HostLevel } from '#lib/core/navigation/back.ts';

const KEY = 'songbird.hostPlace';

/** A page of the library in Songs: Liked songs, History or one playlist. */
export type LibraryPage = { kind: 'liked' } | { kind: 'history' } | { kind: 'playlist'; id: string };

class HostPlace {
	current = $state<PlaceId>('queue');
	/** The open Settings section; none shows the list on narrow screens and the first section on wide ones. */
	settingsSection = $state<CardId | null>(null);
	/** The open Games section (a game or an extra); none shows the list on narrow screens and the first on wide ones. */
	gamesSection = $state<CardId | null>(null);
	/** The open Soundstage section, kept the same way. */
	tvSection = $state<CardId | null>(null);
	/** The open Mics and speakers section, kept the same way. */
	micsSection = $state<CardId | null>(null);
	/** The open library page in Songs; none shows the library's list. */
	library = $state<LibraryPage | null>(null);
	/** The Singers panel for the song on stage is open over the page. */
	singersOpen = $state(false);

	/** Reads the place saved for this tab. */
	load() {
		try {
			this.current = parsePlace(sessionStorage.getItem(KEY));
		} catch {
			// Storage blocked: Queue.
		}
	}

	/** Opens a place, closing any artist, album or song page in front of it. A place made of sections opens on its list. */
	go(place: PlaceId) {
		browsing.close();
		this.settingsSection = null;
		this.gamesSection = null;
		this.tvSection = null;
		this.micsSection = null;
		this.library = null;
		this.current = place;
		try {
			sessionStorage.setItem(KEY, place);
		} catch {
			// Kept for this visit only.
		}
	}

	/** Opens Songs on one library page. */
	openLibrary(page: LibraryPage) {
		this.go('songs');
		this.library = page;
	}

	/** The open section of the place in view, for places made of sections. */
	get section(): CardId | null {
		if (this.current === 'settings') return this.settingsSection;
		if (this.current === 'games') return this.gamesSection;
		if (this.current === 'tv') return this.tvSection;
		if (this.current === 'mics') return this.micsSection;
		return null;
	}

	/**
	 * The levels Back closes, outermost first (src/lib/core/navigation/back.ts). `narrow`: sections
	 * show one at a time over their list (kit/SectionsPlace.svelte, under 900px).
	 */
	levels(narrow: boolean): HostLevel[] {
		return hostLevels({
			away: this.current !== 'queue',
			section: narrow && this.section !== null,
			library: this.current === 'songs' && this.library !== null,
			pages: browsing.stack.length
		});
	}

	/** Closes the last level: a page, a section or library page, then the place, back to Queue. */
	up(narrow: boolean) {
		const last = this.levels(narrow).at(-1);
		if (last === 'page') browsing.back();
		else if (last === 'library') this.library = null;
		else if (last === 'section') {
			if (this.current === 'settings') this.settingsSection = null;
			if (this.current === 'games') this.gamesSection = null;
			if (this.current === 'tv') this.tvSection = null;
			if (this.current === 'mics') this.micsSection = null;
		} else if (last === 'place') this.go('queue');
	}

	/** Opens the card's place (and its Settings section), then scrolls the card into view and moves focus to it. */
	async reveal(card: CardId) {
		// Singers and the duet parts open over the page rather than being a card on it.
		if (card === 'whoSings' || card === 'parts') {
			this.singersOpen = true;
			return;
		}
		const home = placeOf(card);
		this.go(home);
		if (home === 'settings') this.settingsSection = card;
		if (home === 'games') this.gamesSection = card;
		if (home === 'tv') this.tvSection = card;
		if (home === 'mics') this.micsSection = card;
		await tick();
		const element = document.querySelector<HTMLElement>(`[data-card="${card}"]`);
		if (!element) return;
		element.scrollIntoView({ behavior: 'smooth', block: 'start' });
		element.focus({ preventScroll: true });
	}
}

export const hostPlace = new HostPlace();
