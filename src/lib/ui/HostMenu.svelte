<script lang="ts">
	// The host screen's menu (approved side-menu mockup, option A, Trevor 2026-12-04:
	// https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1). On wide screens it is a side menu with the
	// six places; on phones it is a bottom bar with four places and More. The room code and song
	// search sit in the top bar (HostTopBar.svelte, top search mockup, Trevor 2026-12-04). Places and
	// their cards are in src/lib/core/host/places.ts.
	import type { Component, Snippet } from 'svelte';
	import BrandBar from '#lib/ui/kit/BrandBar.svelte';
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import { BAR_PLACES, PLACES, type PlaceId } from '#lib/core/host/places.ts';
	import { placeName } from '#lib/ui/host-settings.ts';
	import { CircleHelp, Compass, Ellipsis, Gamepad, ListMusic, MicVocal, Settings, SlidersHorizontal, Tv } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		place,
		onplace,
		alerts,
		onhelp,
		stage
	}: {
		place: PlaceId;
		onplace: (place: PlaceId) => void;
		/** Problems that need the host, shown on Tonight. */
		alerts: number;
		onhelp: () => void;
		/** The button that opens the stage. */
		stage: Snippet;
	} = $props();

	const ICONS: Record<PlaceId, Component<{ size?: number; 'aria-hidden'?: 'true' }>> = {
		tonight: MicVocal,
		songs: ListMusic,
		discover: Compass,
		sound: SlidersHorizontal,
		tv: Tv,
		games: Gamepad,
		settings: Settings
	};

	/** The phone's More panel. */
	let moreOpen = $state(false);
	const inMore = $derived(!BAR_PLACES.includes(place));

	function goFromSheet(next: PlaceId) {
		moreOpen = false;
		onplace(next);
	}
</script>

{#snippet placeButton(item: PlaceId, onclick: () => void)}
	{@const Icon = ICONS[item]}
	<button class="place" class:here={item === place} aria-current={item === place ? 'page' : undefined} {onclick}>
		<Icon size={22} aria-hidden="true" />
		<span class="name">{placeName(item)}</span>
		{#if item === 'tonight' && alerts > 0}<span class="alert">{alerts}</span>{/if}
	</button>
{/snippet}

<div class="railroom" aria-hidden="true"></div>
<nav class="rail" aria-label={m.host_menu_label()}>
	<div class="brand"><BrandBar tag="div" /></div>
	<div class="places">
		{#each PLACES as item (item)}
			{@render placeButton(item, () => onplace(item))}
		{/each}
	</div>
	<div class="foot">
		<button class="place" onclick={onhelp}><CircleHelp size={22} aria-hidden="true" /><span class="name">{m.admin_help()}</span></button>
		{@render stage()}
	</div>
</nav>

<nav class="bar" aria-label={m.host_menu_label()}>
	{#each BAR_PLACES as item (item)}
		{@const Icon = ICONS[item]}
		<button class="tab" class:here={item === place} aria-current={item === place ? 'page' : undefined} onclick={() => onplace(item)}>
			<span class="pip"><Icon size={22} aria-hidden="true" />{#if item === 'tonight' && alerts > 0}<span class="alert small">{alerts}</span>{/if}</span>
			{placeName(item)}
		</button>
	{/each}
	<button class="tab" class:here={inMore} aria-expanded={moreOpen} onclick={() => (moreOpen = true)}>
		<span class="pip"><Ellipsis size={22} aria-hidden="true" /></span>
		{m.host_place_more()}
	</button>
</nav>

{#if moreOpen}
	<Sheet title={m.host_place_more()} onclose={() => (moreOpen = false)}>
		<div class="sheetlist">
			{#each PLACES.filter((item) => !BAR_PLACES.includes(item)) as item (item)}
				{@render placeButton(item, () => goFromSheet(item))}
			{/each}
			<button
				class="place"
				onclick={() => {
					moreOpen = false;
					onhelp();
				}}><CircleHelp size={22} aria-hidden="true" /><span class="name">{m.admin_help()}</span></button
			>
			{@render stage()}
		</div>
	</Sheet>
{/if}

<style>
	/* The menu is fixed, not sticky: Chrome redraws a sticky menu at a slightly different pixel
	   while the page scrolls under Windows display scaling (125%, 150%), so its icons shook
	   (Trevor, 2026-12-04). This empty box keeps its place in the page. */
	.railroom {
		width: 256px;
		flex: none;
	}
	.rail {
		position: fixed;
		top: 0;
		inset-inline-start: 0;
		z-index: 5;
		width: 256px;
		flex: none;
		box-sizing: border-box;
		height: 100dvh;
		overflow-y: auto;
		padding: 0 14px 22px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		background: var(--menu-bg);
		border-right: 1px solid var(--border);
	}
	/* The logo bar spans the menu's full width, so the logo lines up with the top bar beside it and
	   sits where every other screen has it (BrandBar). */
	.brand {
		margin-inline: -14px;
	}
	.places,
	.foot,
	.sheetlist {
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
	.alert {
		min-width: 22px;
		height: 22px;
		padding: 0 6px;
		box-sizing: border-box;
		border-radius: var(--radius-pill);
		background: var(--gold);
		color: var(--accent-ink);
		font-size: var(--text-small);
		font-weight: 700;
		display: grid;
		place-items: center;
	}
	.bar {
		display: none;
	}
	@media (max-width: 899px) {
		.rail,
		.railroom {
			display: none;
		}
		.bar {
			display: flex;
			position: fixed;
			left: 0;
			right: 0;
			bottom: 0;
			z-index: 10;
			padding: 0 4px env(safe-area-inset-bottom);
			background: var(--menu-bg);
			border-top: 1px solid var(--border);
		}
	}
	.tab {
		flex: 1;
		min-height: 60px;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 4px;
		border: none;
		background: transparent;
		color: var(--muted);
		font: inherit;
		font-size: 0.75rem;
	}
	.pip {
		position: relative;
		display: flex;
		padding: 4px 16px;
		border-radius: var(--radius-pill);
	}
	.tab.here {
		color: var(--text);
	}
	.tab.here .pip {
		background: var(--accent-soft);
	}
	.alert.small {
		position: absolute;
		top: -4px;
		right: 4px;
		min-width: 18px;
		height: 18px;
		font-size: 0.7rem;
	}
</style>
