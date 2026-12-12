<script lang="ts">
	// "Songbird isn't on right now", from approved mockup 3 (2026-12-03): what a guest sees when
	// the room cannot be reached, for example after opening the home screen icon when the room has
	// closed. The room connection keeps trying on its own, at most 10 seconds apart.
	import { m } from '#lib/paraglide/messages.js';
	import Logo from '#lib/brand/Logo.svelte';
	import { RotateCw } from '#lib/ui/icons.ts';

	let { onretry }: { onretry: () => void } = $props();
</script>

<section class="closed" role="status" aria-live="polite">
	<Logo size={56} name={false} motion="rest" />
	<h1>{m.phone_closed_title()}</h1>
	<p>{m.phone_closed_body()}</p>
	<button class="btn primary" onclick={onretry}><RotateCw size={18} aria-hidden="true" />{m.common_try_again()}</button>
	<span class="trying">{m.phone_closed_trying()}</span>
</section>

<style>
	.closed {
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
	.trying {
		font-size: 13px;
		color: var(--faint);
	}
</style>
