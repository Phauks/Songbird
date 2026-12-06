<script lang="ts">
	// StepStrip.svelte laid on its side: a name, the value with a word under it, then −, + and a
	// button back to the original, in one row. It keeps Key and Tempo short, so all of Mixer fits
	// one laptop screen (approved Mixer mockup, Trevor 2026-12-06).
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';

	let {
		name,
		value,
		detail,
		changed,
		downLabel,
		upLabel,
		resetLabel,
		canDown,
		canUp,
		ondown,
		onup,
		onreset
	}: {
		/** Shown at the start of the row; it also names the group for screen readers. */
		name: string;
		/** The value as shown, such as "+2" or "1.10x". */
		value: string;
		/** A few words under the value, such as "2 steps up". */
		detail: string;
		/** Away from the original: the value turns pink and the reset button works. */
		changed: boolean;
		downLabel: string;
		upLabel: string;
		resetLabel: string;
		canDown: boolean;
		canUp: boolean;
		ondown: () => void;
		onup: () => void;
		onreset: () => void;
	} = $props();
</script>

<div class="row" role="group" aria-label={name}>
	<span class="name" aria-hidden="true">{name}</span>
	<output class:changed aria-live="polite">
		<span class="value">{value}</span>
		<span class="detail">{detail}</span>
	</output>
	<button class="btn icon filled" aria-label={downLabel} disabled={!canDown} onclick={ondown}><Minus size={20} aria-hidden="true" /></button>
	<button class="btn icon filled" aria-label={upLabel} disabled={!canUp} onclick={onup}><Plus size={20} aria-hidden="true" /></button>
	<button class="btn icon" aria-label={resetLabel} title={resetLabel} disabled={!changed} onclick={onreset}><RotateCcw size={18} aria-hidden="true" /></button>
</div>

<style>
	.row {
		display: grid;
		grid-template-columns: minmax(3.5rem, auto) minmax(0, 1fr) auto auto auto;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;
	}
	/* In a narrow column the parts sit closer, so the number keeps its room. */
	@container (max-width: 18rem) {
		.row {
			grid-template-columns: auto minmax(0, 1fr) auto auto auto;
			gap: 0.35rem;
		}
	}
	.name {
		font-weight: 700;
	}
	output {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		line-height: 1.2;
		min-width: 0;
	}
	.value {
		font-family: var(--font-display);
		font-size: 1.35rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.changed .value {
		color: var(--pink);
	}
	.detail {
		font-size: var(--text-small);
		color: var(--muted);
	}
	.row :global(svg) {
		color: var(--pink);
	}
	button:disabled {
		opacity: 0.45;
	}
	button:disabled :global(svg) {
		color: var(--muted);
	}
</style>
