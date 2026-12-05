<script lang="ts">
	// A song's "..." menu in search and on artist, album and song pages (approved "Add menu and
	// browsing" mockup, Trevor 2026-12-04: https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-browse).
	// The host can add to the front of the queue; everyone can like the song, save it to a playlist
	// (SavePlaylistSheet.svelte) and open its pages.
	import type { Song } from '#lib/core/songs/songs.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import { browsing, hasSongPage, type BrowseKind } from '#lib/client/browse.svelte.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import Menu from '#lib/ui/kit/Menu.svelte';
	import { Disc3, Heart, HeartOff, ListPlus, ListStart, Music, UserRound } from '#lib/ui/icons.ts';
	import { playlistSave } from '#lib/client/playlists.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		song,
		actions,
		here,
		look = 'boxed',
		onopen
	}: {
		song: Song;
		actions: SongActions;
		/** The kind of page the row is on, whose "Open" choice would lead back to the same page. */
		here?: BrowseKind;
		look?: 'ghost' | 'boxed';
		/** Called before a page opens, for example to close the search results. */
		onopen?: () => void;
	} = $props();

	const liked = $derived(actions.liked(song));
	const pages = $derived(hasSongPage(song));

	function open(kind: BrowseKind) {
		onopen?.();
		if (kind === 'song') browsing.open({ kind, id: song.id });
		else void browsing.openFrom(song, kind);
	}
</script>

<Menu label={m.song_more_label({ title: song.title })} {look}>
	{#snippet head()}
		<SongArt {song} size={44} radius={10} />
		<span class="text">
			<strong dir="auto">{song.title}</strong>
			<span dir="auto">{song.album ? m.song_line_album({ artist: song.artist, album: song.album }) : song.artist}</span>
		</span>
	{/snippet}
	{#snippet children(pick)}
		{#if actions.host}
			<button role="menuitem" onclick={() => pick(() => actions.add(song, true))}><ListStart size={18} aria-hidden="true" />{m.song_add_front()}</button>
			<hr />
		{/if}
		{#if liked}
			<button role="menuitem" onclick={() => pick(() => actions.like(song, false))}><HeartOff size={18} aria-hidden="true" />{m.queue_unlike()}</button>
		{:else}
			<button role="menuitem" onclick={() => pick(() => actions.like(song, true))}><Heart size={18} aria-hidden="true" />{m.queue_like()}</button>
		{/if}
		<button role="menuitem" onclick={() => pick(() => playlistSave.open(song))}><ListPlus size={18} aria-hidden="true" />{m.song_save_playlist()}</button>
		{#if pages}
			<hr />
			{#if here !== 'song'}
				<button role="menuitem" onclick={() => pick(() => open('song'))}><Music size={18} aria-hidden="true" />{m.song_open_page()}</button>
			{/if}
			{#if here !== 'artist'}
				<button role="menuitem" onclick={() => pick(() => open('artist'))}><UserRound size={18} aria-hidden="true" />{m.song_open_artist()}</button>
			{/if}
			{#if here !== 'album'}
				<button role="menuitem" onclick={() => pick(() => open('album'))}><Disc3 size={18} aria-hidden="true" />{m.song_open_album()}</button>
			{/if}
		{/if}
	{/snippet}
</Menu>

<style>
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.text span {
		color: var(--muted);
		font-size: var(--text-small);
	}
</style>
