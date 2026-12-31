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
	import { Link, ListPlus } from '#lib/ui/icons.ts';
	import { linkedVideo } from '#lib/core/songs/youtube-link.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		song,
		actions,
		line,
		here,
		number,
		save,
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
		/**
		 * A suggestion for a playlist: the row shows a button that saves the song to that playlist
		 * where the heart is on other rows, so the row keeps three buttons on a narrow screen.
		 */
		save?: { label: string; onsave: () => void };
		/** Before the art: the check on a song sung in the room (SungList.svelte). */
		lead?: Snippet;
		/** Before the heart: a sung song's score. */
		meta?: Snippet;
		onopen?: () => void;
	} = $props();

	const sub = $derived(line ?? song?.artist ?? '');
	/** Added from a pasted YouTube link: prepared from exactly that video (youtube-link.ts). */
	const linked = $derived(!!song && !!linkedVideo(song));
</script>

{#snippet second()}
	{#if sub || linked}
		<span class="sub"><span dir="auto">{sub}</span>{#if linked}<span class="fromlink" title={m.song_from_link()}><Link size={14} color="var(--pink)" aria-hidden="true" /><span class="fromwords">{m.song_from_link()}</span></span>{/if}</span>
	{/if}
{/snippet}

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
			{@render second()}
		</button>
	{:else}
		<div class="text">
			<strong dir="auto">{song.title}</strong>
			{@render second()}
		</div>
	{/if}
	<!-- A sung song's score sits before the length (SungList.svelte, HistoryList.svelte). -->
	{@render meta?.()}
	<!-- The length sits before the buttons, in one width on every row, so the heart, + and "..." stay
	     together and line up (Trevor, 2026-12-05: "the buttons don't look aligned"; "let's move the
	     time not in between the buttons, we can keep all the buttons together"). -->
	{#if actions.host}<span class="len">{song.duration && !song.guessedLength ? formatDuration(song.duration) : ''}</span>{/if}
	{#if save}
		<button class="btn icon save" aria-label={save.label} title={save.label} onclick={save.onsave}><ListPlus size={20} aria-hidden="true" /></button>
	{:else}
		<LikeButton title={song.title} liked={actions.liked(song)} onclick={() => actions.like(song, !actions.liked(song))} />
	{/if}
	<!-- + adds at once on every screen; on a guest device it adds the song for that person (Trevor, 2026-12-04: "Instead of Sing, just +"). -->
	<AddButton {song} queued={actions.queued(song)} onadd={() => actions.add(song)} onremove={actions.removable(song) ? () => actions.remove(song) : undefined} />
	<SongMenu {song} {actions} {here} {onopen} />
</div>
{/if}

<style>
	.save {
		color: var(--pink);
	}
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
	.sub {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		min-width: 0;
		color: var(--muted);
		font-size: var(--text-small);
	}
	.sub > span:first-child {
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.fromlink {
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		white-space: nowrap;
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
		flex: none;
		min-width: 5ch;
		color: var(--muted);
		font-size: var(--text-small);
		font-variant-numeric: tabular-nums;
		text-align: end;
		white-space: nowrap;
	}
	/* A narrow row leaves the length out, so the song's name has room beside the heart, and
	   "Your link" becomes its icon alone (its words stay for screen readers). */
	@media (max-width: 30rem) {
		.len {
			display: none;
		}
		.fromwords {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
		.songrow {
			gap: 0.4rem;
			padding-inline: 0.35rem 0;
		}
		/* The heart, + and "..." sit edge to edge: each is still a full tap wide, and the room between
		   them goes to the song's name. */
		.songrow > :global(:is(.like, .save) ~ *) {
			margin-inline-start: -0.4rem;
		}
	}
</style>
