<script lang="ts">
	// The credit for a song's singer labels (approved mockup "Singers on every line", 2026-12-05).
	// Unison asks every app that shows its data to credit it and the submitter, both linked, at the
	// end of the lyrics (https://github.com/better-lyrics/unison#attribution).
	import type { SingersCredit } from '#lib/core/ports.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { linkParts } from './link-parts.ts';

	let { credit }: { credit: SingersCredit } = $props();

	const parts = $derived(
		credit.by
			? linkParts(m.lyrics_singers_credit, { source: credit.name, name: credit.by })
			: linkParts(m.lyrics_singers_credit_source, { source: credit.name })
	);
	const href = (key: string) => (key === 'name' ? credit.byUrl : credit.url);
</script>

<p class="credit">
	{#each parts as part, i (i)}{#if part.key && href(part.key)}<a href={href(part.key)} target="_blank" rel="noopener noreferrer" dir="auto">{part.text}</a
			>{:else}{part.text}{/if}{/each}
</p>

<style>
	.credit {
		margin: 0;
		padding: 8px;
		color: var(--faint);
		font-size: var(--text-small);
	}
	a {
		color: var(--pink);
	}
</style>
