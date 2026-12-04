<script lang="ts">
	// Under the join address on the admin screen, from approved mockup 4 (2026-12-03): whether
	// phones can keep Songbird on their home screen tonight, and how to make that possible.
	import { m } from '#lib/paraglide/messages.js';
	import type { JoinAddresses } from '#lib/core/room/queue.ts';

	let { join, onhelp }: { join: JoinAddresses; onhelp: () => void } = $props();
</script>

{#if join.remote && join.fixed}
	<span class="chip-note ready">{m.admin_install_ready()}</span>
{:else if join.remote}
	<span class="chip-note changes">{m.admin_install_changes()}</span>
	<span class="hint">{m.admin_install_needs_fixed()} <button class="link" onclick={onhelp}>{m.admin_install_how()}</button></span>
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
	}
	.ready {
		background: var(--good-bg);
		color: var(--good-text);
	}
	.changes {
		background: var(--warn-bg);
		color: var(--gold);
	}
	.hint {
		display: block;
		margin-top: 0.4rem;
		font-size: 0.85rem;
		color: var(--muted);
	}
	.link {
		border: 0;
		background: none;
		padding: 0;
		min-height: var(--tap);
		display: inline-flex;
		align-items: center;
		vertical-align: middle;
		color: var(--blue);
		text-decoration: underline;
	}
</style>
