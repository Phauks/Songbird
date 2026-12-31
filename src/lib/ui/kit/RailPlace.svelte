<!--
	One place in a side menu (SideRail.svelte) or a More sheet: its icon, its name and, after the
	name, anything the screen adds (the host's alert count). The place being shown is marked.
-->
<script lang="ts">
	import type { Component, Snippet } from 'svelte';
	import { railState } from './SideRail.svelte';

	let {
		icon: Icon,
		label,
		here = false,
		filled = false,
		onclick,
		children
	}: {
		icon: Component<{ size?: number; fill?: string; 'aria-hidden'?: 'true' }>;
		label: string;
		here?: boolean;
		/** Fill the icon while its place is shown (the heart of Liked songs). */
		filled?: boolean;
		onclick: () => void;
		children?: Snippet;
	} = $props();

	/** In a collapsed side menu only the icon shows; anything after the name sits on its corner. */
	const rail = railState();
	const icons = $derived(rail?.icons ?? false);
</script>

<button class="place" class:here class:icons data-name={label} aria-current={here ? 'page' : undefined} {onclick}>
	<Icon size={22} fill={filled && here ? 'currentColor' : 'none'} aria-hidden="true" />
	<span class="name">{label}</span>
	{#if children}<span class="extra">{@render children()}</span>{/if}
</button>

<style>
	.place {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: var(--place-h, 48px);
		width: 100%;
		padding: 0 14px;
		border: none;
		border-radius: var(--radius);
		background: transparent;
		color: var(--muted);
		font: inherit;
		text-align: start;
		/* The name is cut off, not wrapped, while a side menu collapses around it. */
		position: relative;
		white-space: nowrap;
		overflow: hidden;
	}
	.place :global(svg) {
		flex: none;
	}
	.place:hover {
		background: var(--surface-2);
	}
	.place.here {
		background: var(--accent-soft);
		color: var(--text);
	}
	.place.here :global(svg) {
		color: var(--pink);
	}
	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
	}
	.extra {
		display: flex;
		flex: none;
	}
	.place.icons .extra {
		position: absolute;
		top: 2px;
		inset-inline-end: 2px;
		scale: 0.82;
	}
</style>
