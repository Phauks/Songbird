<script lang="ts">
	// Under the join address on the admin screen, from approved mockup 4 (2026-12-03) and the
	// relay-only mockup (2026-12-04): phones can keep Songbird on their home screen from the
	// relay's https address. Nothing shows on a test relay without https.
	import { m } from '#lib/paraglide/messages.js';
	import type { JoinAddresses } from '#lib/core/room/queue.ts';

	let { join }: { join: JoinAddresses } = $props();
</script>

{#if join.url && join.installable}
	<span class="chip-note">{m.admin_install_ready()}</span>
{/if}

<style>
	.chip-note {
		display: inline-block;
		align-self: flex-start;
		margin-top: 0.5rem;
		padding: 0.2rem 0.7rem;
		border-radius: var(--radius-pill);
		font-size: 0.85rem;
		font-weight: 700;
		background: var(--good-bg);
		color: var(--good-text);
	}
</style>
