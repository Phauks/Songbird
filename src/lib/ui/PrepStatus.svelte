<script lang="ts">
	// A song's prep on the host screen, from the approved mockup (Trevor 2026-12-05, "looks good":
	// https://claude.ai/artifact/HbVnSZWTA4DweBFKJiyGQD#artboard-Main): a five-part bar that moves on
	// the rented GPU's own reports (PrepTrack.svelte) and one short line under it ("Removing the
	// vocals · part 2 of 2 · 6 s", "In line · 2nd"). A ready song shows a check. When a song can't be
	// prepared, its "Not ready" badge opens the song's alert in the top bar, beside one Try again
	// (queue row mockup, Trevor 2026-12-04, https://claude.ai/artifact/8pHeVja4TPW6MakAHzjKMu); the
	// reason and what to do live in the alert, not here.
	import Check from '@lucide/svelte/icons/check';
	import CircleAlert from '@lucide/svelte/icons/circle-exclamation-point';
	import { RotateCw } from '#lib/ui/icons.ts';
	import PrepTrack from '#lib/ui/PrepTrack.svelte';
	import { alertForSong, alertsFrom } from '#lib/core/errors/alerts.ts';
	import type { Problem } from '#lib/core/errors/problems.ts';
	import { prepBadge, type SongPrep } from '#lib/core/prep/prep.ts';
	import { prepTrack } from '#lib/core/prep/prep-track.ts';
	import { alertsPanel } from '#lib/client/alerts.svelte.ts';
	import { prepLine, prepStepWords, prepWarnings, stoppedWords } from '#lib/client/words.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		prep,
		hostKey,
		title,
		problems,
		now
	}: {
		prep: SongPrep | undefined;
		hostKey: string;
		/** The song's title, for the buttons' labels. */
		title: string;
		/** The room's problems, to open the alert about this song. */
		problems: readonly Problem[];
		/** The room's clock, for the seconds a step has run. */
		now?: number;
	} = $props();

	const badge = $derived(prepBadge(prep));
	const alert = $derived(prep ? alertForSong(alertsFrom(problems), prep.songId) : null);
	/** Where a failed song stopped, for the words under its bar. */
	const stopped = $derived(prepTrack(prep).segments.find((segment) => segment.state === 'failed')?.step ?? null);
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
		<PrepTrack {prep} {title} />
		<div class="row">
			<button class="badge failed" aria-label={m.queue_not_ready_label({ title })} onclick={() => alertsPanel.show(alert?.id ?? null)}>
				<CircleAlert size={16} aria-hidden="true" />{m.prep_badge_failed()}
			</button>
			<button class="retry" aria-label={m.queue_retry_label({ title })} disabled={retrying} onclick={retry}><RotateCw size={18} aria-hidden="true" /></button>
			{#if stopped}<span class="note">{stoppedWords(stopped)}</span>{/if}
		</div>
		{#if retryError}<span class="why" role="alert">{retryError}</span>{/if}
	{:else if prep?.step === 'ready'}
		<span class="ready"><Check size={16} aria-hidden="true" />{m.prep_badge_ready()}</span>
		{#if prep.warnings?.length}<span class="note">{prepWarnings(prep.warnings)}</span>{/if}
	{:else}
		<PrepTrack {prep} {title} />
		{#if badge === 'ready'}
			<!-- It can play; the rest (lyrics, notes lane, video) is still on its way. -->
			<span class="line can-play"><Check size={16} aria-hidden="true" />{m.prep_can_play()} · <span>{prepStepWords(prep!.step)}</span></span>
		{:else}
			<span class="line">{prepLine(prep, now)}</span>
		{/if}
	{/if}
</div>

<style>
	.prep {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		min-width: 0;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.6rem;
	}
	.line {
		font-size: var(--text-small);
		color: var(--muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.can-play,
	.ready {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
	}
	.can-play {
		color: var(--good-text);
	}
	.can-play span {
		color: var(--muted);
	}
	.ready {
		font-size: var(--text-small);
		font-weight: 700;
		color: var(--good);
	}
	.badge {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		min-height: var(--tap);
		padding: 0.3rem 0.75rem;
		border: 0;
		border-radius: var(--radius-pill);
		font-family: inherit;
		font-size: var(--text-small);
		font-weight: 700;
		white-space: nowrap;
		cursor: pointer;
	}
	.failed {
		background: var(--bad-bg);
		color: var(--danger);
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
	.why {
		font-size: var(--text-small);
		color: var(--danger);
	}
	.note {
		font-size: var(--text-note);
		color: var(--muted);
	}
</style>
