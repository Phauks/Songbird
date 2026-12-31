<script lang="ts">
	// The Mics section of Mics and speakers (it began as the Mics part of the Mix card, approved
	// "Sound with the mixer" mockup, 2026-12-04, https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro):
	// the Play through speakers switch, its tip and warnings, and a card for each wired mic. The
	// place names the section above it, so it has no heading of its own (Trevor, 2026-12-31). Mic setup is the next section. The speakers are made by MicsPlace.svelte for the
	// whole host screen, so opening another section never restarts the mics.
	import type { MixSettings, RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { MicSpeakers } from '#lib/client/mic-speakers.svelte.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import MicCard from '#lib/ui/MicCard.svelte';
	import MicSpeakerNotes from '#lib/ui/MicSpeakerNotes.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		live,
		setMix,
		speakers
	}: { room: RoomConnection | null; live: RoomState; setMix: (change: Partial<MixSettings>) => void; speakers: MicSpeakers } = $props();

	const wired = $derived(live.mics.filter((mic) => mic.kind === 'wired'));
	const settings = $derived(live.sound.mics);
</script>

<div class="group" role="group" aria-label={m.mix_mics()}>
	<SwitchRow title={m.monitor_title()} checked={settings.on} onclick={() => speakers.toggle()} />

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
