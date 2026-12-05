<!--
	One place in a side menu (SideRail.svelte) or a More sheet: its icon, its name and, after the
	name, anything the screen adds (the host's alert count). The place being shown is marked.
-->
<script lang="ts">
	import type { Component, Snippet } from 'svelte';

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
</script>

<button class="place" class:here aria-current={here ? 'page' : undefined} {onclick}>
	<Icon size={22} fill={filled && here ? 'currentColor' : 'none'} aria-hidden="true" />
	<span class="name">{label}</span>
	{@render children?.()}
</button>

<style>
	.place {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 48px;
		width: 100%;
		padding: 0 14px;
		border: none;
		border-radius: var(--radius);
		background: transparent;
		color: var(--muted);
		font: inherit;
		text-align: start;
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
	}
</style>
