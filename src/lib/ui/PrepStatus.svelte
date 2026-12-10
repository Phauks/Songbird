<script lang="ts">
	// A song's prep on the host screen: the five-part bar that moves on the rented GPU's own reports
	// (PrepTrack.svelte; approved mockup, Trevor 2026-12-05, "looks good":
	// https://claude.ai/artifact/HbVnSZWTA4DweBFKJiyGQD#artboard-Main) and one line of words under it
	// ("Removing the vocals, part 2 of 2, 6 s", "In line, 2nd", "Ready").
	//
	// It is the same height in every status (Trevor, 2026-12-10: "the not ready and retry cause
	// reflow and the size to change. the queued songs should have the same height regardless of
	// status"; queue rows mockup, https://claude.ai/artifact/4gPh5nEC6Bv8j9tkGQUrNp): always one bar
	// and one line. A song that can't be prepared says so on that line, which opens the song's alert
	// in the top bar (the reason and what to do live there; queue row mockup, Trevor 2026-12-04),
	// with one Try again at the line's end. Both keep a full tap size that reaches past the line
	// without adding to its height. A song that is ready drops the bar and keeps only "Ready"
	// (Trevor, 2026-12-10: "once ready, you can get rid of the lines that show progress"), in the
	// same height, so the row does not move as the bar leaves.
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
	{#if prep?.step !== 'ready'}<PrepTrack {prep} {title} />{/if}
	<div class="line">
		{#if badge === 'failed'}
			<button class="why" aria-label={m.queue_not_ready_label({ title })} onclick={() => alertsPanel.show(alert?.id ?? null)}>
				<CircleAlert size={15} aria-hidden="true" />
				<span class="cut" role={retryError ? 'alert' : undefined}>{retryError ?? (stopped ? stoppedWords(stopped) : m.prep_badge_failed())}</span>
			</button>
			<button class="btn icon retry" aria-label={m.queue_retry_label({ title })} disabled={retrying} onclick={retry}><RotateCw size={17} aria-hidden="true" /></button>
		{:else if prep?.step === 'ready'}
			<span class="good"><Check size={15} aria-hidden="true" />{m.prep_badge_ready()}</span>
			{#if prep.warnings?.length}<span class="cut">{prepWarnings(prep.warnings)}</span>{/if}
		{:else if badge === 'ready'}
			<!-- It can play; the rest (lyrics, notes lane, video) is still on its way. -->
			<span class="good"><Check size={15} aria-hidden="true" />{m.prep_can_play()}</span>
			<span class="cut">{prepStepWords(prep!.step)}</span>
		{:else}
			<span class="cut">{prepLine(prep, now)}</span>
		{/if}
	</div>
</div>

<style>
	/* As tall with the bar (6px, PrepTrack.svelte) as without it. A line with no bar sits in the
	   middle, or where the screen around it says (--prep-place: the queue's narrow rows put it at
	   the bottom, beside the wait). */
	.prep {
		display: flex;
		flex-direction: column;
		justify-content: var(--prep-place, center);
		gap: 5px;
		min-width: 0;
		min-height: calc(6px + 5px + 1.25rem);
	}
	/* One line of one height, whatever it says. */
	.line {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		height: 1.25rem;
		font-size: var(--text-small);
		line-height: 1.25rem;
		color: var(--muted);
		white-space: nowrap;
	}
	.cut {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.good {
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-weight: 700;
		color: var(--good);
	}
	/* The two buttons of a song that is not ready are a full tap tall, pulled in so the line keeps its height. */
	.why,
	.retry {
		height: var(--tap);
		min-height: var(--tap);
		margin-block: calc((1.25rem - var(--tap)) / 2);
	}
	.why {
		flex: 0 1 auto;
		display: inline-flex;
		align-items: center;
		gap: 5px;
		min-width: 0;
		padding: 0;
		border: 0;
		background: transparent;
		font: inherit;
		font-weight: 700;
		color: var(--danger);
		cursor: pointer;
	}
	.why :global(svg) {
		flex: none;
	}
	.retry {
		flex: none;
		margin-inline: auto calc((17px - var(--tap)) / 2);
		color: var(--pink);
	}
</style>
