<script lang="ts">
	// The 0 to 100 scale behind a row of faders (approved mixer mockup, 2026-12-04): the numbers
	// once at the start and a line across every fader at 100, 75, 50, 25 and 0. Put it in a
	// positioned box; `top` and `height` match where the faders' tracks sit. The lines meet the
	// middle of each fader's handle (Fader.svelte, --cap 24px).
	import { formatDecimal } from '#lib/client/language.svelte.ts';

	let { top, height, surface = 'var(--surface)' }: { top: string; height: string; surface?: string } = $props();

	const MARKS = [100, 75, 50, 25, 0];
</script>

<div class="scale" aria-hidden="true" style:top style:height style:--surface={surface}>
	{#each MARKS as mark (mark)}
		<div class="line" class:end={mark === 0 || mark === 100} style:--mark={mark}>
			<span>{formatDecimal(mark, 0)}</span>
		</div>
	{/each}
</div>

<style>
	.scale {
		position: absolute;
		inset-inline: 0;
		pointer-events: none;
	}
	.line {
		position: absolute;
		inset-inline: 0;
		top: calc(12px + (100% - 24px) * (100 - var(--mark)) / 100);
		border-top: 1px dashed var(--border);
	}
	.line.end {
		border-top-style: solid;
	}
	span {
		position: absolute;
		inset-inline-start: 0;
		top: -0.65rem;
		padding-inline-end: 0.35rem;
		font-family: var(--font-display);
		font-size: var(--text-small);
		line-height: 1.3rem;
		color: var(--muted);
		background: var(--surface);
		font-variant-numeric: tabular-nums;
	}
</style>
