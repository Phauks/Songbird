<script lang="ts">
	// A queue row's song prep (Song prep mockup, 2026-12-03): a badge, a progress line while it
	// gets ready, and the reason plus "Try again" when it could not. Queue rows pass
	// `reason={false}` while the song has a problem, since QueueProblem shows it there with its fix
	// and Try again.
	import Check from '@lucide/svelte/icons/check';
	import CircleAlert from '@lucide/svelte/icons/circle-exclamation-point';
	import Clock from '@lucide/svelte/icons/clock';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import { prepBadge, type SongPrep } from '#lib/core/prep/prep.ts';
	import { prepLine, prepWarnings } from '#lib/client/words.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { prep, hostKey, reason = true }: { prep: SongPrep | undefined; hostKey: string; reason?: boolean } = $props();

	const badge = $derived(prepBadge(prep));
	const LABELS = { waiting: m.prep_badge_waiting, working: m.prep_badge_working, ready: m.prep_badge_ready, failed: m.prep_badge_failed };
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
		} finally {
			retrying = false;
		}
	}
</script>

<div class="prep">
	<span class="badge {badge}">
		{#if badge === 'ready'}<Check size={16} aria-hidden="true" />
		{:else if badge === 'working'}<LoaderCircle size={16} aria-hidden="true" />
		{:else if badge === 'failed' && reason}<CircleAlert size={16} aria-hidden="true" />
		{:else}<Clock size={16} aria-hidden="true" />{/if}
		{LABELS[badge]()}
	</span>
	{#if badge === 'working'}
		<div class="progress">
			<div class="bar"><div style:width="{Math.round((prep?.progress ?? 0) * 100)}%"></div></div>
			<span>{prepLine(prep)}</span>
		</div>
	{:else if badge === 'failed'}
		<span class="why">{prepLine(prep)}</span>
		<button class="retry" onclick={retry} disabled={retrying}><RefreshCw size={16} aria-hidden="true" />{m.common_try_again()}</button>
		{#if retryError}<span class="why">{retryError}</span>{/if}
	{:else if badge === 'ready' && prep?.step !== 'ready'}
		<span class="note">{prepLine(prep)}</span>
	{:else if prep?.warnings?.length}
		<span class="note">{prepWarnings(prep.warnings)}</span>
	{/if}
</div>

<style>
	.prep {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.75rem;
		min-width: 0;
	}
	.badge {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.3rem 0.75rem;
		border-radius: var(--radius-pill);
		font-size: 0.85rem;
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
	.progress {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex: 1 1 14rem;
		min-width: 0;
		font-size: 0.85rem;
		color: var(--muted);
	}
	.bar {
		flex: 1;
		min-width: 4rem;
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
		font-size: 0.85rem;
		color: var(--danger);
	}
	.note {
		font-size: var(--text-note);
		color: var(--muted);
	}
	.retry {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		min-height: var(--tap);
		padding: 0 0.9rem;
		border-radius: 0.6rem;
		border: 1px solid var(--accent);
		background: var(--accent-soft);
	}
</style>
