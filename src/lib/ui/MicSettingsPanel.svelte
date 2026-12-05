<script lang="ts">
	// Settings, Mics section (approved "One place for settings" mockup, Trevor 2026-12-05: "all
	// advanced settings should be combined together", https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro):
	// Mic setup for this device, then each wired mic's sound settings, one mic at a time. The mixer
	// keeps the mic faders, presets and Play through speakers.
	import MicIcon from '@lucide/svelte/icons/mic';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { sharedSpeakers } from '#lib/client/mic-speakers.svelte.ts';
	import { micName } from '#lib/ui/mics.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import MicSetup from '#lib/ui/MicSetup.svelte';
	import MicTone from '#lib/ui/MicTone.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();

	const wired = $derived(live.mics.filter((mic) => mic.kind === 'wired'));
	let pickedId = $state<string | null>(null);
	const picked = $derived(wired.find((mic) => mic.id === pickedId) ?? wired[0] ?? null);
</script>

<section class="card mic-settings" aria-labelledby="mic-settings-title">
	<CardTitle id="mic-settings-title" icon={MicIcon}>{m.settings_mics()}</CardTitle>

	<h3>{m.mix_mic_setup()}</h3>
	{#if sharedSpeakers.current}
		<MicSetup {room} {live} speakers={sharedSpeakers.current} />
	{/if}

	<h3>{m.settings_each_mic()}</h3>
	{#if picked}
		<div class="each">
			{#if wired.length > 1}
				<Choices
					label={m.settings_pick_mic()}
					look="segments"
					value={picked.id}
					items={wired.map((mic) => ({ value: mic.id, label: micName(mic) }))}
					onpick={(id) => (pickedId = id)}
				/>
			{/if}
			{#key picked.id}<MicTone {room} {live} mic={picked} />{/key}
		</div>
	{:else}
		<p class="hint">{m.monitor_no_wired()}</p>
	{/if}
</section>

<style>
	.mic-settings {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.each {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	.hint {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
</style>
