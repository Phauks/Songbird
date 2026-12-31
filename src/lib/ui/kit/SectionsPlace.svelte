<script lang="ts" module>
	import type { Component, Snippet } from 'svelte';

	/** One section of a place: its card, its name and line in the list, and its color. */
	export type PlaceSection<Id extends string = string> = {
		card: Id;
		label: string;
		note: string;
		icon: Component<{ size?: number; 'aria-hidden'?: 'true' }>;
		/** A color token, such as var(--blue), for the section's icon. */
		tone: string;
		/** A line above this section in the list, between groups of sections. */
		rule?: boolean;
		/** A small heading above this section in the list, naming the group it starts. */
		heading?: string;
		/** An on/off switch for the section itself, shown in the list (Games: each game and extra). */
		toggle?: { checked: boolean; onclick: () => void };
		/** The section uses the whole width beside the list, for parts laid out in columns (the mic cards). */
		fill?: boolean;
		body: Snippet;
	};
</script>

<script lang="ts" generics="Id extends string">
	// A place made of sections: a list of them on the left and the open one on the right (approved
	// Settings mockup, Trevor 2026-12-05: "B is better long term, but it needs to look better",
	// https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1#page-settingsab). On narrow screens the list
	// shows first and a section opens over it, with Back. No search (Trevor, 2026-12-05). Settings
	// uses it, and so does Games, where each game and extra also has its switch in the list (Trevor,
	// 2026-12-10: "it becomes like a setting nav, with picking on the left ... and details on the right").
	//
	// The list and the open section scroll separately, and a section always opens from its top
	// (Trevor, 2026-12-10: "the left part with the button for what to view should be separately
	// scrollable from the right side. so that details always are at top"). On wide screens the place
	// fills the screen under the top bar: the list scrolls in its column, the section under its name.
	// On narrow screens only one of the two shows, so the page itself scrolls: it goes to the top as
	// a section opens and returns to where the list was on Back.
	import { tick } from 'svelte';
	import Switch from '#lib/ui/kit/Switch.svelte';
	import { ChevronLeft, ChevronRight } from '#lib/ui/icons.ts';
	let {
		sections,
		current,
		onopen,
		label,
		back,
		wide = false
	}: {
		sections: PlaceSection<Id>[];
		/** The open section's card; none shows the list on narrow screens and the first section on wide ones. */
		current: Id | null;
		onopen: (card: Id | null) => void;
		/** Names the list for screen readers. */
		label: string;
		/** Names the Back button that returns to the list on narrow screens. */
		back: string;
		/** A wider list, for rows that also hold a switch. */
		wide?: boolean;
	} = $props();

	const picked = $derived(sections.find((section) => section.card === current) ?? null);
	/** Wide screens always show a section: the one picked, or the first. */
	const shown = $derived(picked ?? sections[0] ?? null);

	const titleId = $props.id();
	let heading = $state<HTMLElement | null>(null);
	let list = $state<HTMLElement | null>(null);
	/** Where the page was scrolled to when a section opened over the list (narrow screens). */
	let listAt = 0;

	/** Narrow screens show the list or the section, never both. */
	function oneAtATime(): boolean {
		return !!list && getComputedStyle(list).display === 'none';
	}

	async function open(card: Id) {
		const before = window.scrollY;
		onopen(card);
		await tick();
		if (oneAtATime()) {
			// The list went away: show the section from its top, and remember the list's place for Back.
			listAt = before;
			window.scrollTo({ top: 0 });
		}
		heading?.focus({ preventScroll: true });
	}

	function close() {
		onopen(null);
	}

	// Back to the list, from its Back button or the back gesture (client/back-steps.svelte.ts):
	// where the list was. Noted after each change, so it is known whether the section covered the list.
	let coveredList = false;
	$effect(() => {
		if (current === null && coveredList) window.scrollTo({ top: listAt });
		coveredList = current !== null && oneAtATime();
	});

	// The open section's row stays in view in the list, also when another part opened the section
	// (Help, an alert). Nothing moves when the row is already in view.
	$effect(() => {
		const card = shown?.card;
		if (!card || !list) return;
		const row = list.querySelector<HTMLElement>('.item.current');
		if (!row) return;
		const top = row.offsetTop - list.offsetTop;
		if (top < list.scrollTop) list.scrollTop = top;
		else if (top + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + row.offsetHeight - list.clientHeight;
	});
</script>

{#snippet tile(section: PlaceSection, size: number)}
	{@const Icon = section.icon}
	<span class="tile" style:--tone={section.tone} style:--tile={`${size}px`}><Icon size={Math.round(size / 2)} aria-hidden="true" /></span>
{/snippet}

<div class="sections" class:picked={!!picked} class:wide>
	<nav class="list" aria-label={label} bind:this={list}>
		{#each sections as section (section.card)}
			{#if section.heading}<span class="group" class:first={section === sections[0]}>{section.heading}</span>{/if}
			<!-- The whole row opens the section: its button is stretched under the row, and the switch sits above it. -->
			<div class="item" class:rule={section.rule} class:current={shown?.card === section.card}>
				<button class="open" aria-current={shown?.card === section.card ? 'true' : undefined} aria-label={section.label} onclick={() => open(section.card)}></button>
				{@render tile(section, 40)}
				<span class="words">
					<strong>{section.label}</strong>
					<span class="note">{section.note}</span>
				</span>
				{#if section.toggle}<span class="toggle"><Switch checked={section.toggle.checked} label={section.label} onclick={section.toggle.onclick} /></span>{/if}
				<span class="go" aria-hidden="true"><ChevronRight size={18} /></span>
			</div>
		{/each}
	</nav>

	{#if shown}
		<section class="pane" class:fill={shown.fill} aria-labelledby={titleId}>
			<header>
				<button class="btn ghost icon back" aria-label={back} onclick={close}>
					<ChevronLeft size={22} aria-hidden="true" />
				</button>
				{@render tile(shown, 52)}
				<span class="words">
					<h2 id={titleId} tabindex="-1" bind:this={heading}>{shown.label}</h2>
					<span class="note">{shown.note}</span>
				</span>
				<!-- Narrow screens hide the list while a section is open, so its switch is here too. -->
				{#if shown.toggle}<span class="pane-toggle"><Switch checked={shown.toggle.checked} label={shown.label} onclick={shown.toggle.onclick} /></span>{/if}
			</header>
			<!-- A new box for each section, so it always starts at its top. -->
			{#key shown.card}
				<div class="scroll">
					<div class="slot body" class:fill={shown.fill} data-card={shown.card} tabindex="-1">{@render shown.body()}</div>
				</div>
			{/key}
		</section>
	{/if}
</div>

<style>
	.sections {
		/* Fills the screen under the top bar (the bar, its line, and the page's padding above and
		   below), so the page does not scroll and the two columns do. Sticky keeps it in place if
		   something above it makes the page a little taller. */
		--place-top: calc(var(--bar-h) + 1px + var(--page-pad));
		position: sticky;
		top: var(--place-top);
		height: calc(100dvh - var(--place-top) - var(--page-pad));
		min-height: 320px;
		display: grid;
		/* The list gives some of its width to the details where the place is narrow, such as a small
		   laptop with the side menu whole: the details keep about 640px until the list is at its
		   narrowest. */
		grid-template-columns: clamp(230px, 100% - 664px, 300px) minmax(0, 1fr);
		grid-template-rows: minmax(0, 1fr);
		gap: 24px;
	}
	.list {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding-inline-end: 16px;
		border-inline-end: 1px solid var(--surface-3);
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	.wide {
		grid-template-columns: clamp(290px, 100% - 604px, 380px) minmax(0, 1fr);
	}
	.item {
		position: relative;
		flex: none;
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 60px;
		padding: 8px 12px;
		border-radius: var(--radius);
		color: var(--text-soft);
	}
	.open {
		position: absolute;
		inset: 0;
		border: 0;
		border-radius: inherit;
		background: transparent;
	}
	.toggle {
		position: relative;
		display: flex;
	}
	.group {
		flex: none;
		margin: 14px 12px 2px;
		font-size: 0.78rem;
		font-weight: 700;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--pink);
	}
	.group.first {
		margin-top: 2px;
	}
	.item.rule {
		margin-top: 9px;
		position: relative;
	}
	.item.rule::before {
		content: '';
		position: absolute;
		inset-inline: 12px;
		top: -6px;
		border-top: 1px solid var(--surface-3);
	}
	.item:hover {
		background: var(--surface);
	}
	.item.current {
		background: var(--surface-3);
		color: var(--text);
		box-shadow: inset 0 0 0 1px var(--border-strong);
	}
	.words {
		display: flex;
		flex-direction: column;
		gap: 2px;
		flex: 1;
		min-width: 0;
	}
	.words strong {
		font-size: 1rem;
	}
	.note {
		font-size: var(--text-small);
		color: var(--faint);
	}
	.item.current .note {
		color: var(--muted);
	}
	.go {
		display: none;
		color: var(--faint);
	}
	.tile {
		flex: none;
		display: grid;
		place-items: center;
		width: var(--tile);
		height: var(--tile);
		border-radius: calc(var(--tile) * 0.28);
		color: var(--tone);
		background: color-mix(in srgb, var(--tone) 16%, var(--surface));
	}
	.pane {
		display: flex;
		flex-direction: column;
		gap: 22px;
		min-width: 0;
		min-height: 0;
		/* A section of setting rows stops at a width that keeps each name near its control, and its
		   scrolling box stops there with it, so the scrollbar sits beside the card and not at the far
		   edge of the screen (Trevor, 2026-12-10: "issue with scrollbar on right side as well"). */
		max-width: var(--pane-max);
		--pane-max: 960px;
	}
	.pane.fill {
		--pane-max: none;
	}
	/* The section scrolls under its name. The bar keeps its room, so a short and a tall section
	   are the same width (Trevor, 2026-12-05: "moving between setting submenus causes reflow"). */
	.scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-gutter: stable;
		/* A little air between the card and the scrollbar. */
		padding-inline-end: 6px;
	}
	.body {
		outline: none;
	}
	header {
		display: flex;
		align-items: center;
		gap: 16px;
	}
	header h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.65rem;
		outline: none;
	}
	header .note {
		font-size: 0.95rem;
		color: var(--muted);
	}
	.back,
	.pane-toggle {
		display: none;
	}
	/* The section's own card keeps its box but not its title: the header above names it. Its parts
	   (h3) read as group labels. */
	.body > :global(.card > h2:first-child),
	.body > :global(.card > header:first-child h2) {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.body > :global(.card > h2:first-child + .row) {
		border-top: 0;
		padding-top: 0;
	}
	.body > :global(.card > h3:first-of-type) {
		margin-top: 0;
	}
	.body > :global(.card h3) {
		margin: 1.25rem 0 0.5rem;
		font-family: var(--font-body);
		font-size: 0.78rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--pink);
	}
	@media (max-width: 899px) {
		.sections {
			position: static;
			height: auto;
			min-height: 0;
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: auto;
			gap: 0;
		}
		.pane {
			--pane-max: none;
		}
		.scroll {
			overflow: visible;
			overscroll-behavior: auto;
			scrollbar-gutter: auto;
			padding-inline-end: 0;
		}
		.list {
			padding: 0;
			gap: 0;
			border: 1px solid var(--border);
			border-radius: var(--radius-card);
			background: var(--surface);
			/* Clip, not hidden: a hidden box is still a scroll box, and with the wide screens' overscroll
			   rule it kept a finger's swipe from reaching the page, so the list could not be scrolled
			   on a phone (Trevor, 2026-12-13: "Unable to scroll on setting page on mobile"). */
			overflow: clip;
			overscroll-behavior: auto;
		}
		.item {
			min-height: 68px;
			padding: 8px 14px;
			border-radius: 0;
		}
		.item + .item {
			border-top: 1px solid var(--surface-3);
		}
		.group {
			margin: 0;
			padding: 14px 14px 6px;
			border-top: 8px solid var(--surface-3);
		}
		.group.first {
			border-top: 0;
		}
		.item.rule {
			margin-top: 0;
			border-top-width: 8px;
		}
		.item.rule::before {
			display: none;
		}
		.item.current {
			background: transparent;
			box-shadow: none;
			color: var(--text-soft);
		}
		.go {
			display: grid;
		}
		.sections:not(.picked) .pane,
		.sections.picked .list {
			display: none;
		}
		header {
			gap: 10px;
		}
		header h2 {
			font-size: 1.35rem;
		}
		header .tile {
			--tile: 40px !important;
		}
		header .note {
			display: none;
		}
		.back {
			display: inline-flex;
			margin-inline-start: -8px;
		}
		.pane-toggle {
			display: flex;
		}
	}
</style>
