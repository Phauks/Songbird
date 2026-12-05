<script lang="ts">
	// Playlists for singing and Genres, two sections of Discover (approved Discover mockup, Trevor
	// 2026-12-05: https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-discover). Playlists are a
	// strip of covers that scrolls sideways; genres a grid of names. Each opens its songs on a page
	// of its own (SongListPage). Tiles come from the relay (relay/src/discover.ts).
	import type { ListTile } from '#lib/core/songs/discover.ts';
	import { loadTiles } from '#lib/client/discover.svelte.ts';
	import { browsing } from '#lib/client/browse.svelte.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';

	let { kind, card = false }: { kind: 'playlists' | 'genres'; card?: boolean } = $props();

	const titleId = $props.id();
	/** undefined while loading, null when it failed. */
	let tiles = $state<ListTile[] | null | undefined>(undefined);
	let retry = $state(0);

	$effect(() => {
		void retry;
		const which = kind;
		let current = true;
		tiles = undefined;
		void loadTiles(which).then((found) => {
			if (current) tiles = found && found.length ? found : null;
		});
		return () => {
			current = false;
		};
	});

	const title = $derived(kind === 'playlists' ? m.discover_playlists_title() : m.discover_genres_title());

	function open(tile: ListTile) {
		browsing.open({ kind: tile.kind === 'genre' ? 'genre' : 'playlist', id: tile.id });
	}
</script>

<section class="lists" class:card aria-labelledby={titleId}>
	{#if card}<CardTitle id={titleId}>{title}</CardTitle>{:else}<h2 id={titleId}>{title}</h2>{/if}

	{#if tiles === null}
		<div class="failed" role="status">
			<span>{m.discover_failed()}</span>
			<button class="btn" onclick={() => retry++}>{m.common_try_again()}</button>
		</div>
	{:else if kind === 'playlists'}
		<ul class="strip" aria-busy={tiles === undefined}>
			{#if tiles === undefined}
				{#each { length: 6 } as _, index (index)}
					<li aria-hidden="true">
						<span class="tile">
							<span class="cover skel"></span>
							<span class="skel line" style:width="75%"></span>
							<span class="skel line short" style:width="50%"></span>
						</span>
					</li>
				{/each}
			{:else}
				{#each tiles as tile (tile.id)}
					<li>
						<button class="tile" onclick={() => open(tile)}>
							<span class="cover" style:--a={tile.colors[0]} style:--b={tile.colors[1]}>
								{#if tile.picture}<img src={tile.picture} alt="" loading="lazy" referrerpolicy="no-referrer" />{/if}
							</span>
							<strong dir="auto">{tile.title}</strong>
							{#if tile.count}<span>{m.browse_song_count({ count: tile.count })}</span>{/if}
						</button>
					</li>
				{/each}
			{/if}
		</ul>
		<span class="credit"
			><ParaglideMessage message={m.discover_playlists_credit} inputs={{}}
				>{#snippet link({ children })}<a href="https://www.deezer.com/" target="_blank" rel="noopener noreferrer">{@render children?.()}</a>{/snippet}</ParaglideMessage
			></span
		>
	{:else}
		<ul class="genres" aria-busy={tiles === undefined}>
			{#if tiles === undefined}
				{#each { length: 10 } as _, index (index)}
					<li aria-hidden="true"><span class="genre"><span class="skel line" style:width="50%"></span></span></li>
				{/each}
			{:else}
				{#each tiles as tile (tile.id)}
					<li>
						<button class="genre" style:--a={tile.colors[0]} onclick={() => open(tile)}><span dir="auto">{tile.title}</span></button>
					</li>
				{/each}
			{/if}
		</ul>
	{/if}
</section>

<style>
	.lists {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		min-width: 0;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--text-title);
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	/* Covers in a row that scrolls sideways (mockup), each wide enough for its title. */
	.strip {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: 10.5rem;
		gap: 0.75rem;
		overflow-x: auto;
		padding-bottom: 0.4rem;
		scroll-snap-type: x proximity;
	}
	.strip li {
		scroll-snap-align: start;
	}
	.tile {
		width: 100%;
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		padding: 0.5rem;
		border: 0;
		border-radius: var(--radius);
		background: var(--surface-2);
		color: var(--text);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	button.tile:hover,
	button.tile:focus-visible {
		background: var(--surface-3);
	}
	.cover {
		display: block;
		width: 100%;
		aspect-ratio: 1;
		overflow: hidden;
		border-radius: var(--radius);
		background: linear-gradient(135deg, var(--a), var(--b));
	}
	.cover img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	.tile strong {
		font-size: var(--text-small);
		overflow-wrap: anywhere;
	}
	.tile > span:not(.cover) {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.skel.short {
		height: 0.7rem;
	}
	/* Genre names with a colored edge (mockup), as many across as fit. */
	.genres {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
		gap: 0.5rem;
	}
	.genre {
		width: 100%;
		min-height: var(--tap);
		display: flex;
		align-items: center;
		padding: 0.6rem 0.9rem;
		border: 0;
		border-inline-start: 4px solid var(--a, var(--surface-3));
		border-radius: var(--radius);
		background: var(--surface-2);
		color: var(--text);
		font: inherit;
		font-weight: 700;
		text-align: start;
		cursor: pointer;
	}
	button.genre:hover,
	button.genre:focus-visible {
		background: var(--surface-3);
	}
	.credit {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.credit a {
		color: var(--pink);
	}
	.failed {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.75rem;
		color: var(--muted);
	}
	@media (max-width: 640px) {
		.strip {
			grid-auto-columns: 9rem;
		}
		.genres {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
</style>
