<script lang="ts">
	// A song's "..." menu in search and on artist, album and song pages (approved "Add menu and
	// browsing" mockup, Trevor 2026-12-04: https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-browse).
	// The host can add to the front of the queue and change the recording (RecordingSheet.svelte);
	// everyone can save it to a playlist (the heart is on the row) (SavePlaylistSheet.svelte) and
	// open its pages.
	import type { Song } from '#lib/core/songs/songs.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import type { BrowseKind } from '#lib/client/browse.svelte.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import SongPageItems from '#lib/ui/SongPageItems.svelte';
	import Menu from '#lib/ui/kit/Menu.svelte';
	import { FileMusic, ListPlus, ListStart, ScrollText } from '#lib/ui/icons.ts';
	import { playlistSave } from '#lib/client/playlists.svelte.ts';
	import { recordingChange } from '#lib/client/recording.svelte.ts';
	import { lyricsDetailsOpen } from '#lib/client/lyrics-details.svelte.ts';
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
		<button role="menuitem" onclick={() => pick(() => playlistSave.open(song))}><ListPlus size={18} aria-hidden="true" />{m.song_save_playlist()}</button>
		{#if actions.host}
			<button role="menuitem" onclick={() => pick(() => recordingChange.open(song))}><FileMusic size={18} aria-hidden="true" />{m.recording_change()}</button>
			<!-- Only songs this room has prepared have lyrics details. -->
			{@const prepared = actions.prepared?.(song)}
			{#if prepared}
				<button role="menuitem" onclick={() => pick(() => lyricsDetailsOpen.open(prepared))}><ScrollText size={18} aria-hidden="true" />{m.lyrics_details_open()}</button>
			{/if}
		{/if}
		<SongPageItems {song} {pick} {here} {onopen} />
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
