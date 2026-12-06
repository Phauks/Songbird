<script lang="ts">
	// Artists as round pictures with their names, for Similar artists on an artist's page (a row
	// that scrolls sideways) and a genre's page (a grid) (approved mockup, Trevor 2026-12-05:
	// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-lyrics-artists). A tap opens the artist.
	// With no artists, the loading shape at the same size.
	import type { ArtistRef } from '#lib/core/songs/browse.ts';
	import { browsing } from '#lib/client/browse.svelte.ts';

	let { artists = null, row = false, placeholders = 6 }: { artists?: readonly ArtistRef[] | null; row?: boolean; placeholders?: number } = $props();
</script>

<ul class="tiles" class:row aria-hidden={artists ? undefined : 'true'}>
	{#if artists}
		{#each artists as artist (artist.id)}
			<li>
				<button class="tile" onclick={() => browsing.open({ kind: 'artist', id: artist.id })}>
					<span class="pic" style:--a={artist.colors[0]} style:--b={artist.colors[1]}>
						{#if artist.picture}<img src={artist.picture} alt="" loading="lazy" referrerpolicy="no-referrer" />{/if}
					</span>
					<strong dir="auto">{artist.name}</strong>
				</button>
			</li>
		{/each}
	{:else}
		{#each { length: placeholders } as _, index (index)}
			<li><span class="tile"><span class="pic skel round"></span><span class="skel line name"></span></span></li>
		{/each}
	{/if}
</ul>

<style>
	.tiles {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(7.5rem, 1fr));
		gap: 0.5rem;
	}
	.tiles.row {
		display: flex;
		overflow-x: auto;
		scroll-snap-type: x proximity;
		padding-bottom: 0.25rem;
	}
	.row li {
		flex: none;
		width: 8rem;
		scroll-snap-align: start;
	}
	.tile {
		width: 100%;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.4rem;
		padding: 0.5rem 0.25rem;
		border: none;
		border-radius: var(--radius-card);
		background: none;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
	button.tile:hover {
		background: var(--surface);
	}
	.pic {
		width: 6.5rem;
		height: 6.5rem;
		border-radius: 50%;
		overflow: hidden;
		background: linear-gradient(135deg, var(--a), var(--b));
	}
	.pic img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	strong {
		max-width: 100%;
		font-size: var(--text-small);
		text-align: center;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.skel.name {
		width: 70%;
	}
	@media (max-width: 640px) {
		.tiles {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
		.row li {
			width: 6.5rem;
		}
		.pic {
			width: 5.25rem;
			height: 5.25rem;
		}
	}
</style>
