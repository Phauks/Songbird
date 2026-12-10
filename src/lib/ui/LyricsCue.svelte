<script lang="ts">
	// The break line inside the lyrics on the Soundstage (approved mockup E, 2026-12-05, and "I · Cue
	// in the middle", 2026-12-06, https://claude.ai/artifact/DzVg5z71yrzYUTHkZrtJ6V): during an intro
	// or an instrumental break, a label, a thin bar and the time left. It takes the current line's
	// place and is sized from the lyrics' font size (em). It is the only cue: the beat dots that
	// took its place for the last beats are gone (Trevor, 2026-12-09: the switch to dots "is weird",
	// keep only the line). Nothing pulses (no flashing rule).
	import { m } from '#lib/paraglide/messages.js';
	import { formatDuration } from '#lib/client/room.svelte.ts';

	let {
		pause = null,
		reduced = false
	}: {
		/** An intro or a break: seconds left and how far through the line's time it is, 0 to 1 (trim.ts breakAt). */
		pause?: { kind: 'intro' | 'break'; remaining: number; progress: number } | null;
		reduced?: boolean;
	} = $props();
</script>

{#if pause}
	<div class="cue pause" role="timer" aria-label={m.stage_break_label({ seconds: Math.ceil(pause.remaining) })}>
		<span class="label">{pause.kind === 'intro' ? m.stage_intro() : m.stage_instrumental()}</span>
		<span class="bar"><span style:width="{pause.progress * 100}%" style:transition={reduced ? 'none' : null}></span></span>
		<span class="left">{formatDuration(Math.ceil(pause.remaining))}</span>
	</div>
{/if}

<style>
	.cue {
		display: flex;
		align-items: center;
		justify-content: center;
		font-family: var(--font-body);
	}
	.pause {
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
