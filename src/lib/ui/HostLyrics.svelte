<script lang="ts">
	// The lyrics beside the host's player (approved player mockup, 2026-12-04; Trevor: "should
	// have lyrics here, not just on the screen"). All of the song's lines scroll here and follow
	// the line being sung, with its sung words lit; tap a line to go to it (Trevor, 2026-12-05:
	// "allow scrolling through full lyrics ... you can make it stick to where song is, but should be
	// able to navigate through the lyrics, and click a lyric to go to that part of the song").
	// Scrolling by hand stops the following until Follow the song. Hide folds them away on this device.
	import type { SingersCredit as Credit, TimedLyrics } from '#lib/core/ports.ts';
	import type { LineTag } from './parts-format.ts';
	import PartTag from './PartTag.svelte';
	import SingersCredit from './SingersCredit.svelte';
	import { hostLyrics } from '#lib/core/lyrics/around.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		lyrics,
		time,
		onseek,
		tagsOf
	}: {
		lyrics: TimedLyrics | null;
		time: number;
		onseek: (to: number) => void;
		/** Who sings each line, for duets and groups (approved mockup "Singers on every line", 2026-12-05). */
		tagsOf?: (lines: readonly { index: number; words: number }[]) => ReadonlyMap<number, LineTag>;
	} = $props();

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

	const all = $derived(hostLyrics(lyrics, time));
	const tags = $derived(tagsOf?.(all.lines.map((line) => ({ index: line.index, words: line.words.length }))));
	const credit = $derived<Credit | undefined>(tags?.size ? lyrics?.singersFrom : undefined);
	const nowIndex = $derived(all.lines.find((line) => line.when === 'now')?.index ?? -1);

	let box = $state<HTMLElement | null>(null);
	/** The list keeps the line being sung in view, until the host scrolls it by hand. */
	let follow = $state(true);
	function unfollow() {
		follow = false;
	}
	function center(smooth: boolean) {
		const line = box?.querySelector<HTMLElement>(`[data-line="${nowIndex}"]`);
		if (!box || !line) return;
		box.scrollTo({ top: line.offsetTop - box.clientHeight / 2 + line.offsetHeight / 2, behavior: smooth ? 'smooth' : 'instant' });
	}
	// Scrolling by hand (wheel, finger or keys) stops the following.
	$effect(() => {
		const list = box;
		if (!list) return;
		const events = ['wheel', 'touchmove', 'keydown'] as const;
		for (const name of events) list.addEventListener(name, unfollow, { passive: true });
		return () => events.forEach((name) => list.removeEventListener(name, unfollow));
	});
	$effect(() => {
		void nowIndex;
		if (follow && shown) center(true);
	});
	function go(at: number) {
		onseek(at);
		follow = true;
	}
</script>

<section class="lyrics" class:folded={!shown} aria-label={m.player_lyrics()}>
	<div class="head">
		<span class="eyebrow">{m.player_lyrics()}</span>
		<button class="btn ghost" aria-expanded={shown} onclick={toggle}>{shown ? m.player_hide_lyrics() : m.player_show_lyrics()}</button>
	</div>
	{#if shown}
		{#if all.lines.length}
			<div class="scroll" bind:this={box}>
				{#each all.lines as line (line.index)}
					{@const tag = tags?.get(line.index)}
					<button class="line {line.when}" data-line={line.index} dir="auto" onclick={() => go(line.at)} aria-label={m.player_lyric_go({ line: line.words.map((w) => w.text).join(' ') })}>
						{#if line.when === 'now' && all.waitSeconds !== null}<span class="wait">{m.player_instrumental({ seconds: Math.ceil(all.waitSeconds) })}</span>{/if}
						{#if tag}<PartTag {tag} />{/if}
						<span>{#each line.words as word, w (w)}<span class:lit={line.when === 'now' && word.progress > 0}>{word.text}</span>{' '}{/each}</span>
					</button>
				{/each}
				{#if credit}<SingersCredit {credit} />{/if}
			</div>
			{#if !follow}
				<button class="btn follow" onclick={() => ((follow = true), center(true))}>{m.player_follow_song()}</button>
			{/if}
		{:else}
			<p class="none">{m.player_no_lyrics()}</p>
		{/if}
	{/if}
</section>

<style>
	.lyrics {
		position: relative;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 14px 18px;
		border-radius: var(--radius-card);
		background: var(--surface-2);
		overflow: hidden;
	}
	.lyrics:not(.folded) {
		height: 100%;
		max-height: 30rem;
		box-sizing: border-box;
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
	.scroll {
		flex: 1;
		min-height: 12rem;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 2px;
		margin-inline: -8px;
		padding-block: 4rem;
		mask-image: linear-gradient(transparent, #000 3rem, #000 calc(100% - 3rem), transparent);
		outline: none;
	}
	.line {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		width: 100%;
		padding: 6px 8px;
		border: 0;
		border-radius: var(--radius);
		background: transparent;
		color: var(--muted);
		font: inherit;
		font-size: 1.1rem;
		line-height: 1.3;
		text-align: start;
		cursor: pointer;
	}
	.line:hover,
	.line:focus-visible {
		background: var(--surface-3);
	}
	.past {
		color: var(--faint);
	}
	.now {
		color: var(--text);
		font-size: 1.45rem;
		font-weight: 700;
	}
	.now .lit {
		color: var(--pink);
	}
	.wait {
		color: var(--faint);
		font-size: 1rem;
		font-weight: 400;
	}
	.follow {
		position: absolute;
		bottom: 14px;
		left: 50%;
		translate: -50% 0;
		border-radius: var(--radius-pill);
		box-shadow: 0 8px 24px var(--scrim);
	}
	.none {
		margin: 0;
		color: var(--faint);
	}
</style>
