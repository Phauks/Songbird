<script lang="ts">
	// A song's prep on the host screen (approved queue row mockup, Trevor 2026-12-04,
	// https://claude.ai/artifact/8pHeVja4TPW6MakAHzjKMu): a badge, a progress bar while it is
	// prepared, and when it can't be, a "Not ready" badge that opens the song's alert in the top
	// bar plus one Try again. The reason and what to do live in the alert, not here.
	import Check from '@lucide/svelte/icons/check';
	import CircleAlert from '@lucide/svelte/icons/circle-exclamation-point';
	import Clock from '@lucide/svelte/icons/clock';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import { RotateCw } from '#lib/ui/icons.ts';
	import { alertForSong, alertsFrom } from '#lib/core/errors/alerts.ts';
	import type { Problem } from '#lib/core/errors/problems.ts';
	import { prepBadge, type SongPrep } from '#lib/core/prep/prep.ts';
	import { alertsPanel } from '#lib/client/alerts.svelte.ts';
	import { prepLine, prepWarnings } from '#lib/client/words.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		prep,
		hostKey,
		title,
		problems
	}: {
		prep: SongPrep | undefined;
		hostKey: string;
		/** The song's title, for the buttons' labels. */
		title: string;
		/** The room's problems, to open the alert about this song. */
		problems: readonly Problem[];
	} = $props();

	const badge = $derived(prepBadge(prep));
	const LABELS = { waiting: m.prep_badge_waiting, working: m.prep_badge_working, ready: m.prep_badge_ready, failed: m.prep_badge_failed };
	const alert = $derived(prep ? alertForSong(alertsFrom(problems), prep.songId) : null);
	let retrying = $state(false);
	let retryError = $state<string | null>(null);

	async function retry() {
		if (!prep) return;
		retrying = true;
		retryError = null;
		try {
			const response = await fetch('/api/prep/retry', {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: JSON.stringify({ songId: prep.songId })
			});
			if (!response.ok) retryError = m.prep_retry_failed();
		} catch {
			retryError = m.prep_retry_failed();
		} finally {
			retrying = false;
		}
	}
</script>

<div class="prep">
	{#if badge === 'failed'}
		<button class="badge failed" aria-label={m.queue_not_ready_label({ title })} onclick={() => alertsPanel.show(alert?.id ?? null)}>
			<CircleAlert size={16} aria-hidden="true" />{LABELS.failed()}
		</button>
		<button class="retry" aria-label={m.queue_retry_label({ title })} disabled={retrying} onclick={retry}><RotateCw size={18} aria-hidden="true" /></button>
		{#if retryError}<span class="why" role="alert">{retryError}</span>{/if}
	{:else}
		<span class="badge {badge}">
			{#if badge === 'ready'}<Check size={16} aria-hidden="true" />
			{:else if badge === 'working'}<LoaderCircle size={16} aria-hidden="true" />
			{:else}<Clock size={16} aria-hidden="true" />{/if}
			{LABELS[badge]()}
		</span>
		{#if badge === 'working'}
			<div class="progress">
				<div class="bar"><div style:width="{Math.round((prep?.progress ?? 0) * 100)}%"></div></div>
				<span>{prepLine(prep)}</span>
			</div>
		{:else if badge === 'ready' && prep?.step !== 'ready'}
			<span class="note">{prepLine(prep)}</span>
		{:else if prep?.warnings?.length}
			<span class="note">{prepWarnings(prep.warnings)}</span>
		{/if}
	{/if}
</div>

<style>
	.prep {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.6rem;
		min-width: 0;
	}
	.badge {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.3rem 0.75rem;
		border-radius: var(--radius-pill);
		font-size: var(--text-small);
		font-weight: 700;
		white-space: nowrap;
	}
	.waiting {
		background: var(--surface-3);
		color: var(--text-soft);
	}
	.working {
		background: var(--info-bg);
		color: var(--info);
	}
	.ready {
		background: var(--good-bg);
		color: var(--good);
	}
	.failed {
		background: var(--bad-bg);
		color: var(--danger);
	}
	button.badge {
		min-height: var(--tap);
		border: 0;
		font-family: inherit;
		cursor: pointer;
	}
	.retry {
		display: grid;
		place-items: center;
		width: var(--tap);
		height: var(--tap);
		border-radius: var(--radius-pill);
		border: 1px solid var(--accent);
		background: var(--accent-soft);
		color: var(--text);
	}
	.progress {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex: 1 1 10rem;
		min-width: 0;
		font-size: var(--text-small);
		color: var(--muted);
	}
	.progress span {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.bar {
		flex: 1;
		min-width: 3rem;
		height: 6px;
		border-radius: 3px;
		background: var(--border);
		overflow: hidden;
	}
	.bar div {
		height: 6px;
		background: var(--blue);
		transition: width 0.5s linear;
	}
	.why {
		flex: 1 1 100%;
		font-size: var(--text-small);
		color: var(--danger);
	}
	.note {
		font-size: var(--text-note);
		color: var(--muted);
	}
</style>
