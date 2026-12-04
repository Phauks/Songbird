<script lang="ts">
	// Song facts as cards on the TV between songs (approved song facts mockup, 2026-12-03).
	import type { Fact } from '#lib/core/ports.ts';
	import { factKindWords, factText } from '#lib/client/words.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { facts }: { facts: Fact[] } = $props();
</script>

<div class="cards" aria-label={m.stage_song_facts()}>
	{#each facts as fact (fact.id)}
		<article>
			<span class="kind">{factKindWords(fact.kind)}</span>
			<p>{factText(fact)}</p>
			<span class="via">{m.stage_via({ source: fact.sourceName })}</span>
		</article>
	{/each}
</div>

<style>
	.cards {
		margin-top: 24px;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 20px;
	}
	.cards article {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 20px;
		border-radius: 20px;
		background: rgba(29, 18, 48, 0.9);
		border: 1px solid var(--border);
	}
	.kind {
		text-transform: uppercase;
		font-size: 15px;
		letter-spacing: 0.16em;
		color: var(--gold);
		font-weight: 700;
	}
	.cards p {
		margin: 0;
		font-size: 22px;
		line-height: 1.3;
	}
	.via {
		margin-top: auto;
		font-size: 17px;
		color: var(--muted);
	}
</style>
