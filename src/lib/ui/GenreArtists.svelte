<script lang="ts">
	// A genre's page, opened from a genre on an artist's page (approved mockup, Trevor 2026-12-05:
	// "can we make genres clickable on an artist page to see other artists?";
	// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-lyrics-artists). The artists MusicBrainz
	// users tagged with it, most listened first on ListenBrainz (relay/src/artist-links.ts).
	import type { ArtistRef } from '#lib/core/songs/browse.ts';
	import { colorsFor } from '#lib/core/songs/catalog.ts';
	import { loadGenreArtists } from '#lib/client/browse.svelte.ts';
	import ArtistTiles from '#lib/ui/ArtistTiles.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';

	let { name }: { name: string } = $props();

	/** undefined while loading, null when it failed. */
	let artists = $state<ArtistRef[] | null | undefined>(undefined);
	let retry = $state(0);
	let root = $state<HTMLElement | null>(null);
	const colors = $derived(colorsFor(`genre:${name}`));

	$effect(() => {
		void retry;
		const genre = name;
		let current = true;
		artists = undefined;
		root?.scrollIntoView({ block: 'start' });
		void loadGenreArtists(genre).then((found) => {
			if (current) artists = found;
		});
		return () => {
			current = false;
		};
	});
</script>

<div class="genre" bind:this={root}>
	<header class="hero">
		<span class="pic" style:--a={colors[0]} style:--b={colors[1]}></span>
		<div class="titles">
			<span class="eyebrow">{m.browse_kind_genre()}</span>
			<h1 dir="auto">{name}</h1>
			<p class="line">
				<ParaglideMessage message={m.browse_genre_line} inputs={{ genre: name }}
					>{#snippet mb({ children })}<a href="https://musicbrainz.org/tag/{encodeURIComponent(name)}" target="_blank" rel="noopener noreferrer"
							>{@render children?.()}</a
						>{/snippet}{#snippet lb({ children })}<a href="https://listenbrainz.org/" target="_blank" rel="noopener noreferrer">{@render children?.()}</a>{/snippet}</ParaglideMessage
				>
			</p>
		</div>
	</header>
	{#if artists === null}
		<div class="problem" role="status">
			<span>{m.browse_missing()}</span>
			<button class="btn" onclick={() => retry++}>{m.common_try_again()}</button>
		</div>
	{:else if artists?.length === 0}
		<p class="line">{m.browse_genre_none()}</p>
	{:else}
		<ArtistTiles {artists} placeholders={12} />
	{/if}
</div>

<style>
	.genre {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		scroll-margin-top: 6rem;
	}
	.hero {
		display: flex;
		align-items: flex-end;
		gap: 1.5rem;
	}
	.pic {
		flex: none;
		width: 160px;
		height: 160px;
		border-radius: var(--radius-card);
		background: linear-gradient(135deg, var(--a), var(--b));
	}
	.titles {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.eyebrow {
		color: var(--text-soft);
		font-size: var(--text-small);
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.08em;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: clamp(1.75rem, 4vw, 2.75rem);
		line-height: 1.1;
		overflow-wrap: anywhere;
	}
	.line {
		margin: 0;
		color: var(--muted);
		line-height: 1.5;
	}
	.line a {
		color: var(--pink);
	}
	.problem {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		color: var(--muted);
	}
	@media (max-width: 640px) {
		.hero {
			align-items: center;
			gap: 0.9rem;
		}
		.pic {
			width: 84px;
			height: 84px;
		}
	}
</style>
