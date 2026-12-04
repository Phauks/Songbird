<script lang="ts">
	// The reason under a queue row when its song is not ready (approved mockup, 2026-12-03). The
	// "Not ready" badge itself is song prep's; this adds why and what to do.
	import { describe, type HelpTopicId, type Problem } from '#lib/core/errors/problems.ts';
	import { problemAction } from '#lib/client/problems.ts';
	import ProblemCard from './ProblemCard.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let {
		songId,
		problems,
		hostKey,
		onhelp
	}: { songId: string; problems: Problem[]; hostKey: string; onhelp: (topic: HelpTopicId) => void } = $props();

	/** The most serious problem for this song. */
	const problem = $derived(
		problems
			.filter((item) => item.songId === songId)
			.sort((a, b) => rank(a) - rank(b))[0]
	);
	let busy = $state(false);
	let error = $state<string | null>(null);

	function rank(item: Problem): number {
		return { error: 0, warning: 1, info: 2 }[describe(item.code).severity];
	}

	async function act(action: 'retry' | 'dismiss') {
		if (!problem) return;
		busy = true;
		const result = await problemAction(hostKey, action, problem.id);
		error = result.ok ? null : (result.error ?? m.common_did_not_work());
		busy = false;
	}
</script>

{#if problem && describe(problem.code).severity !== 'info'}
	<div class="why">
		<ProblemCard {problem} compact {busy} onretry={() => act('retry')} ondismiss={() => act('dismiss')} {onhelp} />
		{#if error}<p class="error" role="alert">{error}</p>{/if}
	</div>
{/if}

<style>
	.why {
		flex-basis: 100%;
		padding-inline-start: 2.2rem;
	}
	.error {
		margin: 0.4rem 0 0;
		color: var(--danger);
	}
</style>
