<script lang="ts">
	// The Soundstage's song controls under the lyrics (Trevor, 2027-01-02: "the scrubber on the
	// bottom could be used to navigate the song", "also add a start/pause and skip/next song
	// button"): Play or Pause, Next song, and the bar. The bar is a real range input over the drawn
	// one, so a mouse, a finger, a remote and keys all work; the song moves when the handle is let
	// go, and an arrow key moves it 15 s. It counts the seconds the song plays for, as it did before
	// it could be moved (timeline.ts songTimeOnBar). Sizes are stage pixels: --stage-scale turns
	// them into pixels on the screen, so the buttons and the bar are never under --tap there.
	import { onDestroy } from 'svelte';
	import { SEEK_STEP_SECONDS, songTimeOnBar } from '#lib/core/playback/timeline.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { formatDuration, type RoomConnection } from '#lib/client/room.svelte.ts';
	import { Pause, Play, SkipForward } from '#lib/ui/icons.ts';
	import Fill from '#lib/ui/kit/Fill.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		live,
		position,
		length,
		reduced
	}: {
		room: RoomConnection | null;
		live: RoomState;
		/** Seconds of the song played so far, and how many it plays for. */
		position: number;
		length: number;
		reduced: boolean;
	} = $props();

	const paused = $derived(live.playback?.pausedAt != null);
	/** A song still being prepared cannot play or move yet (room.ts), but it can be skipped. */
	const held = $derived(!!live.playback?.held);
	const nextLabel = $derived(live.queue.length ? m.mini_next_label() : m.admin_end_song());

	/** While the handle is held, where it is. */
	let dragging = $state<number | null>(null);
	/** Where the song was sent, shown until the room has moved it there, so the handle does not jump back. */
	let sent = $state<number | null>(null);
	let waiting: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		if (sent !== null && Math.abs(position - sent) < 1.5) sent = null;
	});
	onDestroy(() => clearTimeout(waiting));

	const at = $derived(Math.max(0, Math.min(length, dragging ?? sent ?? position)));
	const share = $derived(length > 0 ? at / length : 0);
	/** The handle follows the finger at once; while the song plays it slides from update to update. */
	const still = $derived(reduced || dragging !== null || sent !== null);

	function go(played: number) {
		const to = Math.max(0, Math.min(length - 1, played));
		dragging = null;
		sent = to;
		clearTimeout(waiting);
		// The room did not answer, or refused: show where the song really is.
		waiting = setTimeout(() => (sent = null), 1500);
		room?.send({ type: 'seek', to: songTimeOnBar(live.playback?.plan, to, length) });
	}

	function step(event: KeyboardEvent) {
		const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
		if (!by) return;
		event.preventDefault();
		go(at + by * SEEK_STEP_SECONDS);
	}
</script>

<div class="controls">
	<button class="btn icon" disabled={held} aria-label={paused ? m.player_play() : m.player_pause()} onclick={() => room?.playOrPause(paused ? 'resume' : 'pause')}>
		{#if paused}<Play aria-hidden="true" />{:else}<Pause aria-hidden="true" />{/if}
	</button>
	<button class="btn icon" aria-label={nextLabel} title={nextLabel} onclick={() => room?.send({ type: 'next' })}><SkipForward aria-hidden="true" /></button>
	<span class="time">{formatDuration(at)}</span>
	<div class="track" class:held>
		<div class="bar"><Fill {share} {still} round={3} /></div>
		{#if !held}<div class="at" class:still style:transform="translateX({share * 100}%)"><span class="handle"></span></div>{/if}
		<input
			type="range"
			min="0"
			max={Math.max(1, Math.floor(length))}
			step="1"
			value={Math.floor(at)}
			disabled={held}
			aria-label={m.player_position()}
			aria-valuetext={m.player_position_value({ elapsed: formatDuration(at), length: formatDuration(length) })}
			oninput={(event) => (dragging = Number(event.currentTarget.value))}
			onchange={(event) => go(Number(event.currentTarget.value))}
			onkeydown={step}
		/>
	</div>
	<span class="time">{formatDuration(length)}</span>
</div>

<style>
	.controls {
		--hit: max(56px, var(--tap) / var(--stage-scale, 1));
		display: flex;
		align-items: center;
		gap: 8px;
		/* The targets reach into the empty space around the row, so the lyrics keep their height. */
		margin-block: -16px;
		font-size: max(18px, var(--read, 0px));
		color: var(--muted);
	}
	.btn {
		flex: none;
		width: var(--hit);
		min-width: var(--hit);
		height: var(--hit);
		display: grid;
		place-items: center;
		color: var(--text-soft);
	}
	/* The first icon, not its round halo, lines up with the edge of the lyrics and the notes lane. */
	.btn:first-child {
		margin-inline-start: calc(var(--hit) * -0.225);
	}
	.btn :global(svg) {
		width: calc(var(--hit) * 0.55);
		height: calc(var(--hit) * 0.55);
	}
	.btn:disabled {
		opacity: 0.4;
	}
	.time {
		flex: none;
		margin-inline: 8px;
		font-variant-numeric: tabular-nums;
	}
	.time:last-child {
		margin-inline-end: 0;
	}
	.track {
		position: relative;
		flex: 1;
		min-width: 0;
		height: var(--hit);
		display: flex;
		align-items: center;
	}
	.bar {
		width: 100%;
		height: 6px;
		border-radius: 3px;
		background: var(--surface-3);
		--fill: linear-gradient(90deg, var(--accent), var(--violet));
		transition: transform 0.15s ease-out;
	}
	/* As wide as the bar and moved by its own width, so the handle moves without a new layout. */
	.at {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		pointer-events: none;
		transition: transform 0.25s linear;
	}
	.at.still {
		transition: none;
	}
	.handle {
		--size: max(18px, 12px / var(--stage-scale, 1));
		width: var(--size);
		height: var(--size);
		margin-inline-start: calc(var(--size) / -2);
		border-radius: 50%;
		background: var(--text);
		transition: transform 0.15s ease-out;
	}
	.track:not(.held):hover .bar,
	.track:focus-within .bar {
		transform: scaleY(2);
	}
	.track:hover .handle,
	.track:focus-within .handle {
		transform: scale(1.5);
	}
	input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		background: transparent;
		appearance: none;
		cursor: pointer;
	}
	input:disabled {
		cursor: default;
	}
	input::-webkit-slider-runnable-track {
		background: transparent;
	}
	input::-moz-range-track {
		background: transparent;
	}
	/* The drawn handle is the one people see; this one is thin, so a press lands where it is made. */
	input::-webkit-slider-thumb {
		appearance: none;
		width: 2px;
		height: var(--hit);
		background: transparent;
	}
	input::-moz-range-thumb {
		width: 2px;
		height: var(--hit);
		border: 0;
		background: transparent;
	}
	input:focus-visible,
	.btn:focus-visible {
		outline: 3px solid var(--text);
		outline-offset: 2px;
		border-radius: var(--radius);
	}
	@media (prefers-reduced-motion: reduce) {
		.at,
		.bar,
		.handle {
			transition: none;
		}
	}
</style>
