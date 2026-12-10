<script lang="ts">
	// A list Discover opens: an editor playlist, a genre's chart or a country's chart (approved
	// Discover mockup, Trevor 2026-12-05: https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-discover).
	// Its songs show like an album's, with + (a check while queued) and Add one at random. A chart
	// opens here from Show all instead of growing in place (Trevor, 2026-12-05: "either allow
	// incremental expansion, or open elsewhere").
	import type { ListKind, SongList } from '#lib/core/songs/discover.ts';
	import { byDeezerEditors, deezerPlaylistUrl, randomSong } from '#lib/core/songs/discover.ts';
	import { loadList } from '#lib/client/discover.svelte.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import SongRow from '#lib/ui/SongRow.svelte';
	import { Globe } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';

	let { kind, id, actions }: { kind: ListKind; id: string; actions: SongActions } = $props();

	let list = $state<SongList | null | undefined>(undefined);
	let retry = $state(0);
	let root = $state<HTMLElement | null>(null);

	$effect(() => {
		void retry;
		const [k, i] = [kind, id];
		let current = true;
		list = undefined;
		root?.scrollIntoView({ block: 'start' });
		void loadList(k, i).then((found) => {
			if (current) list = found;
		});
		return () => {
			current = false;
		};
	});

	const eyebrow = $derived(kind === 'playlist' ? m.browse_kind_playlist() : kind === 'genre' ? m.browse_kind_genre() : m.browse_kind_chart());

	/** A playlist's own page on Deezer (Trevor, 2026-12-09: link out to source pages); Deezer's front page for a chart or genre. */
	const source = $derived((kind === 'playlist' ? deezerPlaylistUrl(id) : null) ?? 'https://www.deezer.com/');

	function addRandom(songs: SongList['songs']) {
		const song = randomSong(songs, (s) => actions.queued(s), Math.random);
		if (song) actions.add(song);
	}
</script>

<div class="songlist" bind:this={root}>
	{#if list === null}
		<div class="problem" role="status">
			<span>{m.browse_missing()}</span>
			<button class="btn" onclick={() => retry++}>{m.common_try_again()}</button>
		</div>
	{:else if list === undefined}
		<!-- Loading: the page's own shape at its real size (approved "Loading and Back" mockup). -->
		<p class="visually-hidden" role="status">{m.browse_loading()}</p>
		<header class="hero" aria-hidden="true">
			<span class="pic skel"></span>
			<div class="titles">
				<span class="eyebrow">{eyebrow}</span>
				<span class="skel line h1-skel"></span>
				<span class="skel line" style:width="40%"></span>
				<div class="actions"><span class="btn primary skelbtn">&nbsp;</span></div>
			</div>
		</header>
		<div class="rows">{#each { length: 10 } as _, index (index)}<SongRow number={index + 1} />{/each}</div>
	{:else}
		<header class="hero">
			<span class="pic" style:--a={list.colors[0]} style:--b={list.colors[1]}>
				{#if list.picture}<img src={list.picture} alt="" referrerpolicy="no-referrer" />{:else if kind === 'chart' && list.id === 'world'}<span class="world"
						><Globe size={96} aria-hidden="true" /></span
					>{/if}
			</span>
			<div class="titles">
				<span class="eyebrow">{eyebrow}</span>
				<h1 dir="auto">{list.title}</h1>
				<p class="line">
					<span class="count">{m.browse_song_count({ count: list.songs.length })}</span>
					{#if kind === 'playlist' && list.by && !byDeezerEditors(list)}
						<!-- A listener's playlist found in search names its maker. -->
						<ParaglideMessage message={m.discover_maker_credit} inputs={{ name: list.by }}
							>{#snippet link({ children })}<a href={source} target="_blank" rel="noopener noreferrer">{@render children?.()}</a>{/snippet}</ParaglideMessage
						>
					{:else if kind === 'playlist'}
						<ParaglideMessage message={m.discover_editors_credit} inputs={{}}
							>{#snippet link({ children })}<a href={source} target="_blank" rel="noopener noreferrer">{@render children?.()}</a>{/snippet}</ParaglideMessage
						>
					{:else}
						<ParaglideMessage message={m.chart_credit} inputs={{}}
							>{#snippet link({ children })}<a href="https://www.deezer.com/" target="_blank" rel="noopener noreferrer">{@render children?.()}</a>{/snippet}</ParaglideMessage
						>
					{/if}
				</p>
				{#if list.description}<p class="about" dir="auto">{list.description}</p>{/if}
				{#if list.songs.length}
					<div class="actions">
						<button class="btn primary" onclick={() => list && addRandom(list.songs)}>{m.discover_add_random()}</button>
					</div>
				{/if}
			</div>
		</header>
		<ol class="rows">
			{#each list.songs as song, index (song.id)}
				<li><SongRow {song} {actions} number={index + 1} /></li>
			{/each}
		</ol>
	{/if}
</div>

<style>
	.songlist {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		scroll-margin-top: 6rem;
	}
	.problem {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		color: var(--muted);
	}
	.hero {
		display: flex;
		align-items: flex-end;
		gap: 1.5rem;
	}
	.pic {
		flex: none;
		width: 200px;
		height: 200px;
		overflow: hidden;
		border-radius: var(--radius-card);
		background: linear-gradient(135deg, var(--a), var(--b));
	}
	.pic img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	/* The world chart's picture: a globe (Trevor, 2026-12-05: "worldwide should use a globe"). */
	.world {
		display: grid;
		place-items: center;
		width: 100%;
		height: 100%;
		color: var(--text);
	}
	.world :global(svg) {
		width: 48%;
		height: 48%;
	}
	.titles {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.eyebrow {
		color: var(--text-soft);
		font-size: var(--text-small);
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.08em;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: clamp(1.75rem, 4vw, 2.75rem);
		line-height: 1.1;
		overflow-wrap: anywhere;
	}
	.h1-skel {
		width: 70%;
		height: clamp(1.75rem, 4vw, 2.75rem);
		border-radius: 0.6rem;
	}
	.line {
		margin: 0;
		color: var(--muted);
		line-height: 1.5;
	}
	.count {
		margin-inline-end: 0.75rem;
		color: var(--text-soft);
		font-weight: 700;
	}
	.line a {
		color: var(--pink);
	}
	.about {
		margin: 0.25rem 0 0;
		max-width: 60ch;
		color: var(--muted);
		overflow-wrap: anywhere;
	}
	.actions {
		display: flex;
		gap: 0.5rem;
		margin-top: 0.4rem;
	}
	.skelbtn {
		width: 11rem;
		opacity: 0.35;
		pointer-events: none;
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	/* Narrow screens: the picture beside the title, smaller, and the button across the row. */
	@media (max-width: 640px) {
		.hero {
			align-items: center;
			gap: 0.9rem;
		}
		.pic {
			width: 96px;
			height: 96px;
		}
		.actions > .btn {
			flex: 1;
			justify-content: center;
		}
		.hero {
			flex-wrap: wrap;
		}
		.actions {
			flex-basis: 100%;
		}
	}
</style>
