<script lang="ts">
	// Report a problem, Report a crash or Suggest an idea (approved mockup, 2026-12-04). The room
	// server builds the report and takes out keys, tokens, folder user names and singers' names
	// (box/report-api.ts); this panel shows exactly what goes in, then opens a new GitHub issue in
	// the browser. Nothing is sent until the host presses Create on GitHub.
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import Field from '#lib/ui/kit/Field.svelte';
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import { REPORT_LOG_LINES, systemLine, type ReportContext, type ReportInput, type ReportKind } from '#lib/core/errors/report.ts';
	import type { ProblemCode } from '#lib/core/errors/problems.ts';
	import { prepareReport, reportContext, type PreparedReport } from '#lib/client/report.ts';
	import { exportDiagnostics } from '#lib/client/problems.ts';
	import { openLink } from '#lib/client/links.ts';
	import { typing } from '#lib/client/keyboard.ts';
	import { Copy, Download, ExternalLink, ShieldCheck, TriangleAlert } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		hostKey,
		kind: startKind = 'problem',
		problemCode,
		title: startTitle = '',
		onclose
	}: {
		hostKey: string;
		kind?: ReportKind;
		/** The problem a crash report was started from. */
		problemCode?: ProblemCode;
		/** A title to start with, such as the problem's own words. */
		title?: string;
		onclose: () => void;
	} = $props();

	// The starting values are copied once: the panel keeps its own choices from then on.
	const start = (() => ({ kind: startKind, title: startTitle }))();
	let kind = $state<ReportKind>(start.kind);
	let title = $state(start.title);
	let details = $state('');
	let include = $state({ system: true, problems: true, log: true });
	let context = $state<ReportContext | null>(null);
	let prepared = $state<PreparedReport | null>(null);
	let failed = $state(false);
	let message = $state<{ text: string; error: boolean } | null>(null);
	let saving = $state(false);

	const idea = $derived(kind === 'idea');
	const sheetTitle = $derived(kind === 'idea' ? m.report_idea() : kind === 'crash' ? m.report_crash_title() : m.report_problem());
	const tooLong = $derived(!idea && include.log && !!prepared && prepared.logLines < prepared.logTotal);
	const input = $derived<ReportInput>({ kind, title, details, include: { ...include }, problemCode });

	$effect(() => {
		void reportContext(hostKey).then((answer) => {
			context = answer;
			failed = !answer;
		});
	});

	// The report is put together again a moment after the host stops typing.
	$effect(() => {
		const asked = $state.snapshot(input) as ReportInput;
		const timer = setTimeout(async () => {
			const answer = await prepareReport(hostKey, asked);
			prepared = answer;
			failed = !answer;
		}, 300);
		return () => clearTimeout(timer);
	});

	function pick(value: 'problem' | 'idea') {
		kind = value === 'idea' ? 'idea' : start.kind === 'crash' ? 'crash' : 'problem';
	}

	async function open() {
		if (!prepared) return;
		const ok = await openLink(prepared.url);
		message = ok ? { text: m.report_opened(), error: false } : { text: m.report_open_failed(), error: true };
	}

	async function copy() {
		if (!prepared) return;
		try {
			await navigator.clipboard.writeText(prepared.text);
			message = { text: m.report_copied(), error: false };
		} catch {
			message = { text: m.common_did_not_work(), error: true };
		}
	}

	async function saveDiagnostics() {
		saving = true;
		const result = await exportDiagnostics(hostKey, false);
		message = result.ok ? { text: m.help_diagnostics_saved(), error: false } : { text: result.error ?? m.common_did_not_work(), error: true };
		saving = false;
	}
</script>

<Sheet title={sheetTitle} size="wide" {onclose}>
	<Choices
		label={m.report_kind_label()}
		items={[
			{ value: 'problem', label: m.report_kind_problem() },
			{ value: 'idea', label: m.report_kind_idea() }
		]}
		value={idea ? 'idea' : 'problem'}
		onpick={pick}
		align="start"
	/>

	<Field label={idea ? m.report_idea_title_label() : m.report_title_label()}>
		<input class="box" bind:value={title} {@attach typing({ maxGraphemes: 120 })} />
	</Field>
	<Field label={idea ? m.report_why_label() : m.report_details_label()}>
		<textarea
			class="box"
			rows="3"
			bind:value={details}
			placeholder={idea ? m.report_why_placeholder() : m.report_details_placeholder()}
			{@attach typing({ maxGraphemes: 4000 })}
		></textarea>
	</Field>

	<section class="includes" aria-labelledby="report-includes">
		<h2 id="report-includes">{m.report_includes_title()}</h2>
		{#if idea}
			<p class="note">{m.report_idea_includes()}</p>
		{:else}
			<Checkbox bind:checked={include.system} note={context ? systemLine(context) : undefined}>{m.report_include_system()}</Checkbox>
			<Checkbox
				bind:checked={include.problems}
				note={context ? (context.problems.length ? context.problems.map((problem) => problem.code).join(' · ') : m.report_no_problems()) : undefined}
			>
				{m.report_include_problems()}
			</Checkbox>
			<Checkbox bind:checked={include.log} note={tooLong && prepared ? m.report_log_fits({ count: prepared.logLines }) : undefined}>
				{m.report_include_log({ count: Math.min(context?.log.length ?? REPORT_LOG_LINES, REPORT_LOG_LINES) })}
			</Checkbox>
		{/if}
		<p class="hidden"><ShieldCheck size={18} aria-hidden="true" /><span>{m.report_hidden_note()}</span></p>
	</section>

	{#if tooLong && prepared}
		<div class="warn" role="status">
			<p class="warn-head"><TriangleAlert size={18} aria-hidden="true" /><span>{m.report_too_long({ count: prepared.logLines })}</span></p>
			<ol>
				<li>{m.report_step_save()}</li>
				<li>{m.report_step_open()}</li>
				<li>{m.report_step_drag()}</li>
			</ol>
			<button class="btn" disabled={saving} onclick={saveDiagnostics}><Download size={16} aria-hidden="true" />{m.report_save_diagnostics()}</button>
		</div>
	{/if}
	{#if prepared?.detailsCut}
		<p class="warn" role="status">{m.report_details_cut()}</p>
	{/if}

	<details class="preview">
		<summary>{m.report_show_whole()}</summary>
		{#if prepared}<pre dir="auto">{prepared.text}</pre>{:else}<p class="note">{m.report_preparing()}</p>{/if}
	</details>

	{#if failed}<p class="error" role="alert">{m.report_failed()}</p>{/if}
	{#if message}<p class="message" class:error={message.error} role="status">{message.text}</p>{/if}

	<div class="footer">
		<span class="note">{m.report_footer_note()}</span>
		<button class="btn ghost" disabled={!prepared} onclick={copy}><Copy size={16} aria-hidden="true" />{m.report_copy()}</button>
		<button class="btn primary" disabled={!prepared || !title.trim()} onclick={open}><ExternalLink size={16} aria-hidden="true" />{m.report_open()}</button>
	</div>
</Sheet>

<style>
	.box {
		min-height: var(--tap);
		box-sizing: border-box;
		width: 100%;
		padding: 0.6rem 0.75rem;
		border-radius: var(--radius);
		border: 1px solid var(--border);
		background: var(--surface-2);
		color: inherit;
		font: inherit;
	}
	textarea.box {
		resize: vertical;
	}
	.includes {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 0.9rem;
		border-radius: var(--radius);
		background: var(--surface-2);
		border: 1px solid var(--border);
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.05rem;
	}
	.note {
		margin: 0;
		font-size: var(--text-small);
		line-height: 1.5;
		color: var(--muted);
	}
	.hidden {
		display: flex;
		gap: 0.5rem;
		margin: 0.25rem 0 0;
		font-size: var(--text-small);
		line-height: 1.5;
		color: var(--good-text);
	}
	.hidden :global(svg),
	.warn-head :global(svg) {
		flex-shrink: 0;
		margin-top: 0.15rem;
	}
	.warn {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.6rem;
		margin: 0;
		padding: 0.9rem;
		border-radius: var(--radius);
		background: var(--warn-bg);
		border: 1px solid var(--warn-border);
		line-height: 1.5;
	}
	.warn-head {
		display: flex;
		gap: 0.5rem;
		margin: 0;
		--icon: var(--gold);
	}
	.warn-head :global(svg) {
		color: var(--gold);
	}
	ol {
		margin: 0;
		padding-inline-start: 1.5rem;
		color: var(--bad-text-soft);
	}
	.preview {
		border-radius: var(--radius);
		border: 1px solid var(--border);
	}
	summary {
		min-height: var(--tap);
		display: flex;
		align-items: center;
		padding: 0 0.9rem;
		cursor: pointer;
		font-weight: 700;
	}
	pre {
		margin: 0;
		padding: 0 0.9rem 0.9rem;
		max-height: 16rem;
		overflow: auto;
		font-size: var(--text-small);
		line-height: 1.45;
		color: var(--text-soft);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.preview .note {
		padding: 0 0.9rem 0.9rem;
	}
	.footer {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
		align-items: center;
		justify-content: flex-end;
	}
	.footer .note {
		flex: 1 1 14rem;
	}
	.message {
		margin: 0;
		color: var(--good-text);
	}
	.error {
		margin: 0;
		color: var(--danger);
	}
</style>
