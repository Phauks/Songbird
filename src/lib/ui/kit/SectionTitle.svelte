<script lang="ts">
	// A heading inside a card, for a group of controls such as Song or Mics in the Mix card
	// (approved mixer mockup, 2026-12-04): a Lucide icon in a soft pink square, the title, and a
	// thin line to the end of the row.
	import type { Component, Snippet } from 'svelte';
	import type { LucideProps } from '@lucide/svelte';

	let { id, icon: Icon, children }: { id?: string; icon: Component<LucideProps>; children: Snippet } = $props();
</script>

<h3 {id}>
	<span class="badge" aria-hidden="true"><Icon size={18} /></span>
	<span class="text">{@render children()}</span>
	<span class="line" aria-hidden="true"></span>
</h3>

<style>
	h3 {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		margin: 0;
		min-width: 0;
	}
	.badge {
		flex: none;
		width: 32px;
		height: 32px;
		border-radius: 10px;
		background: var(--accent-soft);
		color: var(--pink);
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.text {
		font-family: var(--font-display);
		font-size: 1.1rem;
		font-weight: 700;
		white-space: nowrap;
	}
	.line {
		flex: 1;
		min-width: 0.75rem;
		height: 1px;
		background: var(--border);
	}
</style>
