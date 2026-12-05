<script lang="ts">
	// A heading inside a card, for a group of controls such as Song or Mics in the Mix card
	// (approved mixer mockup, 2026-12-04): a Lucide icon in a soft pink square, the title, and a
	// thin line to the end of the row. `end` puts a control after the line, such as the Play
	// through speakers switch on Mics (approved "Sound with the mixer" mockup, 2026-12-04).
	import type { Component, Snippet } from 'svelte';
	import type { LucideProps } from '@lucide/svelte';

	let {
		id,
		icon: Icon,
		children,
		end
	}: { id?: string; icon: Component<LucideProps>; children: Snippet; end?: Snippet } = $props();
</script>

<div class="row">
	<h3 {id}>
		<span class="badge" aria-hidden="true"><Icon size={18} /></span>
		<span class="text">{@render children()}</span>
	</h3>
	<span class="line" aria-hidden="true"></span>
	{#if end}<div class="end">{@render end()}</div>{/if}
</div>

<style>
	.row {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-width: 0;
		flex-wrap: wrap;
	}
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
	.end {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		margin-inline-start: auto;
	}
</style>
