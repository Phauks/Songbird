<script lang="ts">
	// Artist and album cards in search (approved "Add menu and browsing" mockup, Trevor 2026-12-04:
	// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-browse). "All" shows artists and albums
	// each in a row above the songs that scrolls sideways; "Artists" and "Albums" show every match
	// in a grid. A tap opens the page.
	import type { AlbumRef, ArtistRef } from '#lib/core/songs/browse.ts';
	import { browsing } from '#lib/client/browse.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		artists,
		albums,
		row = false,
		onopen
	}: {
		artists: readonly ArtistRef[];
		albums: readonly AlbumRef[];
		/** Artists and albums each in a sideways row (the "All" view) instead of one grid. */
		row?: boolean;
		onopen?: () => void;
	} = $props();

	function open(kind: 'artist' | 'album', id: string) {
		onopen?.();
		browsing.open({ kind, id });
	}
</script>

{#snippet artistCard(artist: ArtistRef)}
	<li>
		<button class="card" onclick={() => open('artist', artist.id)}>
			<span class="pic round" style:--a={artist.colors[0]} style:--b={artist.colors[1]}>
				{#if artist.picture}<img src={artist.picture} alt="" loading="lazy" referrerpolicy="no-referrer" />{/if}
			</span>
			<span class="text">
				<strong dir="auto">{artist.name}</strong>
				<span>{m.browse_kind_artist()}</span>
			</span>
		</button>
	</li>
{/snippet}

{#snippet albumCard(album: AlbumRef)}
	<li>
		<button class="card" onclick={() => open('album', album.id)}>
			<span class="pic" style:--a={album.colors[0]} style:--b={album.colors[1]}>
				{#if album.cover}<img src={album.cover} alt="" loading="lazy" referrerpolicy="no-referrer" />{/if}
			</span>
			<span class="text">
				<strong dir="auto">{album.title}</strong>
				<span dir="auto">{album.artist ? m.browse_album_line({ artist: album.artist }) : m.browse_kind_album()}</span>
			</span>
		</button>
	</li>
{/snippet}

{#if row}
	<!-- "All": artists and albums each in their own row that scrolls sideways (Trevor, 2026-12-04:
	     "separate artists and albums in search. allow scrolling through them, so you don't only show three"). -->
	{#if artists.length}
		<section class="strip" aria-label={m.browse_artists()}>
			<h3>{m.browse_artists()}</h3>
			<ul class="cards row">
				{#each artists as artist (artist.id)}{@render artistCard(artist)}{/each}
			</ul>
		</section>
	{/if}
	{#if albums.length}
		<section class="strip" aria-label={m.browse_albums()}>
			<h3>{m.browse_albums()}</h3>
			<ul class="cards row">
				{#each albums as album (album.id)}{@render albumCard(album)}{/each}
			</ul>
		</section>
	{/if}
{:else}
	<ul class="cards">
		{#each artists as artist (artist.id)}{@render artistCard(artist)}{/each}
		{#each albums as album (album.id)}{@render albumCard(album)}{/each}
	</ul>
{/if}

<style>
	.cards {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr));
		gap: 0.5rem;
	}
	.strip {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		min-width: 0;
	}
	.strip h3 {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-small);
		font-weight: 700;
	}
	/* One row that scrolls sideways; each card stands upright, as in the phone mockup. */
	.cards.row {
		display: flex;
		gap: 0.5rem;
		overflow-x: auto;
		overscroll-behavior-x: contain;
		scroll-snap-type: x proximity;
		padding-bottom: 0.35rem;
	}
	.cards.row li {
		flex: none;
		width: 8.5rem;
		scroll-snap-align: start;
	}
	.cards.row .card {
		height: 100%;
		flex-direction: column;
		text-align: center;
		padding: 0.6rem 0.4rem;
	}
	.cards.row .pic {
		width: 80px;
		height: 80px;
	}
	.cards.row .text {
		align-items: center;
		width: 100%;
	}
	.cards.row .text strong,
	.cards.row .text span {
		max-width: 100%;
	}
	.card {
		width: 100%;
		display: flex;
		align-items: center;
		gap: 0.7rem;
		min-height: 64px;
		padding: 0.4rem 0.6rem;
		border: 0;
		border-radius: var(--radius);
		background: var(--surface-2);
		color: var(--text);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	.card:hover,
	.card:focus-visible {
		background: var(--surface-3);
	}
	.pic {
		flex: none;
		width: 56px;
		height: 56px;
		overflow: hidden;
		border-radius: 10px;
		background: linear-gradient(135deg, var(--a), var(--b));
	}
	.pic.round {
		border-radius: 50%;
	}
	.pic img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	.text {
		min-width: 0;
		display: flex;
		flex-direction: column;
		line-height: 1.3;
	}
	.text strong,
	.text span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.text span {
		color: var(--muted);
		font-size: var(--text-small);
	}
</style>
