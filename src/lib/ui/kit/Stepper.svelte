<script lang="ts">
	// A value with − and + buttons on either side, in one row (Queue settings, "Wait before it
	// starts", approved 2026-12-04). With a name and a reset button it is StepRow.svelte.
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';

	let {
		label,
		value,
		downLabel,
		upLabel,
		canDown,
		canUp,
		ondown,
		onup
	}: {
		/** Names the value for screen readers. */
		label: string;
		/** The value as shown, such as "10 s". */
		value: string;
		downLabel: string;
		upLabel: string;
		canDown: boolean;
		canUp: boolean;
		ondown: () => void;
		onup: () => void;
	} = $props();
</script>

<div class="stepper" role="group" aria-label={label}>
	<button class="btn icon filled" aria-label={downLabel} disabled={!canDown} onclick={ondown}><Minus size={18} aria-hidden="true" /></button>
	<output aria-live="polite">{value}</output>
	<button class="btn icon filled" aria-label={upLabel} disabled={!canUp} onclick={onup}><Plus size={18} aria-hidden="true" /></button>
</div>

<style>
	.stepper {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.stepper :global(svg) {
		color: var(--pink);
	}
	output {
		flex: 1;
		text-align: center;
		font-weight: 700;
		font-size: 1.1rem;
		font-variant-numeric: tabular-nums;
	}
</style>
