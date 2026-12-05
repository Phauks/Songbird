<script lang="ts">
	// The cue over the line about to be sung, inside the lyrics on the Soundstage (approved mockups
	// D and E, 2026-12-05, https://claude.ai/artifact/DzVg5z71yrzYUTHkZrtJ6V): a few small beat
	// dots before a line, and during an intro or instrumental break a label, the time left and a
	// thin bar, in the same spot. Nothing pulses: a beat just lights (no flashing rule).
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
	/* Always the same height, so the lines never move when a cue comes or goes. */
	.cue {
		height: 24px;
		display: flex;
		align-items: center;
		justify-content: center;
		font-family: var(--font-body);
	}
	.beats {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.beats span {
		width: 16px;
		height: 16px;
		box-sizing: border-box;
		border-radius: 50%;
		border: 2px solid var(--cue-color);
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
		font-size: 22px;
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
		gap: 12px;
		color: var(--muted);
		font-size: 16px;
	}
	.label {
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	.bar {
		display: block;
		width: 200px;
		height: 5px;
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
