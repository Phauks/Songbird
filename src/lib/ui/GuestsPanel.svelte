<script lang="ts">
	// Admin's Guests card (approved Admin mockup, 2026-12-03; join states from the relay-only
	// mockup, 2026-12-04): the card around GuestsJoining.svelte, which has the relay address,
	// tonight's code and the home screen note (box/join-access.ts).
	import type { HelpTopicId, Problem } from '#lib/core/errors/problems.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import GuestsJoining from '#lib/ui/GuestsJoining.svelte';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { live, problems, hostKey, onhelp }: { live: RoomState | null; problems: readonly Problem[]; hostKey: string; onhelp: (topic: HelpTopicId) => void } = $props();
</script>

<section class="card guests" aria-labelledby="guests-title">
	<CardTitle id="guests-title">{m.admin_guests_title()}</CardTitle>
	{#if live}<GuestsJoining join={live.join} {problems} {hostKey} onhelp={() => onhelp('guests-cant-join')} />{/if}
</section>

<style>
	.guests {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
	}
</style>
