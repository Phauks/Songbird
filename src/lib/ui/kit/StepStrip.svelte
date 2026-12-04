<script lang="ts">
	// An upright stepper that stands beside faders, for Key and Tempo (approved mixer mockup,
	// 2026-12-04): + on top, the value with a line under it, − below, and Original under the strip.
	// Big buttons so a host can nudge mid-song without overshooting.
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import { m } from '#lib/paraglide/messages.js';

	let {
		label,
		value,
		detail,
		changed,
		height = '15rem',
		upLabel,
		downLabel,
		resetLabel,
		canUp,
		canDown,
		onup,
		ondown,
		onreset
	}: {
		label: string;
		/** The value in large type, such as "−1" or "1.05x". */
		value: string;
		/** The line under it, such as "1 step down". */
		detail: string;
		/** True when the value is not the original. */
		changed: boolean;
		height?: string;
		upLabel: string;
		downLabel: string;
		resetLabel: string;
		canUp: boolean;
		canDown: boolean;
		onup: () => void;
		ondown: () => void;
		onreset: () => void;
	} = $props();
</script>

<div class="strip">
	<div class="box" role="group" aria-label={label} style:height>
		<button class="step" aria-label={upLabel} disabled={!canUp} onclick={onup}><Plus size={22} aria-hidden="true" /></button>
		<output class:changed>
			<span class="value">{value}</span>
			<span class="detail">{detail}</span>
		</output>
		<button class="step" aria-label={downLabel} disabled={!canDown} onclick={ondown}><Minus size={22} aria-hidden="true" /></button>
	</div>
	<button class="reset" aria-label={resetLabel} disabled={!changed} onclick={onreset}>
		<RotateCcw size={16} aria-hidden="true" />{m.admin_mix_original()}
	</button>
</div>

<style>
	.strip {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.75rem;
		min-width: 0;
	}
	.box {
		width: 100%;
		max-width: 7rem;
		box-sizing: border-box;
		padding: 0.75rem 0.5rem;
		border-radius: var(--radius-card);
		border: 1px solid var(--border);
		background: var(--surface-2);
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: space-between;
	}
	.step {
		width: 3.5rem;
		min-height: var(--tap);
		border-radius: var(--radius);
		border: 1px solid var(--border-strong);
		background: var(--surface);
		color: var(--text);
		display: flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
	}
	output {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		line-height: 1.2;
	}
	.value {
		font-family: var(--font-display);
		font-size: 1.5rem;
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
	.reset {
		min-height: var(--tap);
		padding: 0 0.75rem;
		border-radius: var(--radius);
		border: 1px solid var(--border-strong);
		background: var(--bg);
		color: var(--text);
		font: inherit;
		font-size: var(--text-note);
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		cursor: pointer;
	}
	button:disabled {
		opacity: 0.45;
		cursor: default;
	}
	button:focus-visible {
		outline: 3px solid var(--pink);
		outline-offset: 2px;
	}
</style>
