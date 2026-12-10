<script lang="ts">
	// The Mics and speakers place on the host screen. It works like Settings and Games (Trevor,
	// 2026-12-10: "mics should use same as well. combine with a speakers setting area perhaps?"):
	// a list of sections with the picked one beside it (kit/SectionsPlace.svelte; approved mockup,
	// "Approve both as shown", https://claude.ai/artifact/6ThoZcrBrbknJQw8VuScLK). Mics first: the
	// mic cards, Mic setup (it was a Settings section) and Singer devices. Then Speakers: the devices
	// that play the song (the same list as on Screens in Soundstage) and Speaker tone (it was the
	// Sound section of Settings).
	//
	// The mics through the speakers run here, for the whole host screen, so opening another section
	// never stops them (mic-speakers.svelte.ts).
	import { onDestroy } from 'svelte';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { CardId } from '#lib/core/host/places.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { mixSender } from '#lib/client/mix-sender.ts';
	import { MicSpeakers, sharedSpeakers } from '#lib/client/mic-speakers.svelte.ts';
	import MicSettingsPanel from '#lib/ui/MicSettingsPanel.svelte';
	import MicsPanel from '#lib/ui/MicsPanel.svelte';
	import MicsSection from '#lib/ui/MicsSection.svelte';
	import ScreensCard from '#lib/ui/ScreensCard.svelte';
	import SoundSettingsPanel from '#lib/ui/SoundSettingsPanel.svelte';
	import SectionsPlace, { type PlaceSection } from '#lib/ui/kit/SectionsPlace.svelte';
	import { Mic, SlidersHorizontal, Smartphone, Volume2 } from '#lib/ui/icons.ts';
	import Settings2 from '@lucide/svelte/icons/settings-2';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		live,
		hostKey,
		output
	}: {
		room: RoomConnection | null;
		live: RoomState;
		hostKey: string;
		/** This host screen's sound output id. */
		output: string;
	} = $props();

	const setMix = mixSender(() => room);
	const speakers = new MicSpeakers(
		() => room,
		() => live
	);
	sharedSpeakers.current = speakers;
	onDestroy(() => {
		if (sharedSpeakers.current === speakers) sharedSpeakers.current = null;
	});

	const sections = $derived<PlaceSection<CardId>[]>([
		{ card: 'mics', heading: m.mix_mics(), label: m.mix_mics(), note: m.mics_cards_note(), icon: Mic, tone: 'var(--violet)', fill: true, body: mics },
		{ card: 'computerMics', label: m.mix_mic_setup(), note: m.mics_setup_note(), icon: Settings2, tone: 'var(--blue)', body: setup },
		{ card: 'singerDevices', label: m.admin_mics_title(), note: m.mics_devices_note(), icon: Smartphone, tone: 'var(--pink)', body: devices },
		{ card: 'speakers', heading: m.speakers_title(), label: m.speakers_devices(), note: m.speakers_devices_note(), icon: Volume2, tone: 'var(--gold)', body: playing },
		{ card: 'soundSettings', label: m.sound_speaker_tone(), note: m.speakers_tone_note(), icon: SlidersHorizontal, tone: 'var(--rose)', body: tone }
	]);
</script>

<SectionsPlace {sections} current={hostPlace.micsSection} onopen={(card) => (hostPlace.micsSection = card)} label={m.mics_sections()} back={m.mics_back()} />

{#snippet mics()}
	<section class="card"><MicsSection {room} {live} {setMix} {speakers} /></section>
{/snippet}
{#snippet setup()}
	<MicSettingsPanel {room} {live} />
{/snippet}
{#snippet devices()}
	<MicsPanel {room} {live} />
{/snippet}
{#snippet playing()}
	<ScreensCard {hostKey} {output} only="sound" />
{/snippet}
{#snippet tone()}
	<SoundSettingsPanel {room} {live} />
{/snippet}
