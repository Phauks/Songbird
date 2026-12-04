<script lang="ts">
	// An upright mixer fader, 0 to 100 (approved mixer mockup, 2026-12-04,
	// https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro). One track shows both parts: the soft
	// pink fill up to the handle is the level that is set, and the green bar inside it, when
	// `meter` is given, is the sound playing now. It moves smoothly and never flashes.
	//
	// Under the handle sits a plain range input turned upright, so touch, mouse, keyboard and
	// controller (left and right, pad-nav.svelte.ts) all work the way a slider does. While it is
	// dragged the fader shows its own value, so `readout` updates live, not only when let go, and
	// it goes back to `value` once the room has caught up. `oninput` fires while dragging,
	// `onchange` when let go.
	import type { Snippet } from 'svelte';

	let {
		label,
		value,
		meter = null,
		height = '15rem',
		dim = false,
		valueText,
		oninput,
		onchange,
		readout
	}: {
		/** Names the fader for screen readers. */
		label: string;
		value: number;
		/** The sound playing now, 0 to 100, or null for no meter. */
		meter?: number | null;
		height?: string;
		/** Shown faded, for a muted channel. */
		dim?: boolean;
		/** The value as people read it, for screen readers. */
		valueText?: (value: number) => string;
		oninput?: (value: number) => void;
		onchange?: (value: number) => void;
		/** What sits under the fader, given the live value. */
		readout?: Snippet<[number]>;
	} = $props();

	/** The value while it is being dragged, until the room shows it too. Our own way to avoid jumps. */
	let held = $state<number | null>(null);
	let letGo: ReturnType<typeof setTimeout> | undefined;
	const shown = $derived(held ?? value);

	$effect(() => {
		if (held !== null && value === held) held = null;
	});
	$effect(() => () => clearTimeout(letGo));

	function input(event: Event & { currentTarget: HTMLInputElement }) {
		const next = Number(event.currentTarget.value);
		clearTimeout(letGo);
		held = next;
		oninput?.(next);
	}

	function change(event: Event & { currentTarget: HTMLInputElement }) {
		const next = Number(event.currentTarget.value);
		held = next;
		onchange?.(next);
		// If the room keeps another value (a party lock, say), show it again after a moment.
		clearTimeout(letGo);
		letGo = setTimeout(() => (held = null), 1500);
	}
</script>

<div class="strip">
	<div class="fader" class:dim style:--h={height} style:--at={shown}>
		<div class="track" aria-hidden="true">
			<div class="set"></div>
			{#if meter !== null}<div class="meter" style:--meter={Math.max(0, Math.min(100, meter))}></div>{/if}
		</div>
		<input type="range" min="0" max="100" step="1" value={shown} aria-label={label} aria-valuetext={valueText?.(shown)} oninput={input} onchange={change} />
		<div class="cap" aria-hidden="true"><span></span></div>
	</div>
	{@render readout?.(shown)}
</div>

<style>
	.strip {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.75rem;
	}
	.fader {
		/* The handle is --cap tall and its middle travels from --cap/2 to the height less --cap/2. */
		--cap: 24px;
		position: relative;
		width: 60px;
		height: var(--h);
	}
	.fader.dim {
		opacity: 0.45;
	}
	.track {
		position: absolute;
		inset-block: 0;
		inset-inline-start: 50%;
		width: 18px;
		margin-inline-start: -9px;
		border-radius: 9px;
		background: var(--bg);
		border: 1px solid var(--border-strong);
		overflow: hidden;
	}
	.set {
		position: absolute;
		inset-inline: 0;
		bottom: 0;
		height: calc(var(--cap) / 2 + (100% - var(--cap)) * var(--at) / 100);
		background: var(--accent-soft);
	}
	.meter {
		position: absolute;
		inset-inline: 4px;
		bottom: 0;
		height: calc(100% * var(--meter) / 100);
		border-radius: 4px;
		background: var(--good);
		transition: height 0.25s ease-out;
	}
	.cap {
		position: absolute;
		inset-inline: 4px;
		bottom: calc((100% - var(--cap)) * var(--at) / 100);
		height: var(--cap);
		box-sizing: border-box;
		border-radius: 7px;
		background: var(--text);
		border: 2px solid var(--accent);
		display: flex;
		align-items: center;
		justify-content: center;
		pointer-events: none;
	}
	.cap span {
		width: 30px;
		height: 2px;
		background: var(--accent);
	}
	/* The range input lies along the track, turned a quarter, with a thumb the size of the handle. */
	input {
		position: absolute;
		top: 50%;
		left: 50%;
		width: var(--h);
		height: 60px;
		margin: 0;
		transform: translate(-50%, -50%) rotate(-90deg);
		opacity: 0;
		cursor: grab;
		appearance: none;
		-webkit-appearance: none;
		background: transparent;
	}
	input::-webkit-slider-thumb {
		-webkit-appearance: none;
		width: var(--cap);
		height: 60px;
	}
	input::-moz-range-thumb {
		width: var(--cap);
		height: 60px;
		border: none;
	}
	input:focus-visible ~ .cap {
		outline: 3px solid var(--pink);
		outline-offset: 2px;
	}
</style>
