<script lang="ts">
	// The lyrics card in Mixer, beside the player (approved player mockup, 2026-12-04; Trevor: "should
	// have lyrics here, not just on the screen"). All of the song's lines scroll here and follow
	// the line being sung, with its sung words lit; tap a line to go to it (Trevor, 2026-12-05:
	// "allow scrolling through full lyrics ... you can make it stick to where song is, but should be
	// able to navigate through the lyrics, and click a lyric to go to that part of the song").
	// Scrolling by hand stops the following until Follow the song, which sits in the card's header so
	// it never covers a line (Trevor, 2027-01-02). Always shown (Trevor, 2026-12-05:
	// "remove hide lyrics option"). Lines before and after the current one share one look, like the
	// Soundstage's (Trevor's pick, 2026-12-05).
	import type { SingersCredit as Credit, TimedLyrics } from '#lib/core/ports.ts';
	import type { LineTag } from './parts-format.ts';
	import PartTag from './PartTag.svelte';
	import SingersCredit from './SingersCredit.svelte';
	import { hostLyrics, type HostLyricLine } from '#lib/core/lyrics/around.ts';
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

	const all = $derived(hostLyrics(lyrics, time));
	const tags = $derived(tagsOf?.(all.lines.map((line) => ({ index: line.index, words: line.words.length }))));
	const credit = $derived<Credit | undefined>(tags?.size ? lyrics?.singersFrom : undefined);
	/** Lines sung at the same time, grouped so they show as one row. */
	const groups = $derived(
		all.lines.reduce<HostLyricLine[][]>((out, line) => {
			if (line.together && out.length) out[out.length - 1].push(line);
			else out.push([line]);
			return out;
		}, [])
	);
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
		if (follow) center(true);
	});
	function go(at: number) {
		onseek(at);
		follow = true;
	}
</script>

<section class="lyrics" aria-label={m.player_lyrics()}>
	<div class="head">
		<span class="eyebrow">{m.player_lyrics()}</span>
		{#if all.lines.length && !follow}
			<button class="btn" onclick={() => ((follow = true), center(true))}>{m.player_follow_song()}</button>
		{/if}
	</div>
	{#if all.lines.length}
		<div class="scroll" bind:this={box}>
			{#snippet row(line: HostLyricLine)}
				{@const tag = tags?.get(line.index)}
				<button class="line {line.when}" data-line={line.index} dir="auto" onclick={() => go(line.at)} aria-label={m.player_lyric_go({ line: line.words.map((w) => w.text).join(' ') })}>
					{#if line.when === 'now' && all.waitSeconds !== null}<span class="wait">{m.player_instrumental({ seconds: Math.ceil(all.waitSeconds) })}</span>{/if}
					{#if tag}<PartTag {tag} />{/if}
					<span>{#each line.words as word, w (w)}<span class:lit={line.when === 'now' && word.progress > 0}>{word.text}</span>{' '}{/each}</span>
				</button>
			{/snippet}
			{#each groups as group (group[0].index)}
				{#if group.length > 1}
					<!-- Lines sung at the same time by different singers share one row (approved mockup "Two singers at once", 2026-12-06). -->
					<div class="together" class:current={group.some((line) => line.when === 'now')}>
						{#each group as line (line.index)}{@render row(line)}{/each}
					</div>
				{:else}
					{@render row(group[0])}
				{/if}
			{/each}
			{#if credit}<SingersCredit {credit} />{/if}
		</div>
	{:else}
		<p class="none">{m.player_no_lyrics()}</p>
	{/if}
</section>

<style>
	.lyrics {
		position: relative;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 6px 18px 14px;
		border-radius: var(--radius-card);
		background: var(--surface);
		border: 1px solid var(--border);
		overflow: hidden;
		height: 100%;
		box-sizing: border-box;
	}
	/* Always as tall as its button, so the lines stay put when Follow the song comes and goes. */
	.head {
		flex: none;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		min-height: var(--tap);
	}
	.eyebrow {
		color: var(--muted);
	}
	.scroll {
		flex: 1;
		/* Never taller than its card, so the line being sung stays in view on a short screen. */
		min-height: 0;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 2px;
		margin-inline: -8px;
		padding-block: 4rem;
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
		color: var(--text-soft);
		font: inherit;
		font-size: 1rem;
		line-height: 1.3;
		text-align: start;
		cursor: pointer;
	}
	.line:hover,
	.line:focus-visible {
		background: var(--surface-3);
	}
	/* Lines before and after the one being sung look the same, as on the Soundstage
	   (LyricsView.svelte: one colour, 0.6 of the current line's size); Trevor picked this 2026-12-05. */
	.now {
		color: var(--text);
		font-size: 1.65rem;
		font-weight: 700;
	}
	.now .lit {
		color: var(--pink);
	}
	.together {
		display: flex;
		flex-direction: column;
		border-inline-start: 3px solid var(--border-strong);
		border-radius: var(--radius);
	}
	.together.current {
		background: var(--surface-3);
		border-inline-start-color: var(--pink);
	}
	.together .now {
		font-size: 1.3rem;
	}
	.wait {
		color: var(--faint);
		font-size: 1rem;
		font-weight: 400;
	}
	.none {
		margin: 0;
		color: var(--faint);
	}
</style>
