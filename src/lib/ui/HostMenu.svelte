<script lang="ts">
	// The host screen's menu (approved side-menu mockup, option A, Trevor 2026-12-04:
	// https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1). On wide screens it is a side menu with the
	// room code, "Find a setting" and the six places; on phones it is a bottom bar with four places
	// and More. Places and their cards are in src/lib/core/host/places.ts.
	import type { Component, Snippet } from 'svelte';
	import Logo from '#lib/brand/Logo.svelte';
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import SettingSearch from '#lib/ui/SettingSearch.svelte';
	import { BAR_PLACES, PLACES, type CardId, type PlaceId } from '#lib/core/host/places.ts';
	import { placeName } from '#lib/ui/host-settings.ts';
	import { CircleHelp, Ellipsis, Gamepad, ListMusic, MicVocal, QrCode, Search, Settings2, SlidersHorizontal, Tv } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		place,
		onplace,
		code,
		joinOpen,
		ontogglejoin,
		alerts,
		onhelp,
		onfind,
		stage
	}: {
		place: PlaceId;
		onplace: (place: PlaceId) => void;
		/** The room code as shown, or null before the room is known. */
		code: string | null;
		joinOpen: boolean;
		ontogglejoin: () => void;
		/** Problems that need the host, shown on Tonight. */
		alerts: number;
		onhelp: () => void;
		onfind: (card: CardId) => void;
		/** The button that opens the stage. */
		stage: Snippet;
	} = $props();

	const ICONS: Record<PlaceId, Component<{ size?: number; 'aria-hidden'?: 'true' }>> = {
		tonight: MicVocal,
		songs: ListMusic,
		sound: SlidersHorizontal,
		tv: Tv,
		games: Gamepad,
		setup: Settings2
	};

	/** The phone's More and search panels. */
	let sheet = $state<'more' | 'find' | null>(null);
	const inMore = $derived(!BAR_PLACES.includes(place));

	function goFromSheet(next: PlaceId) {
		sheet = null;
		onplace(next);
	}
	function findFromSheet(card: CardId) {
		sheet = null;
		onfind(card);
	}
</script>

{#snippet codeButton()}
	{#if code}
		<button class="code" onclick={ontogglejoin} aria-expanded={joinOpen}>
			<span>{m.admin_room_code({ code })}</span>
			<QrCode size={18} aria-hidden="true" />
		</button>
	{/if}
{/snippet}

{#snippet placeButton(item: PlaceId, onclick: () => void)}
	{@const Icon = ICONS[item]}
	<button class="place" class:here={item === place} aria-current={item === place ? 'page' : undefined} {onclick}>
		<Icon size={22} aria-hidden="true" />
		<span class="name">{placeName(item)}</span>
		{#if item === 'tonight' && alerts > 0}<span class="alert">{alerts}</span>{/if}
	</button>
{/snippet}

<nav class="rail" aria-label={m.host_menu_label()}>
	<span class="brand"><Logo size={24} /></span>
	{@render codeButton()}
	<SettingSearch onpick={onfind} />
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

<header class="topbar">
	<span class="brand"><Logo size={22} /></span>
	<div class="tools">
		{@render codeButton()}
		<button class="btn ghost icon" aria-label={m.host_find_setting()} onclick={() => (sheet = 'find')}><Search size={18} aria-hidden="true" /></button>
	</div>
</header>

<nav class="bar" aria-label={m.host_menu_label()}>
	{#each BAR_PLACES as item (item)}
		{@const Icon = ICONS[item]}
		<button class="tab" class:here={item === place} aria-current={item === place ? 'page' : undefined} onclick={() => onplace(item)}>
			<span class="pip"><Icon size={22} aria-hidden="true" />{#if item === 'tonight' && alerts > 0}<span class="alert small">{alerts}</span>{/if}</span>
			{placeName(item)}
		</button>
	{/each}
	<button class="tab" class:here={inMore} aria-expanded={sheet === 'more'} onclick={() => (sheet = 'more')}>
		<span class="pip"><Ellipsis size={22} aria-hidden="true" /></span>
		{m.host_place_more()}
	</button>
</nav>

{#if sheet === 'more'}
	<Sheet title={m.host_place_more()} onclose={() => (sheet = null)}>
		<div class="sheetlist">
			{#each PLACES.filter((item) => !BAR_PLACES.includes(item)) as item (item)}
				{@render placeButton(item, () => goFromSheet(item))}
			{/each}
			<button
				class="place"
				onclick={() => {
					sheet = null;
					onhelp();
				}}><CircleHelp size={22} aria-hidden="true" /><span class="name">{m.admin_help()}</span></button
			>
			{@render stage()}
		</div>
	</Sheet>
{:else if sheet === 'find'}
	<Sheet title={m.host_find_setting()} onclose={() => (sheet = null)}>
		<SettingSearch onpick={findFromSheet} autofocus />
	</Sheet>
{/if}

<style>
	.rail {
		position: sticky;
		top: 0;
		align-self: flex-start;
		width: 256px;
		flex: none;
		box-sizing: border-box;
		height: 100dvh;
		overflow-y: auto;
		padding: 22px 14px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		background: var(--menu-bg);
		border-right: 1px solid var(--border);
	}
	.brand {
		display: flex;
		padding: 0 8px 4px;
	}
	.code {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		min-height: var(--tap);
		padding: 0 14px;
		border: none;
		border-radius: var(--radius);
		background: var(--surface-3);
		color: var(--text);
		font: inherit;
		font-weight: 700;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}
	.code[aria-expanded='true'] {
		background: var(--accent-soft);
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
	.topbar,
	.bar {
		display: none;
	}
	@media (max-width: 899px) {
		.rail {
			display: none;
		}
		.topbar {
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 10px;
			padding: 12px 16px 0;
		}
		.tools {
			display: flex;
			gap: 8px;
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
