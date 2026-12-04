<script lang="ts">
	// A "..." button that opens a list of choices (approved queue row and player mockups,
	// 2026-12-04, https://claude.ai/artifact/8pHeVja4TPW6MakAHzjKMu): below the button on wide
	// screens, a panel at the bottom of the screen on narrow ones, with a dim layer behind it.
	// Choices are `<button role="menuitem">` (add class `danger` for one that removes something);
	// `<hr>` draws a line between groups. `kind="dialog"` is for settings (switches, steppers)
	// rather than choices. `head` is shown at the top of the bottom panel only, for example the song.
	import type { Snippet } from 'svelte';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import X from '@lucide/svelte/icons/x';
	import { m } from '#lib/paraglide/messages.js';

	let {
		label,
		open = $bindable(false),
		kind = 'menu',
		title,
		head,
		width = '280px',
		children
	}: {
		/** Names the button and the list, for screen readers. */
		label: string;
		open?: boolean;
		kind?: 'menu' | 'dialog';
		/** A heading shown at the top of the bottom panel, when there is no `head`. */
		title?: string;
		head?: Snippet;
		width?: string;
		children: Snippet;
	} = $props();

	let root = $state<HTMLElement | null>(null);
	const id = $props.id();
</script>

<svelte:window
	onpointerdown={(event) => {
		if (open && root && !root.contains(event.target as Node)) open = false;
	}}
	onkeydown={(event) => {
		if (event.key === 'Escape' && open) open = false;
	}}
/>

<div class="kitmenu" bind:this={root}>
	<button
		class="btn ghost icon more"
		class:on={open}
		aria-label={label}
		aria-haspopup={kind}
		aria-expanded={open}
		aria-controls={id}
		onclick={() => (open = !open)}
	>
		<Ellipsis size={20} aria-hidden="true" />
	</button>

	{#if open}
		<div class="scrim" aria-hidden="true"></div>
		<div class="panel" {id} role={kind} aria-label={label} style:--menu-width={width}>
			<div class="top">
				{#if head}{@render head()}{:else if title}<strong class="title">{title}</strong>{/if}
				<button class="btn ghost icon" aria-label={m.common_close()} onclick={() => (open = false)}><X size={18} aria-hidden="true" /></button>
			</div>
			{@render children()}
		</div>
	{/if}
</div>

<style>
	.kitmenu {
		position: relative;
		display: flex;
	}
	.more.on {
		border-color: var(--pink);
		background: var(--accent-soft);
	}
	.scrim {
		display: none;
	}
	.panel {
		position: absolute;
		top: calc(100% + 6px);
		inset-inline-end: 0;
		z-index: 25;
		width: var(--menu-width);
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		padding: 6px;
		border-radius: var(--radius-card);
		border: 1px solid var(--border-strong);
		background: var(--surface-3);
		box-shadow: 0 18px 40px var(--scrim);
		text-align: start;
	}
	.top {
		display: none;
	}
	.title {
		flex: 1;
		font-family: var(--font-display);
		font-size: 1.1rem;
	}
	.panel :global([role='menuitem']) {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: var(--tap);
		padding: 0 12px;
		border: 0;
		border-radius: var(--radius);
		background: transparent;
		color: var(--text);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	.panel :global([role='menuitem'] svg) {
		flex: none;
		color: var(--pink);
	}
	.panel :global([role='menuitem']:hover),
	.panel :global([role='menuitem']:focus-visible) {
		background: var(--accent-soft);
	}
	.panel :global([role='menuitem']:disabled) {
		opacity: 0.5;
		cursor: default;
	}
	.panel :global(.danger),
	.panel :global(.danger svg) {
		color: var(--danger);
	}
	.panel :global(hr) {
		width: calc(100% - 16px);
		margin: 4px 8px;
		border: 0;
		border-top: 1px solid var(--border);
	}
	@media (max-width: 640px) {
		.scrim {
			display: block;
			position: fixed;
			inset: 0;
			z-index: 24;
			background: var(--scrim);
		}
		.panel {
			position: fixed;
			top: auto;
			bottom: 0;
			inset-inline: 0;
			width: auto;
			max-height: 85dvh;
			overflow-y: auto;
			padding: 10px 12px 16px;
			border-radius: var(--radius-card) var(--radius-card) 0 0;
			background: var(--surface);
		}
		.top {
			display: flex;
			align-items: center;
			gap: 10px;
			padding: 0 6px 10px;
			margin-bottom: 4px;
			border-bottom: 1px solid var(--border);
		}
		.panel :global([role='menuitem']) {
			min-height: 48px;
		}
	}
</style>
