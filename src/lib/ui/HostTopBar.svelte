<script lang="ts">
	// The host screen's top bar (approved top search mockup, Trevor 2026-12-04:
	// https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1#page-search): the song search on every place,
	// the room code (Trevor: "room code may benefit from being in top, with new search") and the
	// phones count, which opens the phones list, then the Settings cog (approved Settings cog mockup,
	// Trevor 2026-12-04). Below 900px wide the logo, alerts, room code, phones and cog share the logo
	// bar's first row (BrandBar) and the search has a row of its own.
	import BrandBar from '#lib/ui/kit/BrandBar.svelte';
	import HostSearch from '#lib/ui/HostSearch.svelte';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import PhonesMenu from '#lib/ui/PhonesMenu.svelte';
	import AlertsMenu from '#lib/ui/AlertsMenu.svelte';
	import type { HelpTopicId } from '#lib/core/errors/problems.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { QrCode, Settings } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		code,
		joinOpen,
		ontogglejoin,
		hostKey,
		onhelp
	}: {
		room: RoomConnection | null;
		/** The room code as shown, or null before the room is known. */
		code: string | null;
		joinOpen: boolean;
		ontogglejoin: () => void;
		hostKey: string;
		/** Opens Help on a topic, from an alert's Get help. */
		onhelp: (topic: HelpTopicId) => void;
	} = $props();
</script>

<div class="topbar" aria-label={m.host_top_label()} role="region">
	<BrandBar tag="div" logo="narrow" compact>
		<div class="search"><HostSearch {room} /></div>
		<div class="alerts"><AlertsMenu {room} {hostKey} {onhelp} /></div>
		{#if code}
			<button class="code" onclick={ontogglejoin} aria-expanded={joinOpen} aria-label={m.admin_room_code({ code })}>
				<span class="long" aria-hidden="true">{m.admin_room_code({ code })}</span>
				<span class="short" aria-hidden="true">{code}</span>
				<span class="qr"><QrCode size={18} aria-hidden="true" /></span>
			</button>
		{/if}
		<div class="phones"><PhonesMenu {room} /></div>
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
	}
	.phones,
	.alerts {
		flex: none;
	}
	/* AlertsMenu draws nothing while there is no alert; then its spot takes no room. */
	.alerts:empty {
		display: none;
	}
	.code {
		flex: none;
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 52px;
		padding: 0 14px;
		border-radius: var(--radius);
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
	/* With Help or Settings open beside it the bar is narrower than the window: the room code and
	   the phones count drop their words so the search keeps its room. */
	@container topbar (max-width: 960px) {
		.long,
		.qr,
		.phones :global(.long) {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
		.short,
		.phones :global(.short) {
			display: inline;
		}
	}
	/* Narrow screens: logo, alerts, room code and phones in the bar's first row, the search under them. */
	@media (max-width: 899px) {
		.topbar {
			margin: -1rem -1rem 0;
			padding-bottom: 0.75rem;
		}
		.search {
			order: 1;
			flex-basis: 100%;
		}
		.long {
			display: none;
		}
		.short {
			display: inline;
		}
		.code {
			min-height: var(--tap);
			padding: 0 12px;
		}
		.qr {
			display: none;
		}
		.cog {
			width: var(--tap);
			height: var(--tap);
		}
	}
</style>
