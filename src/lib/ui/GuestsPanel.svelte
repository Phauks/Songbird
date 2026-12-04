<script lang="ts">
	// Admin's Guests card (approved Admin mockup, 2026-12-03; join states from the relay mockup,
	// 2026-12-04): the card around GuestsJoining.svelte, which has the addresses, "Let guests join
	// from anywhere" (box/join-access.ts), the relay code and the home screen note.
	import type { HelpTopicId } from '#lib/core/errors/problems.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import GuestsJoining from '#lib/ui/GuestsJoining.svelte';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { live, hostKey, onhelp }: { live: RoomState | null; hostKey: string; onhelp: (topic: HelpTopicId) => void } = $props();
</script>

<section class="card guests" aria-labelledby="guests-title">
	<CardTitle id="guests-title">{m.admin_guests_title()}</CardTitle>
	{#if live}<GuestsJoining join={live.join} {hostKey} onhelp={() => onhelp('fixed-address')} />{/if}
</section>

<style>
	.guests {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
	}
</style>
