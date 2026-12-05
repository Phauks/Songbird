<script lang="ts">
	// The host screen's top bar (approved top search mockup, Trevor 2026-12-04:
	// https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1#page-search): the song search on every place,
	// the alerts and the room (Trevor: "room code may benefit from being in top, with new search"),
	// one button with the code and the guests that opens the room menu (RoomMenu.svelte), then the
	// Settings cog (approved Settings cog mockup, Trevor 2026-12-04). The song on stage sits beside the
	// search (NowPlayingMini.svelte, Trevor 2026-12-05). Below 900px wide the logo,
	// alerts, room and cog share the logo bar's first row (BrandBar); the search and the song share the next.
	import BrandBar from '#lib/ui/kit/BrandBar.svelte';
	import HostSearch from '#lib/ui/HostSearch.svelte';
	import BrowseBack from '#lib/ui/BrowseBack.svelte';
	import NowPlayingMini from '#lib/ui/NowPlayingMini.svelte';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import RoomMenu from '#lib/ui/RoomMenu.svelte';
	import AlertsMenu from '#lib/ui/AlertsMenu.svelte';
	import type { HelpTopicId, Problem } from '#lib/core/errors/problems.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { Settings } from '#lib/ui/icons.ts';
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
		<div class="room"><RoomMenu {room} /></div>
		<button
			class="cog"
			aria-label={m.settings_open()}
			aria-expanded={hostPlace.settingsOpen}
			onclick={() => (hostPlace.settingsOpen = !hostPlace.settingsOpen)}
		>
			<Settings size={22} aria-hidden="true" />
		</button>
	</BrandBar>
</div>

<style>
	/* The logo bar (BrandBar) holds everything; this keeps it on top while the page scrolls and
	   reaches the page's edges. */
	.topbar {
		position: sticky;
		top: 0;
		z-index: 20;
		margin: -1.5rem -2rem 0;
		background: var(--bg);
		border-bottom: 1px solid var(--border);
		container: topbar / inline-size;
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
	.alerts {
		flex: none;
	}
	/* AlertsMenu draws nothing while there is no alert; then its spot takes no room. */
	.alerts:empty {
		display: none;
	}
	.cog {
		flex: none;
		display: grid;
		place-items: center;
		width: 52px;
		height: 52px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius);
		background: transparent;
		color: var(--text-soft);
	}
	.cog:hover {
		background: var(--surface-2);
	}
	.cog[aria-expanded='true'] {
		border-color: var(--accent);
		background: var(--accent-soft);
		color: var(--text);
	}
	/* With Help or Settings open beside it the bar is narrower than the window: the room button
	   drops its words, as on narrow screens, so the search keeps its room. */
	@container topbar (max-width: 960px) {
		.room :global(.word),
		.room :global(.long) {
			display: none;
		}
		.room :global(.short) {
			display: inline;
		}
	}
	/* Narrow screens: logo, alerts, room and cog in the bar's first row, the search under them. */
	@media (max-width: 899px) {
		.topbar {
			margin: -1rem -1rem 0;
			padding-bottom: 0.75rem;
		}
		.search {
			order: 1;
			flex-basis: 100%;
		}
		.cog {
			width: var(--tap);
			height: var(--tap);
		}
	}
</style>
