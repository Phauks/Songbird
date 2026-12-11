<script lang="ts">
	// The guest page's side menu on wide screens (900px and up), in place of the tabs under the
	// search box (guest page mockup, Trevor 2026-12-05: "guest page should look better reflective
	// of device it is on"; https://claude.ai/artifact/KjP2LEM2YGUWZ7FzkzVCNK). The same places as
	// the tabs, and the account and the language at its foot, on the host's own side menu parts.
	import SideRail from '#lib/ui/kit/SideRail.svelte';
	import RailPlace from '#lib/ui/kit/RailPlace.svelte';
	import LanguagePicker from '#lib/ui/LanguagePicker.svelte';
	import GuestAccount from '#lib/ui/GuestAccount.svelte';
	import { Compass, Heart, History, Trophy } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	type Tab = 'search' | 'favorites' | 'sung' | 'standings';
	let { tab, standings, onpick }: { tab: Tab; standings: boolean; onpick: (tab: Tab) => void } = $props();
</script>

<SideRail label={m.phone_find_song()}>
	{#snippet places()}
		<RailPlace icon={Compass} label={m.phone_tab_discover()} here={tab === 'search'} onclick={() => onpick('search')} />
		<RailPlace icon={Heart} filled label={m.phone_tab_favorites()} here={tab === 'favorites'} onclick={() => onpick('favorites')} />
		<RailPlace icon={History} label={m.phone_tab_sung()} here={tab === 'sung'} onclick={() => onpick('sung')} />
		{#if standings}
			<RailPlace icon={Trophy} label={m.phone_tab_standings()} here={tab === 'standings'} onclick={() => onpick('standings')} />
		{/if}
	{/snippet}
	{#snippet foot()}
		<GuestAccount rail />
		<LanguagePicker row />
	{/snippet}
</SideRail>
