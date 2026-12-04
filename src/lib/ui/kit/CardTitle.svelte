<script lang="ts">
	// The title at the top of a card, with an optional Lucide icon before it. Font and size come
	// from tokens.css (--font-display, --text-title). Give it the id the card's aria-labelledby names.
	import type { Component, Snippet } from 'svelte';
	import type { LucideProps } from '@lucide/svelte';

	let { id, icon: Icon, children }: { id?: string; icon?: Component<LucideProps>; children: Snippet } = $props();
</script>

<h2 {id}>
	{#if Icon}<Icon size={22} aria-hidden="true" />{/if}
	{@render children()}
</h2>

<style>
	h2 {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--text-title);
	}
	h2 :global(svg) {
		flex: none;
		color: var(--title-icon);
	}
</style>
