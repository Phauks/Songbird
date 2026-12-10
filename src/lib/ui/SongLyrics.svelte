<script lang="ts">
	// A song's lyrics on its page, prepared or not (approved mockup, Trevor 2026-12-05: "while on a
	// song page, you should be able to see the lyrics";
	// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-lyrics-artists). From LRCLIB through the
	// relay (relay/src/song-lyrics.ts). While Full song plays, the line being sung lights up and the
	// box follows it. Wide screens show a box that scrolls; narrow ones the first lines, then Show
	// all lyrics. Nothing shows when LRCLIB has none.
	import type { Song } from '#lib/core/songs/songs.ts';
	import { lineAt, type SongLyrics } from '#lib/core/songs/song-lyrics.ts';
	import { loadLyrics } from '#lib/client/browse.svelte.ts';
	import { fullSongs } from '#lib/client/full-song.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';

	let { song }: { song: Song } = $props();

	const titleId = $props.id();
	/** undefined while loading, null when there are none (or they could not be asked). */
	let lyrics = $state<SongLyrics | null | undefined>(undefined);
	let open = $state(false);
	let box = $state<HTMLElement | null>(null);

	$effect(() => {
		const { title, artist, album, duration } = song;
		let current = true;
		lyrics = undefined;
		open = false;
		void loadLyrics({ title, artist, album, duration }).then((found) => {
			if (current) lyrics = found ?? null;
		});
		return () => {
			current = false;
		};
	});

	/** What LRCLIB has for the song, beside the title (Trevor, 2026-12-09: "show synced, word synced or other status"). */
	const SYNC = { words: m.lyrics_sync_words, lines: m.lyrics_sync_lines, plain: m.lyrics_sync_plain };

	const following = $derived(!!lyrics?.timed && fullSongs.open === song.id && fullSongs.time !== null);
	const now = $derived(following && lyrics ? lineAt(lyrics, fullSongs.time ?? 0) : -1);

	// The box keeps the line being sung a third of the way down.
	$effect(() => {
		const line = now >= 0 ? box?.querySelector<HTMLElement>(`[data-line="${now}"]`) : null;
		if (line && box) box.scrollTo({ top: Math.max(0, line.offsetTop - box.clientHeight / 3), behavior: 'smooth' });
	});
</script>

{#if lyrics === undefined}
	<!-- Holds the place while LRCLIB answers, so nothing moves when the words arrive. -->
	<section class="lyrics" aria-hidden="true">
		<h2>{m.browse_lyrics()}</h2>
		<div class="box">
			{#each [70, 55, 62, 48, 0, 66, 58, 72, 50] as width, index (index)}
				{#if width}<span class="skel line" style:width="{width}%"></span>{:else}<span class="gap"></span>{/if}
			{/each}
		</div>
	</section>
{:else if lyrics}
	<section class="lyrics" aria-labelledby={titleId}>
		<div class="head">
			<h2 id={titleId}>{m.browse_lyrics()}</h2>
			<span class="sync">{SYNC[lyrics.sync]()}</span>
		</div>
		<div class="box" class:open bind:this={box} dir="auto">
			{#each lyrics.lines as line, index (index)}
				{#if line.text}
					<p data-line={index} class:now={index === now} class:past={following && index < now}>{line.text}</p>
				{:else}
					<span class="gap"></span>
				{/if}
			{/each}
		</div>
		<div class="foot">
			<span class="credit"
				><ParaglideMessage message={m.browse_lyrics_credit} inputs={{}}
					>{#snippet link({ children })}<a href="https://lrclib.net/" target="_blank" rel="noopener noreferrer">{@render children?.()}</a>{/snippet}</ParaglideMessage
				></span
			>
			{#if !open}<button class="btn all" onclick={() => (open = true)}>{m.browse_lyrics_all()}</button>{/if}
		</div>
	</section>
{/if}

<style>
	.lyrics {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		min-width: 0;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.25rem;
	}
	.head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.sync {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.box {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		max-height: 24rem;
		overflow-y: auto;
		padding: 0.9rem 1.1rem;
		border-radius: var(--radius-card);
		background: var(--surface);
		border: 1px solid var(--border);
		line-height: 1.4;
	}
	p {
		margin: 0;
		overflow-wrap: anywhere;
		transition: color 0.2s;
	}
	.past {
		color: var(--muted);
	}
	.now {
		color: var(--pink);
		font-weight: 700;
	}
	.gap {
		height: 0.6rem;
		flex: none;
	}
	.skel.line {
		flex: none;
		height: 1rem;
		margin-block: 0.2rem;
	}
	.foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.credit {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.credit a {
		color: var(--pink);
	}
	/* Wide screens scroll inside the box, so Show all lyrics is not needed there. */
	.all {
		display: none;
	}
	/* Narrow screens: the first lines, faded, then Show all lyrics (phone mockup). */
	@media (max-width: 900px) {
		.box:not(.open) {
			max-height: 15rem;
			overflow: hidden;
			mask-image: linear-gradient(to bottom, black 70%, transparent);
		}
		.box.open {
			max-height: none;
		}
		.all {
			display: inline-flex;
		}
	}
</style>
