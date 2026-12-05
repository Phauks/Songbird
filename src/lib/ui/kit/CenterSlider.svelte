<script lang="ts">
	// A slider that rests in the middle, with a word at each end ("Less ····o···· More") and its value
	// at the end, such as Bass and Treble (approved "New sound controls" mockup, Trevor 2026-12-05).
	// The middle is 0 and changes nothing. `onchange` fires when the slider is let go.
	import { formatSigned } from '#lib/client/language.svelte.ts';

	let {
		labelledby,
		value,
		limit,
		less,
		more,
		valueText,
		onchange
	}: {
		labelledby: string;
		value: number;
		/** How far it goes each way from the middle. */
		limit: number;
		less: string;
		more: string;
		/** The value as words for screen readers, such as "+3 dB". */
		valueText: (value: number) => string;
		onchange: (value: number) => void;
	} = $props();

	let dragging = $state<number | null>(null);
	const shown = $derived(dragging ?? value);
</script>

<div class="center">
	<span class="end">{less}</span>
	<input
		type="range"
		aria-labelledby={labelledby}
		aria-valuetext={valueText(shown)}
		min={-limit}
		max={limit}
		step="1"
		value={shown}
		oninput={(event) => (dragging = Number(event.currentTarget.value))}
		onchange={(event) => {
			dragging = null;
			onchange(Number(event.currentTarget.value));
		}}
	/>
	<span class="end">{more}</span>
	<output class="value">{formatSigned(shown)}</output>
</div>

<style>
	.center {
		display: grid;
		grid-template-columns: auto minmax(6rem, 1fr) auto 2.5rem;
		align-items: center;
		gap: 0.6rem;
		min-width: min(100%, 18rem);
	}
	input {
		width: 100%;
		min-height: var(--tap);
	}
	.end {
		color: var(--muted);
		font-size: var(--text-note);
	}
	.value {
		text-align: end;
		font-variant-numeric: tabular-nums;
		color: var(--text-soft);
	}
</style>
