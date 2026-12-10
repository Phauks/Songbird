<script lang="ts">
	// StepStrip.svelte laid on its side: a name, the value, then −, + and a
	// button back to the original, in one row. It keeps Key and Tempo short, so all of Mixer fits
	// one laptop screen (approved Mixer mockup, Trevor 2026-12-06). `locked` is a value held by
	// something else (a Games lock): it is gold with a lock, and its buttons do nothing (approved
	// Mixer mockup, Trevor 2026-12-10, https://claude.ai/artifact/HGto3rErAPFHJ9WyyR2xe4).
	import Lock from '@lucide/svelte/icons/lock';
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';

	let {
		name,
		value,
		changed,
		downLabel,
		upLabel,
		resetLabel,
		canDown,
		canUp,
		locked = '',
		ondown,
		onup,
		onreset
	}: {
		/** Shown at the start of the row; it also names the group for screen readers. */
		name: string;
		/** The value as shown, such as "+2" or "1.10x". */
		value: string;
		/** Away from the original: the value turns pink and the reset button works. */
		changed: boolean;
		downLabel: string;
		upLabel: string;
		resetLabel: string;
		canDown: boolean;
		canUp: boolean;
		/** Held by something else: the words that say so, such as "Tempo is held at 1.00x by Games". Empty when free. */
		locked?: string;
		ondown: () => void;
		onup: () => void;
		onreset: () => void;
	} = $props();
</script>

<div class="row" role="group" aria-label={name}>
	<span class="name" aria-hidden="true">{name}</span>
	<output class:changed={changed && !locked} class:locked={!!locked} aria-live="polite" title={locked || undefined}>
		{#if locked}<Lock size={16} strokeWidth={2.4} aria-hidden="true" /><span class="visually-hidden">{locked}</span>{/if}
		<span class="value" aria-hidden={locked ? 'true' : undefined}>{value}</span>
	</output>
	<button class="btn icon filled" aria-label={downLabel} disabled={!canDown || !!locked} onclick={ondown}><Minus size={20} aria-hidden="true" /></button>
	<button class="btn icon filled" aria-label={upLabel} disabled={!canUp || !!locked} onclick={onup}><Plus size={20} aria-hidden="true" /></button>
	<button class="btn icon" aria-label={resetLabel} title={resetLabel} disabled={!changed || !!locked} onclick={onreset}><RotateCcw size={18} aria-hidden="true" /></button>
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
	output.locked {
		flex-direction: row;
		justify-content: center;
		gap: 0.35rem;
		color: var(--gold);
	}
	output.locked :global(svg) {
		color: var(--gold);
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
