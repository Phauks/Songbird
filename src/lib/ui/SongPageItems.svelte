<script lang="ts">
	// The "Go to" choices of every song's "..." menu: the song, its artist and its album, without
	// the page already open (Trevor, 2026-12-05: "from any song, album, or artist, the ... menu
	// should allow you to see those pages if you are not on those pages"). One part, so search,
	// charts, the queue, now playing and the library all offer the same choices. Draws nothing for
	// songs with no pages (not from the catalogue).
	import type { Song } from '#lib/core/songs/songs.ts';
	import { browsing, hasSongPage, type BrowseKind } from '#lib/client/browse.svelte.ts';
	import { Disc3, Music, UserRound } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		song,
		pick,
		here,
		divider = true,
		onopen
	}: {
		song: Song;
		/** The menu's own pick (kit/Menu.svelte): closes the menu, then runs the choice. */
		pick: (run: () => void) => void;
		/** The page the menu is on, left out of the choices. */
		here?: BrowseKind;
		/** A line above the choices, to set them apart from the menu's others. */
		divider?: boolean;
		/** Called before a page opens, for example to close the search results. */
		onopen?: () => void;
	} = $props();

	const current = $derived(browsing.current);
	/** The page open now, when it is this song's own page, its artist's or its album's. */
	const on = $derived(here ?? (current?.kind === 'song' && current.id === song.id ? 'song' : undefined));

	function open(kind: BrowseKind) {
		onopen?.();
		if (kind === 'song') browsing.open({ kind, id: song.id });
		else void browsing.openFrom(song, kind);
	}
</script>

{#if hasSongPage(song)}
	{#if divider}<hr />{/if}
	{#if on !== 'song'}
		<button role="menuitem" onclick={() => pick(() => open('song'))}><Music size={18} aria-hidden="true" />{m.song_open_page()}</button>
	{/if}
	{#if on !== 'artist'}
		<button role="menuitem" onclick={() => pick(() => open('artist'))}><UserRound size={18} aria-hidden="true" />{m.song_open_artist()}</button>
	{/if}
	{#if on !== 'album'}
		<button role="menuitem" onclick={() => pick(() => open('album'))}><Disc3 size={18} aria-hidden="true" />{m.song_open_album()}</button>
	{/if}
{/if}
