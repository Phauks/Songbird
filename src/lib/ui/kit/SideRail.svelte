<!--
	The side menu on wide screens (900px and up): the logo at the top, a screen's places under it and
	a few things at its foot. The host screen (HostMenu.svelte, approved side-menu mockup, Trevor
	2026-12-04) and the guest page (GuestMenu.svelte) both use it, so they look alike. Below 900px it
	is hidden and each screen shows its own narrow navigation. Places go in as RailPlace parts.

	With `collapse` it can shrink to its icons (Trevor, 2026-12-10: "are you going to make the left
	sidebar collapsible?"; approved mockup https://claude.ai/artifact/7Dd6jWZ1HtxryKPpGLfcGp). A button at its foot
	collapses and expands it. While collapsed, each icon's name shows beside it under the pointer or
	keyboard focus; with `collapse.hover` the whole menu opens over the page instead, and the page
	under it does not move ("allow option in settings to open on hover as well").
-->
<script lang="ts" module>
	import { getContext } from 'svelte';

	const RAIL = Symbol('side rail');
	type RailState = { readonly icons: boolean };

	/** For parts inside a side menu: `icons` is true while it shows only icons, so they hide their words. Call it as the part starts. */
	export function railState(): RailState | undefined {
		return getContext<RailState | undefined>(RAIL);
	}
</script>

<script lang="ts">
	import { setContext, type Snippet } from 'svelte';
	import BrandBar from './BrandBar.svelte';
	import PanelLeftClose from '@lucide/svelte/icons/panel-left-close';
	import PanelLeftOpen from '@lucide/svelte/icons/panel-left-open';
	import { sideMenuLook } from '#lib/core/host/side-menu.ts';

	let {
		label,
		places,
		foot,
		collapse
	}: {
		label: string;
		places: Snippet;
		foot?: Snippet;
		/** Lets the menu collapse to its icons. Without it the menu is always whole. */
		collapse?: {
			collapsed: boolean;
			/** The collapsed menu opens over the page while the pointer is over it. */
			hover: boolean;
			ontoggle: () => void;
			/** The button's words while the menu is whole, and while it is collapsed. */
			collapseLabel: string;
			expandLabel: string;
		};
	} = $props();

	/** How long the pointer rests on the collapsed menu before it opens, and how long after it leaves the menu closes: long enough that a pointer crossing the menu on its way elsewhere opens nothing (our own choice). */
	const OPEN_AFTER_MS = 120;
	const CLOSE_AFTER_MS = 280;

	/** The pointer or keyboard focus is in the collapsed menu. */
	let peek = $state(false);
	let wait: ReturnType<typeof setTimeout> | undefined;
	const look = $derived(sideMenuLook({ collapsed: collapse?.collapsed ?? false, hover: collapse?.hover ?? false }, peek));
	const icons = $derived(look === 'icons');
	setContext<RailState>(RAIL, {
		get icons() {
			return icons;
		}
	});

	function setPeek(next: boolean, after: number) {
		clearTimeout(wait);
		wait = setTimeout(() => (peek = next), after);
	}
	$effect(() => () => clearTimeout(wait));
	// Expanding or collapsing with the button ends any peek, so the menu collapses in place.
	$effect(() => {
		void collapse?.collapsed;
		clearTimeout(wait);
		peek = false;
	});

	/** The name beside an icon while the menu is collapsed and does not open on hover. */
	let tip = $state<{ text: string; top: number } | null>(null);

	function nameOf(target: EventTarget | null): { text: string; top: number } | null {
		const item = target instanceof Element ? target.closest<HTMLElement>('a, button') : null;
		if (!item) return null;
		const text = item.dataset.name ?? item.textContent?.trim() ?? '';
		if (!text) return null;
		const box = item.getBoundingClientRect();
		return { text, top: box.top + box.height / 2 };
	}

	// A mouse or pen only: a finger has no hover, and its tap goes straight to the place.
	function onpointerover(event: PointerEvent) {
		if (event.pointerType === 'touch' || !collapse?.collapsed) return;
		if (collapse.hover) setPeek(true, OPEN_AFTER_MS);
		else tip = nameOf(event.target);
	}
	function onpointerleave() {
		tip = null;
		if (collapse?.collapsed && collapse.hover) setPeek(false, CLOSE_AFTER_MS);
	}
	// Keyboard focus counts as the pointer; a tap or a press of a place does not (focus-visible).
	function onfocusin(event: FocusEvent) {
		if (!collapse?.collapsed || !(event.target instanceof Element) || !event.target.matches(':focus-visible')) return;
		if (collapse.hover) setPeek(true, 0);
		else tip = nameOf(event.target);
	}
	function onfocusout(event: FocusEvent) {
		tip = null;
		const next = event.relatedTarget;
		if (collapse?.collapsed && collapse.hover && !(next instanceof Node && event.currentTarget instanceof Node && event.currentTarget.contains(next))) {
			setPeek(false, 0);
		}
	}
</script>

<div class="railroom" class:collapsed={collapse?.collapsed} aria-hidden="true"></div>
<nav class="rail" class:icons class:over={look === 'over'} aria-label={label} {onpointerover} {onpointerleave} {onfocusin} {onfocusout}>
	<div class="brand"><BrandBar tag="div" bird={icons} /></div>
	<div class="places">{@render places()}</div>
	<div class="foot">
		{@render foot?.()}
		{#if collapse}
			<button class="toggle" aria-expanded={!collapse.collapsed} onclick={collapse.ontoggle}>
				{#if collapse.collapsed}<PanelLeftOpen size={22} aria-hidden="true" />{:else}<PanelLeftClose size={22} aria-hidden="true" />{/if}
				<span class="name">{collapse.collapsed ? collapse.expandLabel : collapse.collapseLabel}</span>
			</button>
		{/if}
	</div>
</nav>
{#if tip && icons}<span class="tip" style:top="{tip.top}px" aria-hidden="true">{tip.text}</span>{/if}

<style>
	/* The menu is fixed, not sticky: Chrome redraws a sticky menu at a slightly different pixel
	   while the page scrolls under Windows display scaling (125%, 150%), so its icons shook
	   (Trevor, 2026-12-04). This empty box keeps its place in the page. */
	.railroom {
		width: var(--rail-w);
		flex: none;
		transition: width var(--rail-move);
	}
	.railroom,
	.rail,
	.tip {
		--rail-w: 256px;
		/* Collapsed: an icon (22px) with the same space around it as in the whole menu (14px in the
		   place, 14px in the menu), so no icon moves as the menu opens and closes. */
		--rail-w-icons: 78px;
		--rail-move: 160ms ease;
	}
	.railroom.collapsed {
		width: var(--rail-w-icons);
	}
	.rail {
		position: fixed;
		top: 0;
		inset-inline-start: 0;
		z-index: 5;
		width: var(--rail-w);
		flex: none;
		box-sizing: border-box;
		height: 100dvh;
		overflow: hidden auto;
		padding: 0 14px 22px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		background: var(--menu-bg);
		border-inline-end: 1px solid var(--border);
		transition:
			width var(--rail-move),
			box-shadow var(--rail-move);
	}
	.rail.icons {
		width: var(--rail-w-icons);
		/* No bar for a scroll here: it would cover the icons. The menu still scrolls. */
		scrollbar-width: none;
	}
	/* Words in the menu wear the class `name` (RailPlace, the host's Open Soundstage link). Collapsed,
	   they are cut off by the menu's width; this hides the sliver of a first letter that is left.
	   Opacity, not visibility, so each icon keeps its name for screen readers. */
	.rail.icons :global(.name) {
		opacity: 0;
	}
	/* Open over the page, above its top bar, while the pointer is in it. */
	.rail.over {
		z-index: 30;
		box-shadow: 18px 0 40px var(--scrim);
	}
	/* The logo bar spans the menu's full width, so the logo lines up with the top bar beside it and
	   sits where every other screen has it (BrandBar). Collapsed, the bird sits in the middle. */
	.brand {
		margin-inline: -14px;
	}
	.icons .brand {
		--bar-pad: 16px;
	}
	.places,
	.foot {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.places {
		margin-top: 6px;
	}
	.foot {
		margin-top: auto;
		padding-top: 12px;
	}
	/* Looks like a place (RailPlace), so the foot reads as one list. */
	.toggle {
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
		white-space: nowrap;
		overflow: hidden;
	}
	.toggle :global(svg) {
		flex: none;
	}
	.toggle:hover {
		background: var(--surface-2);
	}
	.tip {
		position: fixed;
		z-index: 30;
		inset-inline-start: calc(var(--rail-w-icons) + 6px);
		transform: translateY(-50%);
		padding: 6px 10px;
		border-radius: var(--radius);
		background: var(--surface-3);
		border: 1px solid var(--border-strong);
		color: var(--text);
		font-size: var(--text-small);
		white-space: nowrap;
		pointer-events: none;
	}
	/* A short screen (a small laptop): places keep their full tap height and give up only the space
	   around them, so the whole menu fits 650px and nothing at its foot is cut off. */
	@media (max-height: 719px) {
		.rail {
			--place-h: var(--tap);
			--rule-gap: 3px;
			padding-bottom: 10px;
			gap: 4px;
		}
		.places,
		.foot {
			gap: 2px;
		}
		.places {
			margin-top: 0;
		}
		.foot {
			padding-top: 4px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.railroom,
		.rail {
			transition: none;
		}
	}
	@media (max-width: 899px) {
		.rail,
		.railroom,
		.tip {
			display: none;
		}
	}
</style>
