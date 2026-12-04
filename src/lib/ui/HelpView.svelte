<script lang="ts">
	// The host screen's Help from the approved mockup (2026-12-03): topics, the open topic's steps
	// (with buttons for steps Songbird can do), reports, diagnostics and the helper programs. It
	// opens as a panel on the right so the host screen stays in view (Trevor, 2026-12-04: "help
	// should open in right side, not totally take over the screen"), and closes with Close or Escape.
	import { onMount } from 'svelte';
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import { HELP, type HelpAction } from '#lib/core/errors/help.ts';
	import ReportSheet from '#lib/ui/ReportSheet.svelte';
	import type { ReportKind } from '#lib/core/errors/report.ts';
	import { HELP_WORDS } from '#lib/client/problem-words.ts';
	import { HELP_TOPICS, type HelpTopicId } from '#lib/core/errors/problems.ts';
	import {
		exportDiagnostics,
		helpStatus,
		problemAction,
		reconnectRelay,
		type HelperStatus,
		type HelpStatus
	} from '#lib/client/problems.ts';
	import DeviceCheckView from '#lib/ui/device-check/DeviceCheckView.svelte';
	import { Bug, Download, Lightbulb, RotateCw, Stethoscope, X } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		hostKey,
		topic = $bindable('youtube'),
		failedSongs = 0,
		onclose,
		ontestmics
	}: {
		hostKey: string;
		topic?: HelpTopicId;
		/** Songs with a problem "Try again" can fix, for "Try N songs again". */
		failedSongs?: number;
		onclose: () => void;
		ontestmics: () => void;
	} = $props();

	let status = $state<HelpStatus | null>(null);
	let includeNames = $state(false);
	let busy = $state<HelpAction | null>(null);
	let message = $state<{ text: string; error: boolean } | null>(null);
	let deviceCheck = $state(false);
	/** Report a problem, a crash or an idea (ReportSheet), while its panel is open. */
	let reporting = $state<ReportKind | null>(null);

	const page = $derived(HELP[topic]);
	const words = $derived(HELP_WORDS[topic]);

	let heading: HTMLHeadingElement;
	onMount(() => {
		heading.focus();
		void refresh();
		const timer = setInterval(refresh, 10_000);
		return () => clearInterval(timer);
	});

	async function refresh() {
		status = await helpStatus(hostKey);
	}

	const HELPER_NAMES: Record<HelperStatus['id'], () => string> = {
		room: m.help_helper_room,
		downloader: m.help_helper_downloader,
		separator: m.help_helper_separator,
		relay: m.help_helper_relay
	};
	const STATE_WORDS: Record<HelperStatus['state'], () => string> = {
		ready: m.help_state_ready,
		missing: m.help_state_missing,
		off: m.help_state_off,
		reconnecting: m.help_state_reconnecting,
		update: m.help_state_update
	};

	function canDo(action: HelpAction | undefined): action is HelpAction {
		if (!action) return false;
		if (action === 'retry-failed') return !!status?.actions.includes(action) && failedSongs > 0;
		return !!status?.actions.includes(action);
	}

	function label(action: HelpAction): string {
		switch (action) {
			case 'retry-failed':
				return m.help_retry_songs({ count: failedSongs });
			case 'export-diagnostics':
				return m.help_export_diagnostics();
			case 'test-mics':
				return m.help_open_mics();
			case 'reconnect-relay':
				return m.help_reconnect_relay();
			case 'clear-old-songs':
				return m.help_clear_old_songs();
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
			case 'reconnect-relay':
				result = await reconnectRelay(hostKey);
				if (result.ok) message = { text: m.help_relay_back(), error: false };
				break;
			case 'clear-old-songs':
				break;
			case 'report-crash':
				reporting = 'crash';
				break;
		}
		if (!result.ok) message = { text: result.error ?? m.common_did_not_work(), error: true };
		busy = null;
		void refresh();
	}
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && !reporting && !deviceCheck && onclose()} />

{#if deviceCheck}<DeviceCheckView {hostKey} onclose={() => (deviceCheck = false)} />{/if}

<aside class="help" aria-labelledby="help-title">
	<div class="wrap">
		<header>
			<h1 id="help-title" tabindex="-1" bind:this={heading}>{m.help_title()}</h1>
			<button class="btn ghost icon" aria-label={m.common_close()} onclick={onclose}><X size={20} aria-hidden="true" /></button>
		</header>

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

				<section class="card" aria-labelledby="device-check-open">
					<h2 id="device-check-open">{m.device_check_help_title()}</h2>
					<p class="note">{m.device_check_help_note()}</p>
					<button class="btn" onclick={() => (deviceCheck = true)}>
						<Stethoscope size={18} aria-hidden="true" />{m.device_check_open()}
					</button>
				</section>

				<section class="card" aria-labelledby="helpers-title">
					<h2 id="helpers-title">{m.help_helpers_title()}</h2>
					{#if status}
						<ul class="helpers">
							{#each status.helpers as helper (helper.id)}
								<li>
									<span>{HELPER_NAMES[helper.id]()}</span>
									<span class="state {helper.state}" title={helper.detail}>{STATE_WORDS[helper.state]()}</span>
								</li>
							{/each}
						</ul>
					{:else}
						<p class="note">{m.help_checking()}</p>
					{/if}
					<span class="note">{m.help_helpers_note()}</span>
				</section>
			</div>
		</div>
	</div>
</aside>

{#if reporting}
	<ReportSheet {hostKey} kind={reporting} title={reporting === 'crash' ? m.helptopic_crash_recovery_title() : ''} onclose={() => (reporting = null)} />
{/if}

<style>
	.help {
		position: fixed;
		top: 0;
		right: 0;
		bottom: 0;
		z-index: 50;
		width: min(var(--help-width), 100%);
		box-sizing: border-box;
		overflow-y: auto;
		overscroll-behavior: contain;
		background: var(--menu-bg);
		border-left: 1px solid var(--border-strong);
		box-shadow: -18px 0 50px var(--scrim);
		padding: 1.25rem;
	}
	.wrap {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	header {
		position: sticky;
		top: -1.25rem;
		z-index: 1;
		margin: -1.25rem -1.25rem 0;
		padding: 1rem 1.25rem;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.85rem;
		background: var(--menu-bg);
		border-bottom: 1px solid var(--border);
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.5rem;
		outline: none;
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
	/* Topics wrap as chips across the top of the panel. */
	.topics {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.topic {
		min-height: var(--tap);
		padding: 0 0.85rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-pill);
		background: transparent;
		color: var(--text-soft);
		text-align: start;
	}
	.topic.selected {
		border-color: var(--accent);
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
	.helpers {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}
	.helpers li {
		justify-content: space-between;
	}
	.state.ready {
		color: var(--good-text);
	}
	.state.missing,
	.state.reconnecting,
	.state.update {
		color: var(--gold);
	}
	.state.off {
		color: var(--muted);
	}
	.message {
		margin: 0;
		color: var(--good-text);
	}
	.message.error {
		color: var(--danger);
	}
</style>
