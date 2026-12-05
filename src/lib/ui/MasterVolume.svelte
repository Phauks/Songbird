<script lang="ts">
	// The master volume, the first thing in the mixer (Trevor picked "B: slider under the Mix
	// title", 2026-12-05, mockup page "Master volume" on
	// https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro): one wide slider that turns the song and
	// the mics through the speakers up or down together (core/sound/master.ts). Its level is also
	// its mute button, like every fader's, and keeps the level while muted. What `children` holds
	// sits under the slider in the same box: the output wave (approved "Output sound" mockup,
	// 2026-12-05).
	import { formatPercent } from '#lib/client/language.svelte.ts';
	import { Volume2 } from '#lib/ui/icons.ts';
	import MuteLevel from '#lib/ui/kit/MuteLevel.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { Snippet } from 'svelte';

	let {
		value,
		muted,
		oninput,
		onmute,
		children
	}: {
		value: number;
		muted: boolean;
		oninput: (value: number) => void;
		onmute: () => void;
		children?: Snippet;
	} = $props();

	/** The value while it is being dragged, until the room shows it too, so the slider doesn't jump back. */
	let held = $state<number | null>(null);
	let letGo: ReturnType<typeof setTimeout> | undefined;
	const shown = $derived(held ?? value);
	$effect(() => {
		if (held !== null && value === held) held = null;
	});
	$effect(() => () => clearTimeout(letGo));

	function input(event: Event & { currentTarget: HTMLInputElement }) {
		const next = Number(event.currentTarget.value);
		held = next;
		clearTimeout(letGo);
		letGo = setTimeout(() => (held = null), 1500);
		oninput(next);
	}
</script>

<div class="wrap">
<div class="box">
<div class="master" class:muted role="group" aria-labelledby="mix-master">
	<span class="tile" aria-hidden="true"><Volume2 size={18} /></span>
	<span id="mix-master" class="name">{m.mix_master()}</span>
	<input
		type="range"
		min="0"
		max="100"
		step="1"
		value={shown}
		aria-labelledby="mix-master"
		aria-valuetext={formatPercent(shown / 100)}
		oninput={input}
	/>
	<MuteLevel channel={m.mix_master()} level={shown} {muted} onclick={onmute} />
</div>
{@render children?.()}
</div>
</div>

<style>
	.wrap {
		container-type: inline-size;
		flex: 1;
		display: flex;
		flex-direction: column;
	}
	.box {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		padding: 0.4rem 0.75rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.master {
		display: grid;
		grid-template-columns: auto auto minmax(0, 1fr) 5.25rem;
		align-items: center;
		gap: 0.75rem;
	}
	.tile {
		width: 2.1rem;
		height: 2.1rem;
		border-radius: 0.6rem;
		display: grid;
		place-items: center;
		background: var(--accent-soft);
		color: var(--title-icon);
	}
	.name {
		font-family: var(--font-display);
		font-weight: 700;
	}
	input {
		width: 100%;
		min-height: var(--tap);
		margin: 0;
	}
	.muted input {
		opacity: 0.3;
		filter: grayscale(1);
	}
	@container (max-width: 26rem) {
		.box {
			padding-inline: 0.6rem;
		}
		.master {
			grid-template-columns: auto minmax(0, 1fr) 4.5rem;
			gap: 0.5rem;
		}
		.tile {
			display: none;
		}
	}
</style>
