<script lang="ts">
	// The host screen's Help from the approved mockup (2026-12-03): topics, the open topic's steps
	// (with buttons for steps Songbird can do), reports and diagnostics. It is a section of Settings
	// (Trevor, 2026-12-10: "settings should get pinned to the bottom part of the left side bar, and
	// help reimplemented into it"), so it lays itself out by the width it is given.
	import { onMount } from 'svelte';
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import { HELP, HELP_ACTIONS, type HelpAction } from '#lib/core/errors/help.ts';
	import ReportSheet from '#lib/ui/ReportSheet.svelte';
	import type { ReportKind } from '#lib/core/errors/report.ts';
	import { HELP_WORDS } from '#lib/client/problem-words.ts';
	import { HELP_TOPICS, type HelpTopicId } from '#lib/core/errors/problems.ts';
	import { exportDiagnostics, problemAction } from '#lib/client/problems.ts';
	import ReadyCheck from '#lib/ui/ReadyCheck.svelte';
	import { Bug, Download, Lightbulb, RotateCw, Stethoscope } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		hostKey,
		topic = $bindable('youtube'),
		failedSongs = 0,
		ontestmics,
		onopengpu
	}: {
		hostKey: string;
		topic?: HelpTopicId;
		/** Songs with a problem "Try again" can fix, for "Try N songs again". */
		failedSongs?: number;
		ontestmics: () => void;
		/** Opens the Rented GPU card, for "Ready to host?". */
		onopengpu: () => void;
	} = $props();

	let includeNames = $state(false);
	let busy = $state<HelpAction | null>(null);
	let message = $state<{ text: string; error: boolean } | null>(null);
	let readyCheck = $state(false);
	/** Report a problem, a crash or an idea (ReportSheet), while its panel is open. */
	let reporting = $state<ReportKind | null>(null);

	const page = $derived(HELP[topic]);
	const words = $derived(HELP_WORDS[topic]);

	function canDo(action: HelpAction | undefined): action is HelpAction {
		if (!action || !HELP_ACTIONS.includes(action)) return false;
		return action !== 'retry-failed' || failedSongs > 0;
	}

	function label(action: HelpAction): string {
		switch (action) {
			case 'retry-failed':
				return m.help_retry_songs({ count: failedSongs });
			case 'export-diagnostics':
				return m.help_export_diagnostics();
			case 'test-mics':
				return m.help_open_mics();
			case 'report-crash':
				return m.report_crash();
		}
	}

	async function run(action: HelpAction) {
		busy = action;
		message = null;
		let result: { ok: boolean; error?: string } = { ok: true };
		switch (action) {
			case 'retry-failed':
				result = await problemAction(hostKey, 'retry-failed');
				if (result.ok) message = { text: m.help_retrying(), error: false };
				break;
			case 'export-diagnostics':
				result = await exportDiagnostics(hostKey, includeNames);
				if (result.ok) message = { text: m.help_diagnostics_saved(), error: false };
				break;
			case 'test-mics':
				ontestmics();
				break;
			case 'report-crash':
				reporting = 'crash';
				break;
		}
		if (!result.ok) message = { text: result.error ?? m.common_did_not_work(), error: true };
		busy = null;
	}
</script>

{#if readyCheck}<ReadyCheck {hostKey} onclose={() => (readyCheck = false)} {onopengpu} />{/if}

<section class="help" aria-label={m.help_title()}>
	<div class="grid">
		<nav class="topics" aria-label={m.help_topics()}>
			{#each HELP_TOPICS as id (id)}
				<button class="topic" class:selected={topic === id} aria-current={topic === id ? 'page' : undefined} onclick={() => (topic = id)}>
					{HELP_WORDS[id].title()}
				</button>
			{/each}
		</nav>

		<article class="card page">
			<h2>{words.title()}</h2>
			<p class="summary">{words.summary()}</p>
			<ol>
				{#each page.steps as step, index (index)}
					<li>
						<span class="num" aria-hidden="true">{index + 1}</span>
						<div class="step">
							<span>{words.steps[index]()}</span>
							{#if canDo(step.action)}
								{@const action = step.action}
								<button class="btn" class:primary={index === 0} disabled={busy !== null} onclick={() => run(action)}>
									{#if action === 'export-diagnostics'}<Download size={16} aria-hidden="true" />
									{:else if action === 'retry-failed'}<RotateCw size={16} aria-hidden="true" />
									{:else if action === 'report-crash'}<Bug size={16} aria-hidden="true" />{/if}
									{label(action)}
								</button>
							{/if}
						</div>
					</li>
				{/each}
			</ol>
			{#if message}<p class:error={message.error} class="message" role="status">{message.text}</p>{/if}
		</article>

		<div class="side">
			<section class="card" aria-labelledby="report-title">
				<h2 id="report-title">{m.report_card_title()}</h2>
				<p class="note">{m.report_card_note()}</p>
				<button class="btn primary" onclick={() => (reporting = 'problem')}><Bug size={18} aria-hidden="true" />{m.report_problem()}</button>
				<button class="btn" onclick={() => (reporting = 'idea')}><Lightbulb size={18} aria-hidden="true" />{m.report_idea()}</button>
			</section>

			<section class="card" aria-labelledby="diag-title">
				<h2 id="diag-title">{m.help_diagnostics_title()}</h2>
				<p class="note">{m.help_diagnostics_note()}</p>
				<Checkbox bind:checked={includeNames}>{m.help_include_names()}</Checkbox>
				<button class="btn primary" disabled={busy !== null} onclick={() => run('export-diagnostics')}>
					<Download size={18} aria-hidden="true" />{m.help_export_diagnostics()}
				</button>
			</section>

			<section class="card" aria-labelledby="ready-check-open">
				<h2 id="ready-check-open">{m.ready_title()}</h2>
				<p class="note">{m.ready_help_note()}</p>
				<button class="btn" onclick={() => (readyCheck = true)}>
					<Stethoscope size={18} aria-hidden="true" />{m.ready_open()}
				</button>
			</section>

		</div>
	</div>
</section>

{#if reporting}
	<ReportSheet {hostKey} kind={reporting} title={reporting === 'crash' ? m.helptopic_crash_recovery_title() : ''} onclose={() => (reporting = null)} />
{/if}

<style>
	.help {
		container: help / inline-size;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--text-title);
	}
	.grid {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	.card {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		padding: 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	/* Topics wrap as chips across the top on narrow screens. */
	.topics {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.topic {
		min-height: var(--tap);
		padding: 0 0.85rem;
		border: 0;
		border-radius: var(--radius-pill);
		background: var(--btn-fill);
		color: var(--text-soft);
		text-align: start;
	}
	.topic.selected {
		background: var(--accent-soft);
		color: var(--text);
		font-weight: 700;
	}
	.page h2 {
		font-size: 1.5rem;
	}
	.summary {
		margin: 0;
		line-height: 1.5;
		color: var(--text-soft);
	}
	ol {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	li {
		display: flex;
		gap: 0.85rem;
		align-items: flex-start;
	}
	.num {
		flex-shrink: 0;
		width: 1.75rem;
		height: 1.75rem;
		border-radius: var(--radius-pill);
		background: var(--accent-soft);
		color: var(--pink);
		font-weight: 700;
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.step {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.5rem;
	}
	.side {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	.note {
		margin: 0;
		font-size: var(--text-note);
		line-height: 1.5;
		color: var(--muted);
	}
	.message {
		margin: 0;
		color: var(--good-text);
	}
	.message.error {
		color: var(--danger);
	}
	/* Medium (beside the Settings list on a laptop): reports and checks side by side under the topic. */
	@container help (min-width: 640px) and (max-width: 899px) {
		.side {
			display: grid;
			grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
			align-items: start;
		}
	}
	/* Wide: topics down the left, the open topic in the middle, reports and checks on the right. */
	@container help (min-width: 900px) {
		.grid {
			display: grid;
			grid-template-columns: 14rem minmax(0, 1fr) 20rem;
			align-items: start;
		}
		.topics {
			flex-direction: column;
			flex-wrap: nowrap;
			/* Stays in view while the section scrolls under its name (kit/SectionsPlace.svelte). */
			position: sticky;
			top: 0;
		}
		.topic {
			border-color: transparent;
			border-radius: var(--radius);
		}
	}
</style>
