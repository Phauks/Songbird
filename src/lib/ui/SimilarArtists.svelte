<script lang="ts">
	// Similar artists on an artist's page, from ListenBrainz (approved mockup, Trevor 2026-12-05:
	// "Is there a way to show similar artists when on an artist page";
	// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-lyrics-artists; relay/src/artist-links.ts).
	// A row that scrolls sideways; nothing when ListenBrainz knows none.
	import type { ArtistRef } from '#lib/core/songs/browse.ts';
	import { loadSimilar } from '#lib/client/browse.svelte.ts';
	import ArtistTiles from '#lib/ui/ArtistTiles.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';

	let { artist }: { artist: ArtistRef } = $props();

	const titleId = $props.id();
	/** undefined while loading, null when it failed. */
	let similar = $state<ArtistRef[] | null | undefined>(undefined);

	$effect(() => {
		const { id, name } = artist;
		let current = true;
		similar = undefined;
		void loadSimilar({ id, name }).then((found) => {
			if (current) similar = found;
		});
		return () => {
			current = false;
		};
	});
</script>

{#if similar === undefined || similar?.length}
	<section class="similar" aria-labelledby={titleId}>
		<h2 id={titleId}>{m.browse_similar_artists()}</h2>
		<ArtistTiles artists={similar ?? null} row />
		<span class="credit" class:hidden={!similar}
			><ParaglideMessage message={m.browse_similar_credit} inputs={{}}
				>{#snippet link({ children })}<a href="https://listenbrainz.org/" target="_blank" rel="noopener noreferrer">{@render children?.()}</a>{/snippet}</ParaglideMessage
			></span
		>
	</section>
{/if}

<style>
	.similar {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		min-width: 0;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.25rem;
	}
	.credit {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.credit a {
		color: var(--pink);
	}
	.hidden {
		visibility: hidden;
	}
</style>
