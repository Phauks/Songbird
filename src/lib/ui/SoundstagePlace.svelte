<script lang="ts">
	// The Soundstage place on the host screen. It works like Settings and Games (Trevor, 2026-12-10:
	// "revise soundstage to use similar format as settings and games"): each card is a row in a list,
	// and the picked one shows beside it (kit/SectionsPlace.svelte; approved mockup,
	// https://claude.ai/artifact/6ThoZcrBrbknJQw8VuScLK). Guest photos has its switch in
	// the list, as each game does. Screens comes first (approved Screens mockup, Trevor 2026-12-06,
	// https://claude.ai/artifact/VLWfT6pyeUxzx12P2t55zp).
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { CardId } from '#lib/core/host/places.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import DisplayPanel from '#lib/ui/DisplayPanel.svelte';
	import FactsPanel from '#lib/ui/FactsPanel.svelte';
	import GuestPhotosPanel from '#lib/ui/GuestPhotosPanel.svelte';
	import ReadingPanel from '#lib/ui/ReadingPanel.svelte';
	import ScreensCard from '#lib/ui/ScreensCard.svelte';
	import StageLookPanel from '#lib/ui/StageLookPanel.svelte';
	import SectionsPlace, { type PlaceSection } from '#lib/ui/kit/SectionsPlace.svelte';
	import { Lightbulb, Monitor, Sparkles, Tv } from '#lib/ui/icons.ts';
	import ImageIcon from '@lucide/svelte/icons/image';
	import Type from '@lucide/svelte/icons/type';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		live,
		hostKey,
		screenCode,
		output
	}: {
		room: RoomConnection | null;
		live: RoomState;
		hostKey: string;
		/** A code from a waiting screen's QR, filled in on Screens. */
		screenCode: string;
		/** This host screen's sound output id. */
		output: string;
	} = $props();

	const sections = $derived<PlaceSection<CardId>[]>([
		{ card: 'screens', label: m.screens_title(), note: m.soundstage_screens_note(), icon: Monitor, tone: 'var(--blue)', body: screens },
		{ card: 'tvDisplay', label: m.admin_display_title(), note: m.soundstage_display_note(), icon: Tv, tone: 'var(--violet)', body: display },
		{ card: 'stageLook', label: m.look_title(), note: m.soundstage_look_note(), icon: Sparkles, tone: 'var(--pink)', body: look },
		{
			card: 'guestPhotos',
			label: m.photos_title(),
			note: m.soundstage_photos_note(),
			icon: ImageIcon,
			tone: 'var(--gold)',
			toggle: { checked: live.display.guestPhotos, onclick: () => room?.send({ type: 'display', display: { guestPhotos: !live.display.guestPhotos } }) },
			body: photos
		},
		{ card: 'reading', label: m.reading_title(), note: m.soundstage_reading_note(), icon: Type, tone: 'var(--rose)', body: reading },
		{ card: 'facts', label: m.facts_title(), note: m.soundstage_facts_note(), icon: Lightbulb, tone: 'var(--gold)', body: facts }
	]);
</script>

<SectionsPlace {sections} current={hostPlace.tvSection} onopen={(card) => (hostPlace.tvSection = card)} label={m.soundstage_sections()} back={m.soundstage_back()} wide />

{#snippet screens()}
	<ScreensCard {hostKey} prefill={screenCode} {output} />
{/snippet}
{#snippet display()}
	<DisplayPanel {room} {live} />
{/snippet}
{#snippet look()}
	<StageLookPanel {room} {live} {hostKey} />
{/snippet}
{#snippet photos()}
	<GuestPhotosPanel {room} {live} {hostKey} />
{/snippet}
{#snippet reading()}
	<ReadingPanel {room} {live} />
{/snippet}
{#snippet facts()}
	<FactsPanel {room} {live} {hostKey} />
{/snippet}
