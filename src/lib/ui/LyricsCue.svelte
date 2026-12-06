<script lang="ts">
	// The cue before the line about to be sung, inside the lyrics on the Soundstage (approved mockups
	// D and E, 2026-12-05, and "I · Cue in the middle", 2026-12-06,
	// https://claude.ai/artifact/DzVg5z71yrzYUTHkZrtJ6V): a few beat dots before a line, and during
	// an intro or instrumental break a label, the time left and a thin bar. It takes the current
	// line's place and is sized from the lyrics' font size (em). Nothing pulses: a beat just lights
	// (no flashing rule).
	import { m } from '#lib/paraglide/messages.js';
	import { formatDuration } from '#lib/client/room.svelte.ts';

	let {
		count = null,
		pause = null,
		numbers = false,
		color,
		reduced = false
	}: {
		/** The count-in: how many beats have passed of how many (trim.ts countInAt). */
		count?: { lit: number; count: number } | null;
		/** An intro or a break: seconds left and how far through it is, 0 to 1 (trim.ts breakAt). */
		pause?: { kind: 'intro' | 'break'; remaining: number; progress: number } | null;
		/** Numbers 3, 2, 1 instead of dots (Trims, Count-in before lines). */
		numbers?: boolean;
		/** The colour of whoever sings next. */
		color: string;
		reduced?: boolean;
	} = $props();
</script>

<div class="cue" style:--cue-color={color}>
	{#if count}
		<div class="beats" class:numbers role="timer" aria-label={m.stage_singing_soon()}>
			{#each Array.from({ length: count.count }, (_, i) => i) as i (i)}
				<span class:lit={i < count.lit}>{numbers ? count.count - i : ''}</span>
			{/each}
		</div>
	{:else if pause}
		<div class="pause" role="timer" aria-label={m.stage_break_label({ seconds: Math.ceil(pause.remaining) })}>
			<span class="label">{pause.kind === 'intro' ? m.stage_intro() : m.stage_instrumental()}</span>
			<span class="bar"><span style:width="{pause.progress * 100}%" style:transition={reduced ? 'none' : null}></span></span>
			<span class="left">{formatDuration(Math.ceil(pause.remaining))}</span>
		</div>
	{/if}
</div>

<style>
	.cue {
		display: flex;
		align-items: center;
		justify-content: center;
		font-family: var(--font-body);
	}
	.beats {
		display: flex;
		align-items: center;
		gap: 0.6em;
	}
	.beats span {
		width: 1em;
		height: 1em;
		box-sizing: border-box;
		border-radius: 50%;
		border: max(2px, 0.1em) solid var(--cue-color);
		opacity: 0.4;
	}
	.beats span.lit {
		opacity: 1;
		background: var(--cue-color);
	}
	.beats.numbers span {
		width: auto;
		height: auto;
		border: 0;
		font-size: 1.4em;
		font-weight: 800;
		line-height: 1;
		color: var(--cue-color);
	}
	.beats.numbers span.lit {
		background: none;
	}
	.pause {
		display: flex;
		align-items: center;
		gap: 0.6em;
		color: var(--muted);
	}
	.label {
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	.bar {
		display: block;
		width: 8em;
		height: 0.24em;
		border-radius: var(--radius-pill);
		background: var(--border);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		background: var(--accent);
		transition: width 0.25s linear;
	}
	.left {
		font-variant-numeric: tabular-nums;
	}
</style>
