<script lang="ts">
	// The host screen's menu (approved side-menu mockup, option A, Trevor 2026-12-04:
	// https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1). On wide screens it is a side menu with the
	// six places; on phones it is a bottom bar with four places and More. The room code and song
	// search sit in the top bar (HostTopBar.svelte, top search mockup, Trevor 2026-12-04). Places and
	// their cards are in src/lib/core/host/places.ts. The side menu collapses to its icons with the
	// button at its foot, and the device remembers it (src/lib/client/side-menu.svelte.ts; Trevor,
	// 2026-12-10).
	import type { Component, Snippet } from 'svelte';
	import RailPlace from '#lib/ui/kit/RailPlace.svelte';
	import RailRule from '#lib/ui/kit/RailRule.svelte';
	import SideRail from '#lib/ui/kit/SideRail.svelte';
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import { BAR_PLACES, FOOT_PLACES, PLACE_GROUPS, PLACES, type PlaceId } from '#lib/core/host/places.ts';
	import { placeName } from '#lib/ui/host-settings.ts';
	import { sideMenu } from '#lib/client/side-menu.svelte.ts';
	import { onMount } from 'svelte';
	import { account } from '#lib/client/account.svelte.ts';
	import { CircleUserRound, Compass, Ellipsis, Gamepad, ListMusic, ListOrdered, Mic, Settings, SlidersVertical, Tv } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		place,
		onplace,
		alerts,
		stage,
		onaccount
	}: {
		place: PlaceId;
		onplace: (place: PlaceId) => void;
		/** Problems that need the host, shown on Queue. */
		alerts: number;
		/** The button that opens the stage. */
		stage: Snippet;
		/** Opens Settings > Account. */
		onaccount: () => void;
	} = $props();

	const ICONS: Record<PlaceId, Component<{ size?: number; 'aria-hidden'?: 'true' }>> = {
		queue: ListOrdered,
		songs: ListMusic,
		discover: Compass,
		mixer: SlidersVertical,
		mics: Mic,
		tv: Tv,
		games: Gamepad,
		settings: Settings
	};

	onMount(() => {
		sideMenu.load();
		void account.load();
	});

	/** The phone's More panel. */
	let moreOpen = $state(false);
	const inMore = $derived(!BAR_PLACES.includes(place));

	function goFromSheet(next: PlaceId) {
		moreOpen = false;
		onplace(next);
	}
</script>

{#snippet placeButton(item: PlaceId, onclick: () => void)}
	<RailPlace icon={ICONS[item]} label={placeName(item)} here={item === place} {onclick}>
		{#if item === 'queue' && alerts > 0}<span class="alert">{alerts}</span>{/if}
	</RailPlace>
{/snippet}

<!-- The account, under Settings (approved accounts mockup, Trevor 2026-12-11): its name when signed in, Sign in when not. -->
{#snippet accountButton(onclick: () => void)}
	{#if account.answer}
		<RailPlace icon={CircleUserRound} label={account.view?.name ?? m.account_sign_in()} here={false} {onclick} />
	{/if}
{/snippet}

<SideRail
	label={m.host_menu_label()}
	collapse={{
		collapsed: sideMenu.choice.collapsed,
		hover: sideMenu.choice.hover,
		ontoggle: () => sideMenu.set({ collapsed: !sideMenu.choice.collapsed }),
		collapseLabel: m.side_menu_collapse(),
		expandLabel: m.side_menu_expand()
	}}
>
	{#snippet places()}
		<!-- A thin line between groups of places, and above the foot, so the groups read when the menu is collapsed to icons (Trevor, 2026-12-10). -->
		{#each PLACE_GROUPS as group, index (group[0])}
			{#if index > 0}<RailRule />{/if}
			{#each group as item (item)}
				{@render placeButton(item, () => onplace(item))}
			{/each}
		{/each}
	{/snippet}
	{#snippet foot()}
		<!-- Settings is pinned here, and Help is one of its sections (Trevor, 2026-12-10). -->
		<RailRule />
		{#each FOOT_PLACES as item (item)}
			{@render placeButton(item, () => onplace(item))}
		{/each}
		{@render accountButton(onaccount)}
		{@render stage()}
	{/snippet}
</SideRail>

<nav class="bar" aria-label={m.host_menu_label()}>
	{#each BAR_PLACES as item (item)}
		{@const Icon = ICONS[item]}
		<button class="tab" class:here={item === place} aria-current={item === place ? 'page' : undefined} onclick={() => onplace(item)}>
			<span class="pip"><Icon size={22} aria-hidden="true" />{#if item === 'queue' && alerts > 0}<span class="alert small">{alerts}</span>{/if}</span>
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
			{@render accountButton(() => {
				moreOpen = false;
				onaccount();
			})}
			{@render stage()}
		</div>
	</Sheet>
{/if}

<style>
	.sheetlist {
		display: flex;
		flex-direction: column;
		gap: 4px;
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
