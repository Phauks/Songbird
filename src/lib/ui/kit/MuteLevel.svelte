<script lang="ts">
	// The level under a fader, which is also its mute button (approved mixer mockup, 2026-12-04:
	// "make clicking the numbers mute it, and only sliders allow change"). Muted, it shows only a
	// crossed-out speaker in grey, and the fader above fades (Trevor picked "Faded strip",
	// 2026-12-04). The fader keeps the level, so tapping again brings the same level back. It is a
	// soft pill with no border, so it doesn't look like a box to type in (Trevor picked "Soft
	// pill", 2026-12-04).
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
	{#if muted}<VolumeX size={20} aria-hidden="true" />{:else}<span>{formatPercent(level / 100)}</span>{/if}
</button>

<style>
	.level {
		width: min(100%, 5.25rem);
		min-height: var(--tap);
		box-sizing: border-box;
		padding: 0 0.25rem;
		border-radius: var(--radius-pill);
		border: none;
		background: var(--surface-3);
		color: var(--text);
		font: inherit;
		font-family: var(--font-display);
		font-size: 1.1rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.3rem;
		cursor: pointer;
	}
	.level.muted {
		color: var(--muted);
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
