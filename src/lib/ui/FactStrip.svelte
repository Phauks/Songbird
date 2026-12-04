<script lang="ts">
	// The stage's fact strip, from the approved song facts mockup (2026-12-03): one fact at a
	// time under the lyrics, with its source and a marker for which fact of how many it is.
	import { m } from '#lib/paraglide/messages.js';
	import Lightbulb from '@lucide/svelte/icons/lightbulb';
	import type { Fact } from '#lib/core/ports.ts';
	import { factKindWords, factText } from '#lib/client/words.ts';

	let { fact, index = 0, count = 1 }: { fact: Fact; index?: number; count?: number } = $props();
</script>

<section class="strip" aria-label={m.factstrip_label()} aria-live="polite">
	<Lightbulb size={40} color="var(--gold)" aria-hidden="true" />
	<div class="text">
		<span class="kind">{factKindWords(fact.kind)}</span>
		{#key fact.id}<span class="fact">{factText(fact)}</span>{/key}
	</div>
	<div class="source">
		<span>{m.stage_via({ source: fact.sourceName })}</span>
		{#if count > 1}
			<span class="dots" aria-hidden="true">
				{#each Array.from({ length: Math.min(count, 8) }, (_, i) => i) as i (i)}
					<span class:on={i === index % Math.min(count, 8)}></span>
				{/each}
			</span>
		{/if}
	</div>
</section>

<style>
	.strip {
		display: flex;
		align-items: center;
		gap: 20px;
		padding: 18px 22px;
		border-radius: 18px;
		background: rgba(29, 18, 48, 0.9);
		border: 1px solid var(--border-strong);
	}
	.strip > :global(svg) {
		flex: none;
	}
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.kind {
		text-transform: uppercase;
		font-size: 15px;
		letter-spacing: 0.16em;
		color: var(--gold);
		font-weight: 700;
	}
	.fact {
		font-size: 25px;
		line-height: 1.3;
		animation: fade 0.6s ease-out;
	}
	.source {
		flex: none;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 10px;
		font-size: 17px;
		color: var(--muted);
	}
	.dots {
		display: flex;
		gap: 6px;
	}
	.dots span {
		width: 6px;
		height: 6px;
		border-radius: 3px;
		background: var(--border-strong);
	}
	.dots span.on {
		width: 22px;
		background: var(--gold);
	}
	@keyframes fade {
		from {
			opacity: 0;
			transform: translateY(6px);
		}
	}
</style>
