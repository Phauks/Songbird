<script lang="ts">
	// The admin Problems card from the approved mockup (2026-12-03): newest first, hidden when
	// there is nothing to show. Everything here is also in the local log.
	import type { HelpTopicId, Problem } from '#lib/core/problems.ts';
	import { problemAction } from '#lib/client/problems.ts';
	import ProblemCard from './ProblemCard.svelte';

	let { problems, hostKey, onhelp }: { problems: Problem[]; hostKey: string; onhelp: (topic: HelpTopicId) => void } = $props();

	let busy = $state<string | null>(null);
	let error = $state<string | null>(null);

	async function act(action: 'retry' | 'dismiss', id: string) {
		busy = id;
		error = null;
		const result = await problemAction(hostKey, action, id);
		if (!result.ok) error = result.error ?? 'That did not work.';
		busy = null;
	}
</script>

{#if problems.length}
	<section class="card" id="problems" aria-labelledby="problems-title">
		<div class="title">
			<h2 id="problems-title">Problems</h2>
			<span class="note">Newest first</span>
		</div>
		{#each problems as problem (problem.id)}
			<ProblemCard
				{problem}
				busy={busy === problem.id}
				onretry={() => act('retry', problem.id)}
				ondismiss={() => act('dismiss', problem.id)}
				{onhelp}
			/>
		{/each}
		{#if error}<p class="error" role="alert">{error}</p>{/if}
		<span class="note">Fixed problems leave the list by themselves. Everything here is also in the log, which stays on this computer.</span>
	</section>
{/if}

<style>
	.card {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: 1.1rem;
		padding: 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.title {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.25rem;
	}
	.note {
		font-size: 0.85rem;
		color: var(--muted);
	}
	.error {
		margin: 0;
		color: var(--danger);
	}
</style>
