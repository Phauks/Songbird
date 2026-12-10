<script lang="ts">
	// The player's seek bar (approved player mockup, 2026-12-04): thick where there are lyrics,
	// thin for the intro, breaks and outro, with those named under it (timeline.ts). It is a real
	// range input on top of the drawn bar, so keys, touch and screen readers work; the song moves
	// when the thumb is let go. `inline` puts the times at the bar's two ends instead of under it,
	// which keeps the Mixer's player short (Trevor, 2026-12-06: "recover space"). `endAt` is where
	// the host has ended the song early: a flag stands there, the rest of the bar is faded and the
	// time left counts to it (approved Mixer mockup, Trevor 2026-12-10,
	// https://claude.ai/artifact/HGto3rErAPFHJ9WyyR2xe4).
	import Flag from '@lucide/svelte/icons/flag';
	import type { TimelinePart } from '#lib/core/playback/timeline.ts';
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		parts,
		duration,
		position,
		onseek,
		inline = false,
		endAt = null
	}: {
		parts: TimelinePart[];
		/** Song seconds from start to end. */
		duration: number;
		/** Where the song is now, in song seconds. */
		position: number;
		onseek: (seconds: number) => void;
		/** The times beside the bar, not under it. */
		inline?: boolean;
		/** Song seconds where an early ending is set, or null. */
		endAt?: number | null;
	} = $props();

	/** While the thumb is held, where it is; the bar shows that instead of the song. */
	let dragging = $state<number | null>(null);
	const at = $derived(Math.max(0, Math.min(duration, dragging ?? position)));
	const percent = (seconds: number) => (duration > 0 ? (seconds / duration) * 100 : 0);
	/** The early ending, when it is inside the song. */
	const ending = $derived(endAt !== null && endAt > 0 && endAt < duration ? endAt : null);
	const GAP_WORDS = { intro: m.player_intro, break: m.player_break, outro: m.player_outro };
	/** Gap names are shown only where there is room for the word. */
	const labels = $derived(parts.filter((part) => part.kind !== 'sung' && percent(part.to - part.from) >= 6));

	function let_go(event: Event) {
		const value = Number((event.currentTarget as HTMLInputElement).value);
		dragging = null;
		onseek(value);
	}
</script>

<div class="timeline" class:inline>
	<div class="track">
		<div class="parts" aria-hidden="true">
			{#each parts as part (part.from)}
				{@const played = Math.max(0, Math.min(1, (at - part.from) / (part.to - part.from)))}
				<span class="part {part.kind === 'sung' ? 'sung' : 'gap'}" style:flex-grow={part.to - part.from} style:--played="{played * 100}%"></span>
			{/each}
		</div>
		{#if ending !== null}
			<span class="after" aria-hidden="true" style:inset-inline-start="{percent(ending)}%"></span>
			<span class="flag" aria-hidden="true" style:inset-inline-start="{percent(ending)}%"><Flag size={16} strokeWidth={2.2} /></span>
		{/if}
		<input
			type="range"
			min="0"
			max={Math.max(1, Math.floor(duration))}
			step="1"
			value={Math.floor(at)}
			aria-label={m.player_position()}
			aria-valuetext={m.player_position_value({ elapsed: formatDuration(at), length: formatDuration(duration) })}
			oninput={(event) => (dragging = Number(event.currentTarget.value))}
			onchange={let_go}
			style:--at="{percent(at)}%"
		/>
	</div>
	{#if labels.length}
		<div class="labels" aria-hidden="true">
			{#each labels as part (part.from)}
				<span style:inset-inline-start="{percent(part.from)}%">{GAP_WORDS[part.kind as keyof typeof GAP_WORDS]()}</span>
			{/each}
		</div>
	{/if}
	<div class="times">
		<span>{formatDuration(at)}</span>
		<span>{m.player_left({ time: formatDuration(Math.max(0, (ending ?? duration) - at)) })}</span>
	</div>
</div>

<style>
	.timeline {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.track {
		position: relative;
		height: var(--tap);
	}
	/* Inline: the elapsed time, the bar and the time left in one row, the gap names under the bar. */
	.inline {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		grid-template-areas: 'start track end' '. labels .';
		align-items: center;
		column-gap: 0.75rem;
		row-gap: 0;
	}
	.inline .track {
		grid-area: track;
	}
	.inline .labels {
		grid-area: labels;
	}
	.inline .times {
		display: contents;
	}
	.inline .times > :first-child {
		grid-area: start;
	}
	.inline .times > :last-child {
		grid-area: end;
	}
	.parts {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		gap: 2px;
		pointer-events: none;
	}
	.part {
		flex-basis: 0;
		min-width: 2px;
		border-radius: 3px;
		background: linear-gradient(90deg, var(--part-played) var(--played), var(--part-rest) var(--played));
	}
	.sung {
		height: 10px;
		--part-played: var(--accent);
		--part-rest: var(--timeline-sung);
	}
	.gap {
		height: 4px;
		--part-played: var(--timeline-gap-played);
		--part-rest: var(--border);
	}
	/* After an early ending the bar is faded; the flag stands on a thin post at the ending. */
	.after {
		position: absolute;
		inset-block: 0;
		inset-inline-end: 0;
		background: color-mix(in srgb, var(--surface) 70%, transparent);
		pointer-events: none;
	}
	.flag {
		position: absolute;
		top: 0;
		bottom: 50%;
		display: flex;
		align-items: flex-start;
		border-inline-start: 2px solid var(--gold);
		color: var(--gold);
		pointer-events: none;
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
	input::-webkit-slider-runnable-track {
		background: transparent;
	}
	input::-moz-range-track {
		background: transparent;
	}
	input::-webkit-slider-thumb {
		appearance: none;
		width: 20px;
		height: 20px;
		border-radius: 50%;
		background: var(--text);
		box-shadow: 0 0 0 4px var(--accent-soft);
	}
	input::-moz-range-thumb {
		width: 20px;
		height: 20px;
		border: 0;
		border-radius: 50%;
		background: var(--text);
		box-shadow: 0 0 0 4px var(--accent-soft);
	}
	input:focus-visible {
		outline: 2px solid var(--pink);
		outline-offset: 2px;
		border-radius: var(--radius);
	}
	.labels {
		position: relative;
		height: 1rem;
		color: var(--faint);
		font-size: 0.75rem;
	}
	.labels span {
		position: absolute;
		white-space: nowrap;
	}
	.times {
		display: flex;
		justify-content: space-between;
		color: var(--muted);
		font-size: var(--text-small);
		font-variant-numeric: tabular-nums;
	}
</style>
