<script lang="ts">
	// One song in search and on artist, album and song pages (approved "Add menu and browsing"
	// mockup, Trevor 2026-12-04: https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-browse).
	// Tap the art to hear a preview, the title to open the song's page. + adds the song at once (a
	// check while it is in the queue), the heart likes and unlikes it (LikeButton.svelte), and "..." holds the rest, on the host screen and guest devices alike.
	import type { Snippet } from 'svelte';
	import type { Song } from '#lib/core/songs/songs.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import { browsing, hasSongPage, type BrowseKind } from '#lib/client/browse.svelte.ts';
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import PreviewArt from '#lib/ui/PreviewArt.svelte';
	import SongMenu from '#lib/ui/SongMenu.svelte';
	import AddButton from '#lib/ui/AddButton.svelte';
	import LikeButton from '#lib/ui/LikeButton.svelte';

	let {
		song,
		actions,
		line,
		here,
		number,
		lead,
		meta,
		onopen
	}: {
		/** Left out while the list loads: the row draws its own shape at its real size. */
		song?: Song;
		actions?: SongActions;
		/** The second line; the artist when left out. Empty for none. */
		line?: string;
		here?: BrowseKind;
		/** Track number on an album page, or a rank in Most sung. */
		number?: number;
		/** Before the art: the check on a song sung in the room (SungList.svelte). */
		lead?: Snippet;
		/** Before the heart: a sung song's score. */
		meta?: Snippet;
		onopen?: () => void;
	} = $props();

	const sub = $derived(line ?? song?.artist ?? '');
</script>

{#if !song || !actions}
	<!-- Loading: the same row with still shapes (approved "Loading and Back" mockup, Trevor 2026-12-04). -->
	<div class="songrow" aria-hidden="true">
		{#if number !== undefined}<span class="number">{number}</span>{/if}
		<span class="artskel"><span class="skel"></span></span>
		<span class="text skeltext"><span class="skel line" style:width="60%"></span><span class="skel line short" style:width="32%"></span></span>
		<span class="btn icon skelbtn"></span>
		<span class="btn icon skelbtn"></span>
	</div>
{:else}
<div class="songrow">
	{#if number !== undefined}<span class="number">{number}</span>{/if}
	{@render lead?.()}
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
	<!-- + adds at once on every screen; on a guest device it adds the song for that person (Trevor, 2026-12-04: "Instead of Sing, just +"). -->
	{@render meta?.()}
	<LikeButton title={song.title} liked={actions.liked(song)} onclick={() => actions.like(song, !actions.liked(song))} />
	{#if actions.host && song.duration}<span class="len">{formatDuration(song.duration)}</span>{/if}
	<AddButton {song} queued={actions.queued(song)} onadd={() => actions.add(song)} onremove={actions.removable(song) ? () => actions.remove(song) : undefined} />
	<SongMenu {song} {actions} {here} {onopen} />
</div>
{/if}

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
	/* The loading shapes keep PreviewArt's 52px button and its 46px art. */
	.artskel {
		flex: none;
		width: 52px;
		height: 52px;
		display: grid;
		place-items: center;
	}
	.artskel .skel {
		width: 46px;
		height: 46px;
		border-radius: 9px;
	}
	.skeltext {
		gap: 0.45rem;
		min-height: var(--tap);
		justify-content: center;
	}
	.skel.short {
		height: 0.7rem;
	}
	.skelbtn {
		flex: none;
		pointer-events: none;
	}
	.len {
		color: var(--muted);
		font-size: var(--text-small);
		white-space: nowrap;
	}
	/* A narrow row leaves the length out, so the song's name has room beside the heart. */
	@media (max-width: 30rem) {
		.len {
			display: none;
		}
		.songrow {
			gap: 0.4rem;
		}
	}
</style>
