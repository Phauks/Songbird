<script lang="ts">
	// "About this song" on phones, from the approved song facts mockup (2026-12-03): every fact
	// for the song playing, with links to the sources and their licenses, since nobody can tap
	// the TV.
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import { visibleFacts } from '#lib/core/songs/facts.ts';
	import type { QueueEntry } from '#lib/core/room/queue.ts';
	import { factKindWords, factText, singerNames } from '#lib/client/words.ts';
	import type { SongFacts } from '#lib/client/facts.svelte.ts';
	import SongArt from './SongArt.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let {
		entry,
		facts,
		hidden,
		onclose
	}: { entry: QueueEntry; facts: SongFacts; hidden: readonly string[]; onclose: () => void } = $props();

	const list = $derived(visibleFacts(facts.facts, hidden));
	const reworded = $derived(list.some((fact) => fact.reworded));
	const licensed = $derived([...new Set(list.flatMap((fact) => (fact.license ? [m.about_license({ source: fact.sourceName, license: fact.license })] : [])))]);
</script>

<section class="about" aria-labelledby="about-title">
	<header>
		<button class="btn ghost icon" aria-label={m.about_back()} onclick={onclose}><ChevronLeft size={20} aria-hidden="true" /></button>
		<h1 id="about-title">{m.about_title()}</h1>
	</header>

	<div class="now">
		<SongArt song={entry.song} size={64} radius={12} />
		<div>
			<span class="eyebrow">{m.about_now_playing()}</span>
			<strong dir="auto">{entry.song.title}</strong>
			<span dir="auto">{m.about_singing({ artist: entry.song.artist, singers: singerNames(entry) })}</span>
		</div>
	</div>

	<ul>
		{#each list as fact (fact.id)}
			<li>
				<span class="kind">{factKindWords(fact.kind)}</span>
				<p>{factText(fact)}</p>
				<a href={fact.sourceUrl} target="_blank" rel="noopener noreferrer">
					{fact.sourceName}<ExternalLink size={13} aria-hidden="true" /><span class="visually-hidden">{m.about_opens_new_tab()}</span>
				</a>
			</li>
		{:else}
			<li class="empty">{facts.loading ? m.about_looking_up() : m.about_no_facts()}</li>
		{/each}
	</ul>

	{#if list.length}
		<footer>
			{#if reworded}<span>{m.about_reworded()}</span>{/if}
			{#each licensed as line (line)}<span>{line}</span>{/each}
			<span>{m.about_cc0()}</span>
		</footer>
	{/if}
</section>

<style>
	.about {
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 0 18px 24px;
	}
	header {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 20px;
	}
	.now {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 14px;
		border-radius: 16px;
		background: var(--hero);
		border: 1px solid var(--border-strong);
	}
	.now div {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.now strong {
		font-size: 18px;
	}
	.now span:last-child {
		font-size: 14px;
		color: var(--muted);
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	li {
		padding: 12px 14px;
		border-radius: 14px;
		background: var(--surface);
		border: 1px solid var(--border);
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	li.empty {
		color: var(--muted);
	}
	.kind {
		text-transform: uppercase;
		font-size: 12px;
		letter-spacing: 0.14em;
		color: var(--gold);
		font-weight: 700;
	}
	p {
		margin: 0;
		font-size: 15px;
		line-height: 1.35;
	}
	a {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-height: 32px;
		font-size: 13px;
		color: var(--pink);
	}
	footer {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 12.5px;
		color: var(--muted);
	}
</style>
