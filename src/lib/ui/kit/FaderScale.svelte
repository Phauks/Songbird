<script lang="ts">
	// The scale behind a row of faders (approved mixer mockup, 2026-12-04): the numbers once at the
	// start and a line across every fader at 100, 75, 50, 25 and 0. Faders that go to 150 (song parts
	// and Master) get lines at 150, 100, 50 and 0, with a solid line at 100, the standard level. Put it in a
	// positioned box; `top` and `height` match where the faders' tracks sit. The lines meet the
	// middle of each fader's handle (Fader.svelte, --cap 24px).
	import { formatDecimal } from '#lib/client/language.svelte.ts';

	let { top, height, surface = 'var(--surface)', max = 100 }: { top: string; height: string; surface?: string; max?: number } = $props();

	const marks = $derived(max === 100 ? [100, 75, 50, 25, 0] : [max, 100, 50, 0]);
</script>

<div class="scale" aria-hidden="true" style:top style:height style:--surface={surface}>
	{#each marks as mark (mark)}
		<div class="line" class:end={mark === 0 || mark === 100 || mark === max} style:--mark={(mark / max) * 100}>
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
