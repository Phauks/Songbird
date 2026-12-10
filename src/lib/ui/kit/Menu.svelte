<script lang="ts">
	// A "..." button with a menu (approved queue row and player mockups, 2026-12-04,
	// https://claude.ai/artifact/8pHeVja4TPW6MakAHzjKMu, and the song menu in the "Add menu and
	// browsing" mockup, https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-browse).
	// Below the button on wide screens (above it when there is no room below); a panel at the
	// bottom of the screen on narrow ones, with `head` (for example the song's art and name) or
	// `title` at its top. Items are `<button role="menuitem">` (or `menuitemcheckbox` for one that
	// turns on and off), with `<hr />` between groups and
	// class `danger` for one that removes something; `pick(run)` runs a choice and closes the menu.
	// `kind="dialog"` is for a few settings (switches, steppers) or a short note rather than choices.
	// `trigger` gives the button its own face (an icon and a word) in place of "...": it is then a
	// pill, as the player's End button and the mixer's Games lock are (approved Mixer mockup,
	// Trevor 2026-12-10, https://claude.ai/artifact/HGto3rErAPFHJ9WyyR2xe4).
	import type { Snippet } from 'svelte';
	import { Ellipsis, X } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		label,
		open = $bindable(false),
		kind = 'menu',
		title,
		head,
		width = '280px',
		look = 'ghost',
		tone = 'plain',
		align = 'end',
		trigger,
		children
	}: {
		/** Names the button and the menu, for example "More for Dancing Queen". */
		label: string;
		open?: boolean;
		kind?: 'menu' | 'dialog';
		/** A heading at the top of the bottom panel on narrow screens, when there is no `head`. */
		title?: string;
		/** Shown at the top of the bottom panel on narrow screens. */
		head?: Snippet;
		width?: string;
		/** `ghost` is a bare button; `boxed` has the bordered button look of song rows. */
		look?: 'ghost' | 'boxed';
		/** `warn` is the gold look of something held or about to end. Only with `trigger`. */
		tone?: 'plain' | 'warn';
		/** The side of the button the menu lines up with on wide screens: `start` for a button near the start edge. */
		align?: 'start' | 'end';
		/** The button's own face, in place of the "..." icon. */
		trigger?: Snippet;
		children: Snippet<[pick: (run: () => void) => void]>;
	} = $props();

	let root = $state<HTMLElement | null>(null);
	/** Opens above the button when there is no room below it (near the bottom of a list or the screen). */
	let up = $state(false);
	const menuId = $props.id();
	/** Room the menu needs: about six rows (our own measure). */
	const MENU_HEIGHT = 320;
	/** The room it has on the side it opens to; a longer menu scrolls inside it rather than run off the screen. */
	let space = $state<number | null>(null);
	/** Kept clear between the menu and the edge of the screen. */
	const EDGE = 12;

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
			space = Math.max(MENU_HEIGHT, (up ? button.top : bottom - button.bottom) - 6 - EDGE);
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
		class="btn more"
		class:icon={!trigger}
		class:pill={!!trigger}
		class:warn={!!trigger && tone === 'warn'}
		class:ghost={look === 'ghost' && !trigger}
		class:on={open}
		aria-label={label}
		aria-haspopup={kind}
		aria-expanded={open}
		aria-controls={menuId}
		onclick={toggle}
	>
		{#if trigger}{@render trigger()}{:else}<Ellipsis size={20} aria-hidden="true" />{/if}
	</button>

	{#if open}
		<div class="scrim" aria-hidden="true"></div>
		<div
			class="menu"
			class:up
			class:start={align === 'start'}
			id={menuId}
			role={kind}
			aria-label={label}
			style:--menu-width={width}
			style:--menu-room={space === null ? undefined : `${space}px`}
		>
			<div class="head">
				{#if head}{@render head()}{:else if title}<strong class="title">{title}</strong>{/if}
				<button class="btn ghost icon close" aria-label={m.common_close()} onclick={() => (open = false)}><X size={18} aria-hidden="true" /></button>
			</div>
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
		background: var(--accent-soft);
		color: var(--pink);
	}
	.more.pill {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.35rem;
		min-height: var(--tap);
		padding: 0 0.8rem;
		border-radius: var(--radius-pill);
		font-weight: 700;
		white-space: nowrap;
	}
	.more.pill :global(svg) {
		flex: none;
	}
	.more.warn,
	.more.warn.on {
		background: var(--warn-bg);
		color: var(--gold);
	}
	.scrim {
		display: none;
	}
	.menu {
		position: absolute;
		top: calc(100% + 6px);
		inset-inline-end: 0;
		z-index: 25;
		width: var(--menu-width);
		max-height: var(--menu-room, none);
		overflow-y: auto;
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
	.menu.up {
		top: auto;
		bottom: calc(100% + 6px);
	}
	.menu.start {
		inset-inline: 0 auto;
	}
	.head {
		display: none;
	}
	.title {
		flex: 1;
		font-family: var(--font-display);
		font-size: 1.1rem;
	}
	.menu :global([role^='menuitem']) {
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
	.menu :global([role^='menuitem'] svg) {
		flex: none;
		color: var(--pink);
	}
	.menu :global([role^='menuitem']:hover),
	.menu :global([role^='menuitem']:focus-visible) {
		background: var(--accent-soft);
	}
	.menu :global([role^='menuitem']:disabled) {
		opacity: 0.5;
		cursor: default;
	}
	/* Pick-one chips inside a menu: the menu already has the fill a chip has elsewhere. */
	.menu :global(button.chip:not(.selected)) {
		background: var(--surface-2);
	}
	.menu :global(.danger),
	.menu :global(.danger svg) {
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
		.close {
			margin-inline-start: auto;
		}
		.menu :global([role^='menuitem']) {
			min-height: 48px;
		}
		.menu :global(button.chip:not(.selected)) {
			background: var(--btn-fill);
		}
	}
</style>
