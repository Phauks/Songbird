<script lang="ts">
	// The Mics part of the Mix card (approved "Sound with the mixer" mockup, 2026-12-04,
	// https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro): the Play through speakers switch on the
	// heading, its tip and warnings, and a card for each wired mic. Mic setup is in Settings, under
	// Mics (approved "One place for settings" mockup, 2026-12-05); it shares this part's speakers, so
	// opening it never restarts the mics.
	import { onDestroy } from 'svelte';
	import MicIcon from '@lucide/svelte/icons/mic';
	import type { MixSettings, RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { MicSpeakers, sharedSpeakers } from '#lib/client/mic-speakers.svelte.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import SectionTitle from '#lib/ui/kit/SectionTitle.svelte';
	import Switch from '#lib/ui/kit/Switch.svelte';
	import MicCard from '#lib/ui/MicCard.svelte';
	import MicSpeakerNotes from '#lib/ui/MicSpeakerNotes.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		live,
		setMix
	}: { room: RoomConnection | null; live: RoomState; setMix: (change: Partial<MixSettings>) => void } = $props();

	const speakers = new MicSpeakers(
		() => room,
		() => live
	);
	sharedSpeakers.current = speakers;
	onDestroy(() => {
		if (sharedSpeakers.current === speakers) sharedSpeakers.current = null;
	});
	const wired = $derived(live.mics.filter((mic) => mic.kind === 'wired'));
	const settings = $derived(live.sound.mics);
</script>

<div class="group" role="group" aria-labelledby="mix-mics">
	<SectionTitle id="mix-mics" icon={MicIcon}>
		{m.mix_mics()}
		{#snippet end()}
			<span id="mix-speakers" class="switch-label">{m.monitor_title()}</span>
			<Switch checked={settings.on} labelledby="mix-speakers" onclick={() => speakers.toggle()} />
		{/snippet}
	</SectionTitle>

	<MicSpeakerNotes {speakers} {live} onchange={() => hostPlace.reveal('computerMics')} />

	<div class="mics">
		{#each wired as mic (mic.id)}
			<MicCard {room} {live} {mic} {setMix} />
		{:else}
			<p class="hint">{m.monitor_no_wired()}</p>
		{/each}
	</div>
</div>

<style>
	.group {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		min-width: 0;
	}
	.switch-label {
		font-size: var(--text-note);
		font-weight: 700;
		color: var(--text-soft);
	}
	.mics {
		display: grid;
		align-items: start;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr));
		gap: 0.9rem;
	}
	.hint {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
</style>
