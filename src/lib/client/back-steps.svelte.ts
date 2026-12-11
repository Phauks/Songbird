// The back gesture and the browser's Back go up one level of the screen, never to the page that
// came before it, such as a sign-in or room-code page (Trevor, 2026-12-11). The rules and why
// entries are only added after a tap are in src/lib/core/navigation/back.ts.
import { onMount } from 'svelte';
import { entryLevel, historyMove, LEVEL_KEY, levelsToClose } from '#lib/core/navigation/back.ts';

/**
 * The level of the entry the page loaded on, read when this file loads: SvelteKit then replaces the
 * entry's state with its own as it opens the page, which drops the level (seen on a return from a
 * sign-in page, 2026-12-11), so the page puts it back.
 */
const levelAtLoad = typeof history === 'undefined' ? 0 : entryLevel(history.state);

export interface BackSteps {
	/** How many levels the screen is open past its home. */
	depth: () => number;
	/** Closes the screen's last level. */
	up: () => void;
}

/**
 * Keeps one history entry for each of the screen's levels, and goes up a level on Back. Call while
 * a page starts. It also loads the page again when the browser brings it back from its back/forward
 * cache, because the room, the account and the sign-in on it may have changed while it was away.
 */
export function backGoesUp(screen: BackSteps): void {
	/** A tap or key press since the last Back: Chrome keeps entries added now (see back.ts). */
	let touched = false;
	/** The level our own step back through history lands on, while it is on its way. */
	let landing: number | null = null;

	const level = () => entryLevel(history.state);

	function sync() {
		if (landing !== null) return;
		const move = historyMove(level(), screen.depth(), touched);
		if (!move) return;
		if ('add' in move) {
			for (const next of move.add) history.pushState({ ...(history.state ?? {}), [LEVEL_KEY]: next }, '');
		} else {
			landing = level() - move.back;
			history.go(-move.back);
		}
	}

	/** Closes an open sheet: a browser that does not close it on Back itself steps back in history instead. */
	function closeSheet(): boolean {
		const sheets = document.querySelectorAll<HTMLDialogElement>('dialog[open]');
		const top = sheets[sheets.length - 1];
		if (!top) return false;
		top.dispatchEvent(new Event('cancel', { cancelable: true }));
		return true;
	}

	onMount(() => {
		const touch = (event: Event) => {
			// Escape is not a user activation in Chrome, so entries added on it would be skipped.
			if (!event.isTrusted || (event instanceof KeyboardEvent && event.key === 'Escape')) return;
			touched = true;
			sync();
		};
		const popped = () => {
			const now = level();
			if (landing !== null) {
				const ours = landing === now;
				landing = null;
				if (ours) {
					sync();
					return;
				}
			}
			touched = false;
			if (closeSheet()) return;
			for (let close = levelsToClose(now, screen.depth()); close > 0; close--) screen.up();
		};
		const shown = (event: PageTransitionEvent) => {
			if (event.persisted) location.reload();
		};
		addEventListener('click', touch, true);
		addEventListener('keydown', touch, true);
		addEventListener('popstate', popped);
		addEventListener('pageshow', shown);
		if (levelAtLoad > 0 && level() === 0) history.replaceState({ ...(history.state ?? {}), [LEVEL_KEY]: levelAtLoad }, '');
		// After a reload or a return from a sign-in page: step back over levels the screen no longer shows.
		sync();
		return () => {
			removeEventListener('click', touch, true);
			removeEventListener('keydown', touch, true);
			removeEventListener('popstate', popped);
			removeEventListener('pageshow', shown);
		};
	});

	$effect(() => {
		screen.depth();
		sync();
	});
}
