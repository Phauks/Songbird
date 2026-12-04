<script lang="ts">
	// Admin's Guests card (approved Admin mockup, 2026-12-03; join states from the relay mockup,
	// 2026-12-04): the card around GuestsJoining.svelte, which has the addresses, "Let guests join
	// from anywhere" (box/join-access.ts), the relay code and the home screen note.
	import type { HelpTopicId } from '#lib/core/problems.ts';
	import type { RoomState } from '#lib/core/queue.ts';
	import GuestsJoining from '#lib/ui/GuestsJoining.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { live, hostKey, onhelp }: { live: RoomState | null; hostKey: string; onhelp: (topic: HelpTopicId) => void } = $props();
</script>

<section class="card guests" aria-labelledby="guests-title">
	<h2 id="guests-title">{m.admin_guests_title()}</h2>
	{#if live}<GuestsJoining join={live.join} {hostKey} onhelp={() => onhelp('fixed-address')} />{/if}
</section>

<style>
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.25rem;
	}
	.guests {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
	}
</style>
