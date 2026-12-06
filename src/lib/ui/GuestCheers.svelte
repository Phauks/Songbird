<script lang="ts">
	// The cheer buttons on guest devices (approved Phone mockup, 2026-12-03): at the foot of narrow
	// screens, and in the Now singing card of the Room column on wider ones (guest page mockup,
	// Trevor 2026-12-05). They only work while someone sings.
	import { REACTIONS } from '#lib/core/room/protocol.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import CheerIcon from '#lib/ui/CheerIcon.svelte';
	import { CHEERS } from '#lib/ui/cheers.ts';

	let { room, name, on }: { room: RoomConnection | null; name: string; on: boolean } = $props();
</script>

<div class="cheers">
	{#each REACTIONS as reaction (reaction)}
		<button
			aria-label={CHEERS[reaction].label()}
			style:color={CHEERS[reaction].color}
			disabled={!on}
			onclick={() => room?.send({ type: 'react', reaction, from: name })}
		>
			<CheerIcon {reaction} />
		</button>
	{/each}
</div>

<style>
	.cheers {
		display: grid;
		grid-template-columns: repeat(5, minmax(0, 1fr));
		gap: 8px;
	}
	button {
		height: 52px;
		border-radius: 14px;
		border: 1px solid var(--border);
		background: var(--surface);
		display: grid;
		place-items: center;
	}
	button:active:not(:disabled) {
		transform: scale(0.94);
	}
</style>
