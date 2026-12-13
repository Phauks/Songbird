<script lang="ts">
	// What a phone shows after the host takes it out of the room (removeGuest, relay/src/room.ts).
	// A removed phone can join again; a blocked one stays out until the night ends. Laid out like
	// RoomClosed (approved mockup 3, 2026-12-03).
	import { m } from '#lib/paraglide/messages.js';
	import Logo from '#lib/brand/Logo.svelte';
	import { RotateCw } from '#lib/ui/icons.ts';

	let { blocked, onjoin }: { blocked: boolean; onjoin: () => void } = $props();
</script>

<section class="removed" role="status" aria-live="polite">
	<Logo size={56} name={false} motion="rest" />
	<h1>{m.phone_removed_title()}</h1>
	<p>{blocked ? m.phone_removed_blocked() : m.phone_removed_body()}</p>
	{#if !blocked}<button class="btn primary" onclick={onjoin}><RotateCw size={18} aria-hidden="true" />{m.phone_join_again()}</button>{/if}
</section>

<style>
	.removed {
		min-height: 70vh;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		text-align: center;
		gap: 10px;
		padding: 24px 18px;
	}
	h1 {
		margin: 8px 0 0;
		font-family: var(--font-display);
		font-size: 24px;
	}
	p {
		margin: 0;
		max-width: 28ch;
		color: var(--text-soft);
	}
</style>
