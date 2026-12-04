<script lang="ts">
	// Settings behind the cog in the top bar (approved Settings cog mockup, Trevor 2026-12-04:
	// https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1#page-settings, "just add a cog to the top
	// right of the screen ... and call it a day"). It replaces the Setup place and opens over the
	// right side of the page like Help, full screen on narrow screens. The page passes the cards in,
	// so each keeps the props it had in Setup.
	import type { Snippet } from 'svelte';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { X } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { children }: { children: Snippet } = $props();

	let heading = $state<HTMLElement | null>(null);

	$effect(() => {
		heading?.focus({ preventScroll: true });
	});

	function close() {
		hostPlace.settingsOpen = false;
	}
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && !event.defaultPrevented && close()} />

<aside class="settings" aria-labelledby="settings-title">
	<header>
		<h1 id="settings-title" tabindex="-1" bind:this={heading}>{m.settings_title()}</h1>
		<button class="btn ghost icon" aria-label={m.common_close()} onclick={close}><X size={20} aria-hidden="true" /></button>
	</header>
	<div class="cards">
		{@render children()}
	</div>
</aside>

<style>
	.settings {
		position: fixed;
		top: 0;
		right: 0;
		bottom: 0;
		z-index: 50;
		width: min(var(--help-width), 100%);
		box-sizing: border-box;
		overflow-y: auto;
		overscroll-behavior: contain;
		background: var(--menu-bg);
		border-left: 1px solid var(--border-strong);
		box-shadow: -18px 0 50px var(--scrim);
		padding: 0 1.25rem 1.25rem;
	}
	header {
		position: sticky;
		top: 0;
		z-index: 1;
		margin: 0 -1.25rem 1rem;
		padding: 1rem 1.25rem;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.85rem;
		background: var(--menu-bg);
		border-bottom: 1px solid var(--border);
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.5rem;
		outline: none;
	}
	.cards {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
</style>
