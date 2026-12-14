<script lang="ts">
	// An upright mixer fader, 0 to `max` (100 unless set; song parts and Master go to 150) (approved mixer mockup, 2026-12-04,
	// https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro). One track shows both parts: the soft
	// pink fill up to the handle is the level that is set. When `meter` is given, a thin green bar beside
	// the track is the sound playing now (Trevor picked "A: meter beside each fader", 2026-12-05). It
	// moves smoothly and never flashes. An `absent` fader is a part the song does not have: an empty
	// dashed track with no handle. A `locked` fader is held by something else (a Games lock): it is
	// faded, its handle is an outline at the level that will come back, and it cannot be moved
	// (approved Mixer mockup, Trevor 2026-12-10, https://claude.ai/artifact/HGto3rErAPFHJ9WyyR2xe4).
	//
	// A plain range input turned upright lies along the track, so keyboard and screen readers work the way a slider does. Pointers don't use
	// it: on a touch screen only the handle drags (it doesn't scroll the page), and a swipe that
	// starts anywhere else on the fader scrolls the page and leaves the level alone (Trevor,
	// 2026-12-04: "need better touch differentiation when using touch controls versus
	// scrolling"). A mouse can also click the track to move the handle there.
	//
	// While it is dragged the fader shows its own value, so `readout` updates live, not only when
	// let go, and it goes back to `value` once the room has caught up. `oninput` fires while
	// dragging, `onchange` when let go.
	import type { Snippet } from 'svelte';

	let {
		label,
		value,
		max = 100,
		meter = null,
		height = '15rem',
		dim = false,
		absent = false,
		locked = false,
		valueText,
		oninput,
		onchange,
		readout
	}: {
		/** Names the fader for screen readers. */
		label: string;
		value: number;
		/** The top of the fader. */
		max?: number;
		/** The sound playing now, 0 to `max` on the fader's own scale, or null for no meter. */
		meter?: number | null;
		height?: string;
		/** Shown faded and grey, for a muted channel (Trevor picked "Faded strip", 2026-12-04). */
		dim?: boolean;
		/** The song has no such part: an empty dashed track that cannot be moved. */
		absent?: boolean;
		/** Held by something else: faded, with an outline handle at `value`, and it cannot be moved. */
		locked?: boolean;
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
	/** The handle's height in pixels; the same as --cap below. */
	const CAP = 24;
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
		release(Number(event.currentTarget.value));
	}

	function release(next: number) {
		held = next;
		onchange?.(next);
		// If the room keeps another value (a party lock, say), show it again after a moment.
		clearTimeout(letGo);
		letGo = setTimeout(() => (held = null), 1500);
	}

	// ---- Dragging with a finger, pen or mouse.
	let box = $state<HTMLDivElement | null>(null);
	let range = $state<HTMLInputElement | null>(null);
	let drag: { pointer: number; startY: number; startValue: number; value: number } | null = null;

	/** Pixels the handle's middle travels from 0 to `max`. */
	function travel(): number {
		return Math.max(1, (box?.getBoundingClientRect().height ?? 0) - CAP);
	}

	function clamp(value: number): number {
		return Math.max(0, Math.min(max, Math.round(value)));
	}

	function moveTo(next: number) {
		if (!drag || next === drag.value) return;
		drag.value = next;
		clearTimeout(letGo);
		held = next;
		oninput?.(next);
	}

	function begin(event: PointerEvent, startValue: number) {
		event.preventDefault();
		range?.focus({ preventScroll: true });
		(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
		drag = { pointer: event.pointerId, startY: event.clientY, startValue, value: shown };
		moveTo(startValue);
	}

	/** The handle drags with any pointer. */
	function grab(event: PointerEvent) {
		if (event.button !== 0 || locked) return;
		event.stopPropagation();
		begin(event, shown);
	}

	/** A mouse click on the track moves the handle there; a finger or pen on the track does nothing, so the page can scroll. */
	function press(event: PointerEvent) {
		if (event.button !== 0 || event.pointerType !== 'mouse' || !box || absent || locked) return;
		const rect = box.getBoundingClientRect();
		begin(event, clamp(((rect.bottom - CAP / 2 - event.clientY) / travel()) * max));
	}

	function move(event: PointerEvent) {
		if (!drag || event.pointerId !== drag.pointer) return;
		moveTo(clamp(drag.startValue + ((drag.startY - event.clientY) / travel()) * max));
	}

	function end(event: PointerEvent) {
		if (!drag || event.pointerId !== drag.pointer) return;
		const { value: last } = drag;
		drag = null;
		release(last);
	}
</script>

<div class="strip">
	<div class="fader" role="presentation" class:dim class:absent class:locked style:--h={height} style:--at={(Math.max(0, Math.min(max, shown)) / max) * 100} bind:this={box} onpointerdown={press} onpointermove={move} onpointerup={end} onpointercancel={end}>
		<div class="track" aria-hidden="true">
			{#if !absent}<div class="set"></div>{/if}
		</div>
		{#if meter !== null && !absent}
			<div class="lane" aria-hidden="true"><div class="meter" style:--meter={(Math.max(0, Math.min(max, meter)) / max) * 100}></div></div>
		{/if}
		<input
			bind:this={range}
			type="range"
			min="0"
			{max}
			step="1"
			value={shown}
			disabled={absent || locked}
			aria-label={label}
			aria-valuetext={valueText?.(shown)}
			oninput={input}
			onchange={change}
		/>
		{#if !absent}<div class="cap" aria-hidden="true" onpointerdown={grab}><span></span></div>{/if}
	</div>
	{@render readout?.(shown)}
</div>

<style>
	.strip {
		/* As wide as the space it is given, never as wide as what is under it: a fader and its level
		   keep their width whatever the level shows (Trevor, 2026-12-12). */
		width: 100%;
		min-width: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.75rem;
	}
	.fader {
		/* The handle is --cap tall and its middle travels from --cap/2 to the height less --cap/2. */
		--cap: 24px;
		position: relative;
		/* A narrow mixer sets --fader-width so six faders fit side by side. */
		width: var(--fader-width, 60px);
		height: var(--h);
		/* A swipe on the fader, away from the handle, scrolls the page up and down. */
		touch-action: pan-y;
	}
	.fader.dim {
		opacity: 0.3;
	}
	.fader.dim .set {
		background: var(--border);
	}
	.fader.dim .cap {
		background: var(--faint);
		border-color: var(--faint);
	}
	.fader.dim .cap span {
		background: var(--faint);
	}
	/* Held: the track and its fill fade, and the handle is an outline where the level will return. */
	.fader.locked .track,
	.fader.locked .lane {
		opacity: 0.4;
	}
	.fader.locked .cap {
		background: transparent;
		border-color: var(--faint);
		cursor: default;
	}
	.fader.locked .cap span {
		background: var(--faint);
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
	.fader.absent .track {
		background: transparent;
		border-style: dashed;
		border-color: var(--border);
	}
	/* The meter's lane runs beside the track, clear of it, so the level set and the sound now never overlap. */
	.lane {
		position: absolute;
		inset-block: 0;
		inset-inline-start: calc(50% + 13px);
		width: 5px;
		border-radius: 3px;
		background: var(--bg);
		overflow: hidden;
		pointer-events: none;
	}
	.meter {
		position: absolute;
		inset-inline: 0;
		bottom: 0;
		/* The whole lane's height, moved down out of the lane by what is not playing: a move needs
		   no new layout, so the browser can animate it off the main thread (kit/Fill.svelte). */
		height: 100%;
		transform: translateY(calc((100 - var(--meter)) * 1%));
		border-radius: 3px;
		background: var(--good);
		transition: transform 0.12s linear;
	}
	@media (prefers-reduced-motion: reduce) {
		.meter {
			transition: none;
		}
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
		cursor: grab;
		/* Dragging the handle never scrolls the page. */
		touch-action: none;
	}
	/* The handle is easier to catch than it looks: a 44px tall area across the whole fader. */
	.cap::before {
		content: '';
		position: absolute;
		inset-inline: -4px;
		inset-block: calc((var(--cap) - var(--tap)) / 2);
	}
	.cap:active {
		cursor: grabbing;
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
		height: var(--fader-width, 60px);
		margin: 0;
		transform: translate(-50%, -50%) rotate(-90deg);
		opacity: 0;
		/* Pointers use the handle and the track instead (see the top of this file). */
		pointer-events: none;
		appearance: none;
		-webkit-appearance: none;
		background: transparent;
	}
	input::-webkit-slider-thumb {
		-webkit-appearance: none;
		width: var(--cap);
		height: var(--fader-width, 60px);
	}
	input::-moz-range-thumb {
		width: var(--cap);
		height: var(--fader-width, 60px);
		border: none;
	}
	input:focus-visible ~ .cap {
		outline: 3px solid var(--pink);
		outline-offset: 2px;
	}
</style>
