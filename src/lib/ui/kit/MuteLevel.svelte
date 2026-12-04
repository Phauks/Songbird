<script lang="ts">
	// The level under a fader, which is also its mute button (approved mixer mockup, 2026-12-04:
	// "make clicking the numbers mute it, and only sliders allow change"). Muted, it shows a
	// crossed-out speaker and the level struck through, so the level is still there to come back to.
	import VolumeX from '@lucide/svelte/icons/volume-x';
	import { formatPercent } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		channel,
		level,
		muted,
		disabled = false,
		onclick
	}: {
		/** The channel's name, for the button's label ("Mute Drums"). */
		channel: string;
		level: number;
		muted: boolean;
		disabled?: boolean;
		onclick: () => void;
	} = $props();
</script>

<button
	class="level"
	class:muted
	aria-pressed={muted}
	aria-label={muted ? m.mix_unmute({ channel }) : m.mix_mute({ channel })}
	{disabled}
	{onclick}
>
	{#if muted}<VolumeX size={16} aria-hidden="true" />{/if}
	<span>{formatPercent(level / 100)}</span>
</button>

<style>
	.level {
		width: min(100%, 5.25rem);
		min-height: var(--tap);
		box-sizing: border-box;
		padding: 0 0.25rem;
		border-radius: var(--radius);
		border: 1px solid var(--border-strong);
		background: var(--bg);
		color: var(--text);
		font: inherit;
		font-size: 1.05rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.3rem;
		cursor: pointer;
	}
	.level.muted {
		border: 2px solid var(--accent);
		background: var(--accent-soft);
		color: var(--pink);
		font-size: 0.95rem;
	}
	.level.muted span {
		text-decoration: line-through;
	}
	.level:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.level:focus-visible {
		outline: 3px solid var(--pink);
		outline-offset: 2px;
	}
</style>
