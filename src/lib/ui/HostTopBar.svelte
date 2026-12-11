<script lang="ts">
	// The host screen's top bar (approved top search mockup, Trevor 2026-12-04:
	// https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1#page-search): the song search on every place,
	// the alerts and the room (Trevor: "room code may benefit from being in top, with new search"),
	// one button with the code and the guests that opens the room menu (RoomMenu.svelte). Settings is
	// a place in the side menu, not a cog here (Trevor, 2026-12-05). The song on stage sits beside the
	// search (NowPlayingMini.svelte, Trevor 2026-12-05). The rented GPU's button sits before the room
	// (GpuMenu.svelte, approved mockup 2026-12-05). Below 900px wide the logo, alerts and room
	// share the logo bar's first row (BrandBar); the search and the song share the next.
	import BrandBar from '#lib/ui/kit/BrandBar.svelte';
	import HostSearch from '#lib/ui/HostSearch.svelte';
	import BrowseBack from '#lib/ui/BrowseBack.svelte';
	import NowPlayingMini from '#lib/ui/NowPlayingMini.svelte';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import RoomMenu from '#lib/ui/RoomMenu.svelte';
	import AlertsMenu from '#lib/ui/AlertsMenu.svelte';
	import GpuMenu from '#lib/ui/GpuMenu.svelte';
	import type { HelpTopicId, Problem } from '#lib/core/errors/problems.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		hostKey,
		onhelp,
		onreport
	}: {
		room: RoomConnection | null;
		hostKey: string;
		/** Opens Help on a topic, from an alert's Get help. */
		onhelp: (topic: HelpTopicId) => void;
		/** Report a crash, from a crash alert. */
		onreport: (problem: Problem) => void;
	} = $props();
</script>

<div class="topbar" aria-label={m.host_top_label()} role="region">
	<BrandBar tag="div" logo="narrow" compact>
		<div class="search"><BrowseBack /><HostSearch {room} /><NowPlayingMini {room} live={room?.state ?? null} /></div>
		<div class="alerts"><AlertsMenu {room} {hostKey} {onhelp} {onreport} /></div>
		<div class="gpu"><GpuMenu {room} {hostKey} /></div>
		<div class="room"><RoomMenu {room} /></div>
	</BrandBar>
</div>

<style>
	/* The logo bar (BrandBar) holds everything; this keeps it on top while the page scrolls and
	   reaches the page's edges. */
	.topbar {
		position: sticky;
		top: 0;
		z-index: 20;
		margin: 0 calc(-1 * var(--page-pad));
		background: var(--bg);
		border-bottom: 1px solid var(--border);
		container: topbar / inline-size;
	}
	/* Wide screens: the bar's things keep the page's own edges and its widest width (--page-max),
	   so the search starts above the first card and the room button ends above the last one, with
	   the side menu whole or collapsed (Trevor, 2026-12-10). The bar's line still crosses the screen. */
	@media (min-width: 900px) {
		.topbar > :global(.brandbar) {
			max-width: calc(var(--page-max) + 2 * var(--page-pad));
			margin-inline: auto;
			padding-inline: var(--page-pad);
		}
	}
	.search {
		flex: 1;
		min-width: 0;
		display: flex;
		gap: 12px;
	}
	.search > :global(.topsearch) {
		flex: 1;
		min-width: 0;
	}
	.room,
	.gpu,
	.alerts {
		flex: none;
	}
	/* An open search takes the bar's whole width, so a full bar never crunches it (Trevor,
	   2026-12-06: "whenever opening search, it should always be full width"). The song beside it
	   steps aside until the search closes. */
	.search:has(:global(.topsearch.open)) > :global(.mini) {
		display: none;
	}
	@media (min-width: 900px) {
		.topbar:has(:global(.topsearch.open)) :is(.alerts, .gpu, .room) {
			display: none;
		}
	}
	/* AlertsMenu draws nothing while there is no alert; then its spot takes no room. */
	.alerts:empty,
	.gpu:empty {
		display: none;
	}
	/* With Help open beside it the bar is narrower than the window: the room button
	   drops its words, as on narrow screens, so the search keeps its room. */
	@container topbar (max-width: 960px) {
		.room :global(.word),
		.room :global(.long) {
			display: none;
		}
		.room :global(.short) {
			display: inline;
		}
		.gpu :global(.wide) {
			display: none;
		}
		.gpu :global(.narrow) {
			display: inline-block;
		}
	}
	/* Narrow screens: logo, alerts and room in the bar's first row, the search under them. */
	@media (max-width: 899px) {
		.topbar {
			padding-bottom: 0.75rem;
		}
		/* The search's results open across the whole row, not just the box beside the back button
		   and the player, so song names have room (found 2026-12-05 at 412 px: "A d.."). */
		.search {
			order: 1;
			flex-basis: 100%;
			position: relative;
		}
		.search > :global(.topsearch) {
			position: static;
		}
	}
</style>
