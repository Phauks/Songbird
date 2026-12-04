<script lang="ts">
	// The host screen's top bar (approved top search mockup, Trevor 2026-12-04:
	// https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1#page-search): the song search on every place,
	// the room code (Trevor: "room code may benefit from being in top, with new search") and the
	// phones count, which opens the phones list. On phones the logo, room code and phones share a
	// row above the search.
	import Logo from '#lib/brand/Logo.svelte';
	import HostSearch from '#lib/ui/HostSearch.svelte';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import PhonesMenu from '#lib/ui/PhonesMenu.svelte';
	import AlertsMenu from '#lib/ui/AlertsMenu.svelte';
	import type { HelpTopicId } from '#lib/core/errors/problems.ts';
	import { QrCode } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		known,
		code,
		joinOpen,
		ontogglejoin,
		hostKey,
		onhelp
	}: {
		room: RoomConnection | null;
		/** Everyone who has sung or queued tonight, for the singer picker. */
		known: readonly string[];
		/** The room code as shown, or null before the room is known. */
		code: string | null;
		joinOpen: boolean;
		ontogglejoin: () => void;
		hostKey: string;
		/** Opens Help on a topic, from an alert's Get help. */
		onhelp: (topic: HelpTopicId) => void;
	} = $props();

	let search = $state<{ startTyping: () => void } | null>(null);

	/** Puts the cursor (or the controller keyboard) in the song search. */
	export function startTyping() {
		search?.startTyping();
	}
</script>

<div class="topbar" aria-label={m.host_top_label()} role="region">
	<span class="brand"><span class="full"><Logo size={22} /></span><span class="mark"><Logo size={22} name={false} /></span></span>
	<div class="search"><HostSearch bind:this={search} {room} {known} /></div>
	<div class="alerts"><AlertsMenu {room} {hostKey} {onhelp} /></div>
	{#if code}
		<button class="code" onclick={ontogglejoin} aria-expanded={joinOpen} aria-label={m.admin_room_code({ code })}>
			<span class="long" aria-hidden="true">{m.admin_room_code({ code })}</span>
			<span class="short" aria-hidden="true">{code}</span>
			<span class="qr"><QrCode size={18} aria-hidden="true" /></span>
		</button>
	{/if}
	<div class="phones"><PhonesMenu {room} /></div>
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
	.phones,
	.alerts {
		flex: none;
	}
	.code {
		flex: none;
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 52px;
		padding: 0 14px;
		border-radius: var(--radius);
	}
	.code {
		white-space: nowrap;
		border: none;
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
	.qr {
		display: flex;
	}
	.short {
		display: none;
	}
	@media (max-width: 899px) {
		.topbar {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto auto auto;
			grid-template-areas:
				'brand alerts code phones'
				'search search search search';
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
		.long {
			display: none;
		}
		.short {
			display: inline;
		}
		.search {
			grid-area: search;
		}
		.code {
			grid-area: code;
			min-height: var(--tap);
			padding: 0 12px;
		}
		.qr {
			display: none;
		}
		.alerts {
			grid-area: alerts;
		}
		.phones {
			grid-area: phones;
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
