<script lang="ts">
	// The host screen's top bar (approved top search mockup, Trevor 2026-12-04:
	// https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1#page-search): the song search on every place,
	// the alerts and the room (Trevor: "room code may benefit from being in top, with new search"),
	// one button with the code and the guests that opens the room menu (RoomMenu.svelte). On narrow
	// screens the logo, alerts and room share a row above the search.
	import Logo from '#lib/brand/Logo.svelte';
	import HostSearch from '#lib/ui/HostSearch.svelte';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import RoomMenu from '#lib/ui/RoomMenu.svelte';
	import AlertsMenu from '#lib/ui/AlertsMenu.svelte';
	import type { HelpTopicId } from '#lib/core/errors/problems.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		hostKey,
		onhelp
	}: {
		room: RoomConnection | null;
		hostKey: string;
		/** Opens Help on a topic, from an alert's Get help. */
		onhelp: (topic: HelpTopicId) => void;
	} = $props();
</script>

<div class="topbar" aria-label={m.host_top_label()} role="region">
	<span class="brand"><span class="full"><Logo size={22} /></span><span class="mark"><Logo size={22} name={false} /></span></span>
	<div class="search"><HostSearch {room} /></div>
	<div class="alerts"><AlertsMenu {room} {hostKey} {onhelp} /></div>
	<div class="room"><RoomMenu {room} /></div>
</div>

<style>
	.topbar {
		position: sticky;
		top: 0;
		z-index: 20;
		display: flex;
		align-items: center;
		gap: 0.75rem;
		margin: -1.5rem -2rem 0;
		padding: 1rem 2rem;
		background: var(--bg);
		border-bottom: 1px solid var(--border);
	}
	.brand {
		display: none;
	}
	.search {
		flex: 1;
		min-width: 0;
		display: flex;
	}
	.room,
	.alerts {
		flex: none;
	}
	@media (max-width: 899px) {
		.topbar {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto auto;
			grid-template-areas:
				'brand alerts room'
				'search search search';
			gap: 0.6rem;
			margin: -1rem -1rem 0;
			padding: 0.75rem 1rem;
		}
		.brand {
			display: flex;
			grid-area: brand;
			min-width: 0;
			overflow: hidden;
		}
		.search {
			grid-area: search;
		}
		.alerts {
			grid-area: alerts;
		}
		.room {
			grid-area: room;
		}
	}
	/* Room for the alerts button on the narrowest screens: the bird without its name. */
	.mark {
		display: none;
	}
	@media (max-width: 420px) {
		.full {
			display: none;
		}
		.mark {
			display: flex;
		}
	}
</style>
