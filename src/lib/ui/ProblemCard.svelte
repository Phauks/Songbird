<script lang="ts">
	// One problem, as in the approved Problems mockup (2026-12-03): red needs the host, amber still
	// works but worse, blue fixed itself. The words come from the shared model (problems.ts).
	import { describe, type Problem } from '#lib/core/errors/problems.ts';
	import { wordsFor } from '#lib/client/problem-words.ts';
	import type { HelpTopicId } from '#lib/core/errors/problems.ts';
	import { timeOfDay } from '#lib/client/problems.ts';
	import { isCrash } from '#lib/core/errors/report.ts';
	import { Bug, CircleAlert, Info, RotateCw, TriangleAlert } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		problem,
		busy = false,
		compact = false,
		onretry,
		ondismiss,
		onhelp,
		onreport
	}: {
		problem: Problem;
		busy?: boolean;
		/** On a queue row: only the fix and the buttons, since the row already names the song. */
		compact?: boolean;
		onretry?: () => void;
		ondismiss?: () => void;
		onhelp?: (topic: HelpTopicId) => void;
		/** Report this crash, offered on problems that come from something stopping (report.ts). */
		onreport?: () => void;
	} = $props();

	const info = $derived(describe(problem.code));
	const words = $derived(wordsFor(problem, 'admin'));
</script>

{#if words}
	<div class="problem {info.severity}" class:compact role={info.severity === 'error' ? 'alert' : undefined}>
		{#if !compact}
			<div class="head">
				{#if info.severity === 'error'}<CircleAlert size={18} aria-hidden="true" />
				{:else if info.severity === 'warning'}<TriangleAlert size={18} aria-hidden="true" />
				{:else}<Info size={18} aria-hidden="true" />{/if}
				<strong>{words.title}</strong>
			</div>
		{/if}
		<p>{words.fix}</p>
		{#if !compact}
			<span class="when">{problem.attempts && problem.attempts > 1 ? m.problems_tries({ count: problem.attempts, time: timeOfDay(problem.at) }) : timeOfDay(problem.at)}</span>
		{/if}
		<div class="buttons">
			{#if onreport && isCrash(problem.code)}
				<button class="btn" onclick={onreport}><Bug size={16} aria-hidden="true" />{m.report_crash()}</button>
			{/if}
			{#if info.retry === 'button' && onretry}
				<button class="btn" disabled={busy} onclick={onretry}><RotateCw size={16} aria-hidden="true" />{m.common_try_again()}</button>
			{/if}
			{#if info.help && onhelp}
				{@const topic = info.help}
				<button class="btn ghost" onclick={() => onhelp(topic)}>{m.problems_what_can_i_do()}</button>
			{/if}
			{#if info.severity !== 'error' && ondismiss}
				<button class="btn ghost" disabled={busy} onclick={ondismiss}>{info.severity === 'info' ? m.problems_ok() : m.problems_dismiss()}</button>
			{/if}
		</div>
	</div>
{/if}

<style>
	.problem {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		padding: 0.85rem;
		border-radius: var(--radius);
		border: 1px solid;
	}
	.problem.compact {
		padding: 0;
		border: 0;
		background: transparent;
	}
	.error {
		background: var(--bad-bg);
		border-color: var(--bad-border);
		--icon: var(--danger);
	}
	.warning {
		background: var(--warn-bg);
		border-color: var(--warn-border);
		--icon: var(--gold);
	}
	.info {
		background: var(--info-bg);
		border-color: var(--info-border);
		--icon: var(--info);
	}
	.head {
		display: flex;
		align-items: flex-start;
		gap: 0.5rem;
		color: var(--icon);
	}
	.head strong {
		color: var(--text);
	}
	p {
		margin: 0;
		color: var(--text-soft);
		font-size: 0.95rem;
	}
	.compact p {
		color: var(--bad-text-soft);
	}
	.when {
		font-size: 0.85rem;
		color: var(--muted);
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.buttons:empty {
		display: none;
	}
</style>
