<script lang="ts">
	// The Mics place's card: Play through speakers and a card for each wired mic (MicsSection.svelte),
	// moved out of the mixer into a place of its own (Trevor, 2026-12-06: "move microphone and singer
	// devices to a separate left sidebar area"). Mic setup is in Settings, under Mics.
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { mixSender } from '#lib/client/mix-sender.ts';
	import MicsSection from '#lib/ui/MicsSection.svelte';

	let { room, live }: { room: RoomConnection | null; live: RoomState | null } = $props();

	const setMix = mixSender(() => room);
</script>

{#if live}
	<section class="card" aria-labelledby="mix-mics">
		<MicsSection {room} {live} {setMix} />
	</section>
{/if}
