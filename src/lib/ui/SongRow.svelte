<script lang="ts">
	// One song in search and on artist, album and song pages (approved "Add menu and browsing"
	// mockup, Trevor 2026-12-04: https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-browse).
	// Tap the art to hear a preview, the title to open the song's page. On the host screen, +
	// adds the song at once and "..." holds the rest; guests get "..." and Sing.
	import type { Song } from '#lib/core/songs/songs.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import { browsing, hasSongPage, type BrowseKind } from '#lib/client/browse.svelte.ts';
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import PreviewArt from '#lib/ui/PreviewArt.svelte';
	import SongMenu from '#lib/ui/SongMenu.svelte';
	import { Plus } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		song,
		actions,
		line,
		here,
		number,
		onopen
	}: {
		song: Song;
		actions: SongActions;
		/** The second line; the artist when left out. Empty for none. */
		line?: string;
		here?: BrowseKind;
		/** Track number on an album page. */
		number?: number;
		onopen?: () => void;
	} = $props();

	const sub = $derived(line ?? song.artist);
</script>

<div class="songrow">
	{#if number !== undefined}<span class="number">{number}</span>{/if}
	<PreviewArt {song} />
	{#if hasSongPage(song)}
		<button
			class="text link"
			onclick={() => {
				onopen?.();
				browsing.open({ kind: 'song', id: song.id });
			}}
		>
			<strong dir="auto">{song.title}</strong>
			{#if sub}<span dir="auto">{sub}</span>{/if}
		</button>
	{:else}
		<div class="text">
			<strong dir="auto">{song.title}</strong>
			{#if sub}<span dir="auto">{sub}</span>{/if}
		</div>
	{/if}
	{#if actions.host}
		{#if song.duration}<span class="len">{formatDuration(song.duration)}</span>{/if}
		<button class="btn icon" aria-label={m.song_add_label({ title: song.title })} onclick={() => actions.add(song)}><Plus size={20} aria-hidden="true" /></button>
		<SongMenu {song} {actions} {here} {onopen} />
	{:else}
		<SongMenu {song} {actions} {here} {onopen} look="ghost" />
		<button class="btn primary" onclick={() => actions.add(song)} aria-label={m.phone_sing_label({ title: song.title })}>{m.phone_sing()}</button>
	{/if}
</div>

<style>
	.songrow {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0.35rem 0.5rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.number {
		min-width: 1.4rem;
		text-align: center;
		color: var(--muted);
		font-size: var(--text-small);
	}
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		line-height: 1.3;
	}
	.text strong {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		overflow-wrap: anywhere;
	}
	.link {
		justify-content: center;
		min-height: var(--tap);
		padding: 0;
		border: 0;
		background: none;
		color: var(--text);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	.link:hover strong,
	.link:focus-visible strong {
		color: var(--pink);
		text-decoration: underline;
	}
	.text span {
		color: var(--muted);
		font-size: var(--text-small);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.len {
		color: var(--muted);
		font-size: var(--text-small);
		white-space: nowrap;
	}
</style>
