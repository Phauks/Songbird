<script lang="ts">
	// A "..." button with a menu (approved queue row mockup, https://claude.ai/artifact/8pHeVja4TPW6MakAHzjKMu,
	// and the song menu in the "Add menu and browsing" mockup, https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-browse).
	// Below the button on wide screens; a panel at the bottom of the screen on narrow ones, with
	// `head` (for example the song's art and name) at its top. Items are `<button role="menuitem">`,
	// with `<hr />` between groups; `pick(run)` runs a choice and closes the menu.
	import type { Snippet } from 'svelte';
	import { Ellipsis, X } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		label,
		head,
		children,
		look = 'ghost'
	}: {
		/** Names the button and the menu, for example "More for Dancing Queen". */
		label: string;
		/** Shown at the top of the bottom panel on narrow screens. */
		head?: Snippet;
		children: Snippet<[pick: (run: () => void) => void]>;
		/** `ghost` is a bare button; `boxed` has the bordered button look of song rows. */
		look?: 'ghost' | 'boxed';
	} = $props();

	let root = $state<HTMLElement | null>(null);
	let open = $state(false);
	/** Opens above the button when there is no room below it (near the bottom of a list or the screen). */
	let up = $state(false);
	const menuId = $props.id();
	/** Room the menu needs: about six rows (our own measure). */
	const MENU_HEIGHT = 320;

	function toggle() {
		if (!open && root) {
			const button = root.getBoundingClientRect();
			let bottom = window.innerHeight;
			for (let parent = root.parentElement; parent; parent = parent.parentElement) {
				const overflow = getComputedStyle(parent).overflowY;
				if (overflow === 'auto' || overflow === 'scroll') {
					bottom = Math.min(bottom, parent.getBoundingClientRect().bottom);
					break;
				}
			}
			up = bottom - button.bottom < MENU_HEIGHT && button.top > MENU_HEIGHT;
		}
		open = !open;
	}

	function pick(run: () => void) {
		open = false;
		run();
	}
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
		class="btn icon more"
		class:ghost={look === 'ghost'}
		class:on={open}
		aria-label={label}
		aria-haspopup="menu"
		aria-expanded={open}
		aria-controls={menuId}
		onclick={toggle}
	>
		<Ellipsis size={20} aria-hidden="true" />
	</button>

	{#if open}
		<div class="scrim" aria-hidden="true"></div>
		<div class="menu" class:up id={menuId} role="menu" aria-label={label}>
			{#if head}
				<div class="head">
					{@render head()}
					<button class="btn ghost icon" aria-label={m.common_close()} onclick={() => (open = false)}><X size={18} aria-hidden="true" /></button>
				</div>
			{/if}
			{@render children(pick)}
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
	.menu {
		position: absolute;
		top: calc(100% + 6px);
		inset-inline-end: 0;
		z-index: 25;
		width: 280px;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		padding: 6px;
		border-radius: var(--radius-card);
		border: 1px solid var(--border-strong);
		background: var(--surface-3);
		box-shadow: 0 18px 40px var(--scrim);
	}
	.menu.up {
		top: auto;
		bottom: calc(100% + 6px);
	}
	.head {
		display: none;
	}
	.menu :global([role='menuitem']) {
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
	.menu :global([role='menuitem'] svg) {
		flex: none;
		color: var(--pink);
	}
	.menu :global([role='menuitem']:hover),
	.menu :global([role='menuitem']:focus-visible) {
		background: var(--accent-soft);
	}
	.menu :global([role='menuitem'].danger),
	.menu :global([role='menuitem'].danger svg) {
		color: var(--danger);
	}
	.menu :global(hr) {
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
		.menu,
		.menu.up {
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
		.head {
			display: flex;
			align-items: center;
			gap: 10px;
			padding: 0 6px 10px;
			margin-bottom: 4px;
			border-bottom: 1px solid var(--border);
		}
		.menu :global([role='menuitem']) {
			min-height: 48px;
		}
	}
</style>
