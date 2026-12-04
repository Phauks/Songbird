<script lang="ts">
	// The lyrics beside the host's player (approved player mockup, 2026-12-04; Trevor: "should
	// have lyrics here, not just on the screen"): the line just sung, the line being sung with its
	// sung words lit, and the next ones (lyrics/around.ts). Hide folds them away on this device.
	import type { TimedLyrics } from '#lib/core/ports.ts';
	import { lyricsAround } from '#lib/core/lyrics/around.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { lyrics, time }: { lyrics: TimedLyrics | null; time: number } = $props();

	const KEY = 'songbird.hostLyrics';
	let shown = $state(true);
	$effect(() => {
		try {
			shown = localStorage.getItem(KEY) !== 'hidden';
		} catch {
			// Storage blocked: shown.
		}
	});
	function toggle() {
		shown = !shown;
		try {
			localStorage.setItem(KEY, shown ? 'shown' : 'hidden');
		} catch {
			// Kept for this visit only.
		}
	}

	const around = $derived(lyricsAround(lyrics, time));
</script>

<section class="lyrics" class:folded={!shown} aria-label={m.player_lyrics()}>
	<div class="head">
		<span class="eyebrow">{m.player_lyrics()}</span>
		<button class="btn ghost" aria-expanded={shown} onclick={toggle}>{shown ? m.player_hide_lyrics() : m.player_show_lyrics()}</button>
	</div>
	{#if shown}
		{#if around.lines.length}
			{#each around.lines as line (line.index)}
				<p class={line.when} dir="auto">
					{#if line.when === 'now' && around.waitSeconds !== null}<span class="wait">{m.player_instrumental({ seconds: Math.ceil(around.waitSeconds) })}</span><br />{/if}
					{#each line.words as word, w (w)}<span class:lit={line.when === 'now' && word.progress > 0}>{word.text}</span>{' '}{/each}
				</p>
			{/each}
		{:else}
			<p class="none">{m.player_no_lyrics()}</p>
		{/if}
	{/if}
</section>

<style>
	.lyrics {
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 14px 18px;
		border-radius: var(--radius-card);
		background: var(--surface-2);
		overflow: hidden;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.head .eyebrow {
		color: var(--muted);
	}
	.head .btn {
		color: var(--pink);
	}
	p {
		margin: 0;
		line-height: 1.3;
	}
	.past {
		color: var(--faint);
		font-size: 1.05rem;
	}
	.now {
		font-size: 1.5rem;
		font-weight: 700;
	}
	.now .lit {
		color: var(--pink);
	}
	.later {
		color: var(--muted);
		font-size: 1.1rem;
	}
	.later ~ .later {
		color: var(--faint);
	}
	.wait {
		color: var(--faint);
		font-size: 1rem;
		font-weight: 400;
	}
	.none {
		color: var(--faint);
	}
</style>
