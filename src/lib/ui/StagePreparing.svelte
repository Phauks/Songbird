<script lang="ts">
	// While the song on the Soundstage waits for its stems (src/lib/core/prep/prep.ts holdForPrep):
	// its steps as a list, each done, running or still to come, with the running one's bar and line
	// (approved mockup, Trevor 2026-12-05: https://claude.ai/artifact/HbVnSZWTA4DweBFKJiyGQD#artboard-StagePhone).
	// Gentle words if it could not be made ready; the host sees why on the host screen.
	import Check from '@lucide/svelte/icons/check';
	import { measuredStep, prepTrack, type TrackStep } from '#lib/core/prep/prep-track.ts';
	import type { PrepStep, SongPrep } from '#lib/core/prep/prep.ts';
	import { prepLine, prepStepWords } from '#lib/client/words.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { prep, now }: { prep: SongPrep | undefined; now?: number } = $props();

	/** The long words for each part, as the queue's line says them. */
	const STEP_OF: Record<TrackStep, PrepStep> = { find: 'finding', download: 'downloading', separate: 'separating', split: 'splitting', files: 'files', lyrics: 'lyrics' };
	const segments = $derived(prepTrack(prep).segments.filter((segment) => segment.state !== 'off'));
	/** The line under the running step, without its name, which the list already shows. */
	const detail = $derived.by(() => {
		const line = prepLine(prep, now);
		const name = prep ? prepStepWords(prep.step) : '';
		return line.startsWith(`${name}, `) ? line.slice(name.length + 2) : line === name ? '' : line;
	});
</script>

<section class="preparing" aria-label={m.stage_getting_ready()}>
	{#if prep?.step === 'failed'}
		<span class="line">{m.stage_prep_failed()}</span>
	{:else}
		<span class="title">{m.stage_getting_ready()}</span>
		<ol>
			{#each segments as segment (segment.step)}
				<li class={segment.state}>
					<span class="dot">{#if segment.state === 'done'}<Check size={18} strokeWidth={3} aria-hidden="true" />{:else if segment.state === 'live'}<i></i>{/if}</span>
					<span class="name">{prepStepWords(STEP_OF[segment.step])}</span>
					{#if segment.state === 'live'}
						<!-- A step that can't measure itself shows its seconds alone, not a bar that never fills. -->
						{#if measuredStep(segment.step)}<div class="bar"><div style:width="{segment.fill * 100}%"></div></div>{/if}
						{#if detail}<span class="detail">{detail}</span>{/if}
					{/if}
				</li>
			{/each}
		</ol>
		{#if !segments.some((segment) => segment.state === 'live') && detail}<span class="detail">{detail}</span>{/if}
		<span class="hint">{m.stage_prep_hint()}</span>
	{/if}
</section>

<style>
	.preparing {
		display: flex;
		flex-direction: column;
		gap: 18px;
		max-width: 900px;
		padding: 24px 0;
	}
	.title {
		font-size: 30px;
		color: var(--text-soft);
	}
	ol {
		margin: 0;
		padding: 0;
		list-style: none;
		display: grid;
		grid-template-columns: 40px minmax(0, 1fr);
		gap: 14px 14px;
		align-items: center;
	}
	li {
		display: contents;
		font-size: 24px;
		color: var(--faint);
	}
	.dot {
		width: 32px;
		height: 32px;
		border-radius: 50%;
		border: 2px solid var(--border);
		display: grid;
		place-items: center;
		color: var(--text);
	}
	.done .dot {
		background: var(--violet);
		border-color: var(--violet);
	}
	.done .name {
		color: var(--text-soft);
	}
	.live .dot {
		border-color: var(--blue);
	}
	.live .dot i {
		width: 12px;
		height: 12px;
		border-radius: 50%;
		background: var(--blue);
	}
	.live .name {
		color: var(--text);
		font-weight: 700;
	}
	.bar,
	.live .detail {
		grid-column: 2;
	}
	.bar {
		height: 12px;
		border-radius: 6px;
		background: var(--surface-3);
		overflow: hidden;
	}
	.bar div {
		height: 12px;
		background: var(--blue);
		transition: width 0.25s linear;
	}
	.detail {
		font-size: 22px;
		color: var(--muted);
	}
	.line {
		font-size: 30px;
		color: var(--text-soft);
	}
	.hint {
		font-size: 24px;
		color: var(--muted);
	}
	@media (prefers-reduced-motion: reduce) {
		.bar div {
			transition: none;
		}
	}
</style>
