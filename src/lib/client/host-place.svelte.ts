// The place the host screen shows (side menu, src/lib/core/host/places.ts). Kept for the browser
// tab, so a reload comes back to the same place. Parts that point the host at a card (the
// problems banner, Help) call `reveal`, which opens the card's place first, or Settings for the
// cards behind the Settings cog.
import { tick } from 'svelte';
import { browsing } from '#lib/client/browse.svelte.ts';
import { cardHome, parsePlace, type CardId, type PlaceId } from '#lib/core/host/places.ts';

const KEY = 'songbird.hostPlace';

class HostPlace {
	current = $state<PlaceId>('tonight');
	/** The Settings panel from the cog in the top bar is open. */
	settingsOpen = $state(false);

	/** Reads the place saved for this tab. */
	load() {
		try {
			this.current = parsePlace(sessionStorage.getItem(KEY));
		} catch {
			// Storage blocked: Tonight.
		}
	}

	/** Opens a place, closing any artist, album or song page or Settings in front of it. */
	go(place: PlaceId) {
		browsing.close();
		this.settingsOpen = false;
		this.current = place;
		try {
			sessionStorage.setItem(KEY, place);
		} catch {
			// Kept for this visit only.
		}
	}

	/** Opens the card's place or Settings, then scrolls the card into view and moves focus to it. */
	async reveal(card: CardId) {
		const home = cardHome(card);
		if (home === 'settings') this.settingsOpen = true;
		else this.go(home);
		await tick();
		const element = document.querySelector<HTMLElement>(`[data-card="${card}"]`);
		if (!element) return;
		element.scrollIntoView({ behavior: 'smooth', block: 'start' });
		element.focus({ preventScroll: true });
	}
}

export const hostPlace = new HostPlace();
