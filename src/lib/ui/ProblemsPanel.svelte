<script lang="ts">
	// The admin Problems card from the approved mockup (2026-12-03): newest first, hidden when
	// there is nothing to show. Everything here is also in the local log.
	import type { HelpTopicId, Problem } from '#lib/core/errors/problems.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import { problemAction } from '#lib/client/problems.ts';
	import ProblemCard from './ProblemCard.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let {
		problems,
		hostKey,
		onhelp,
		onreport
	}: {
		problems: Problem[];
		hostKey: string;
		onhelp: (topic: HelpTopicId) => void;
		/** Report this crash (ReportSheet), for problems that come from something stopping. */
		onreport?: (problem: Problem) => void;
	} = $props();

	let busy = $state<string | null>(null);
	let error = $state<string | null>(null);

	async function act(action: 'retry' | 'dismiss', id: string) {
		busy = id;
		error = null;
		const result = await problemAction(hostKey, action, id);
		if (!result.ok) error = result.error ?? m.common_did_not_work();
		busy = null;
	}
</script>

{#if problems.length}
	<section class="card" id="problems" aria-labelledby="problems-title">
		<div class="title">
			<CardTitle id="problems-title">{m.problems_title()}</CardTitle>
			<span class="note">{m.problems_newest_first()}</span>
		</div>
		{#each problems as problem (problem.id)}
			<ProblemCard
				{problem}
				busy={busy === problem.id}
				onretry={() => act('retry', problem.id)}
				ondismiss={() => act('dismiss', problem.id)}
				{onhelp}
				onreport={onreport ? () => onreport(problem) : undefined}
			/>
		{/each}
		{#if error}<p class="error" role="alert">{error}</p>{/if}
		<span class="note">{m.problems_note()}</span>
	</section>
{/if}

<style>
	.card {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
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
	.note {
		font-size: var(--text-note);
		color: var(--muted);
	}
	.error {
		margin: 0;
		color: var(--danger);
	}
</style>
