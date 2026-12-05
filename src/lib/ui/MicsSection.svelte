<script lang="ts">
	// The Mics part of the Mix card (approved "Sound with the mixer" mockup, 2026-12-04,
	// https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro): the Play through speakers switch on the
	// heading, its tip and warnings, a card for each wired mic, then Mic setup folded underneath.
	// Mic setup keeps running while folded, so folding it never stops the mics.
	import { tick } from 'svelte';
	import MicIcon from '@lucide/svelte/icons/mic';
	import type { MixSettings, RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { MicSpeakers } from '#lib/client/mic-speakers.svelte.ts';
	import SectionTitle from '#lib/ui/kit/SectionTitle.svelte';
	import Switch from '#lib/ui/kit/Switch.svelte';
	import Fold from '#lib/ui/kit/Fold.svelte';
	import MicCard from '#lib/ui/MicCard.svelte';
	import MicSpeakerNotes from '#lib/ui/MicSpeakerNotes.svelte';
	import MicSetup from '#lib/ui/MicSetup.svelte';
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
	const wired = $derived(live.mics.filter((mic) => mic.kind === 'wired'));
	const settings = $derived(live.sound.mics);
	const setupSummary = $derived(settings.on ? (settings.output ?? m.monitor_same_as_music()) : m.mix_speakers_off_summary());

	let setupOpen = $state(false);
	let output = $state<HTMLSelectElement | null>(null);

	/** Mic setup opens when Help points at it, or when a warning asks to change the output. */
	async function openSetup(focusOutput = false) {
		setupOpen = true;
		await tick();
		if (focusOutput) output?.focus();
	}
</script>

<div class="group" role="group" aria-labelledby="mix-mics">
	<SectionTitle id="mix-mics" icon={MicIcon}>
		{m.mix_mics()}
		{#snippet end()}
			<span id="mix-speakers" class="switch-label">{m.monitor_title()}</span>
			<Switch checked={settings.on} labelledby="mix-speakers" onclick={() => speakers.toggle()} />
		{/snippet}
	</SectionTitle>

	<MicSpeakerNotes {speakers} {live} onchange={() => openSetup(true)} />

	<div class="mics">
		{#each wired as mic (mic.id)}
			<MicCard {room} {live} {mic} {setMix} />
		{:else}
			<p class="hint">{m.monitor_no_wired()}</p>
		{/each}
	</div>

	<div class="slot" data-card="computerMics" tabindex="-1" onfocus={() => openSetup()}>
		<Fold title={m.mix_mic_setup()} summary={setupSummary} remember="mic-setup" keep bind:open={setupOpen}>
			<MicSetup {room} {live} {speakers} bind:output />
		</Fold>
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
	.slot {
		outline: none;
		scroll-margin-top: 6rem;
		padding-block-start: 0.4rem;
		border-block-start: 1px solid var(--border);
	}
	.hint {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
</style>
