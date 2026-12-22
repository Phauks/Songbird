<script lang="ts">
	// End-of-night recap on the TV, from the approved mockup (Trevor, 2026-12-03).
	import type { Recap } from '#lib/core/songs/library.ts';
	import { Flame, ListMusic, Trophy } from '#lib/ui/icons.ts';
	import { formatScore, joinNames } from '#lib/ui/library-format.ts';
	import { regionalLanguage } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { recap }: { recap: Recap } = $props();

	/** As many songs as fit in two columns; the rest are on everyone's phone. */
	const SHOWN = 12;
	const list = $derived(recap.sung.length > SHOWN ? recap.sung.slice(0, SHOWN - 1) : recap.sung);
	const hidden = $derived(recap.sung.length - list.length);
	const day = $derived(new Date(recap.startedAt).toLocaleDateString(regionalLanguage(), { weekday: 'long', day: 'numeric', month: 'long' }));

	const awards = $derived(
		[
			recap.bestScore && {
				label: m.recap_best_score(),
				icon: Trophy,
				color: 'var(--gold)',
				who: m.recap_line({ who: joinNames(recap.bestScore.entry.singers), detail: formatScore(recap.bestScore.score) }),
				what: m.recap_song_by({ title: recap.bestScore.entry.song.title, artist: recap.bestScore.entry.song.artist })
			},
			recap.mostCheers && {
				label: m.recap_most_cheers(),
				icon: Flame,
				color: 'var(--pink)',
				who: joinNames(recap.mostCheers.entry.singers),
				what: m.recap_title_detail({ title: recap.mostCheers.entry.song.title, detail: m.library_cheer_count({ count: recap.mostCheers.cheers }) })
			},
			recap.mostSongs && {
				label: m.recap_most_songs(),
				icon: ListMusic,
				color: 'var(--blue)',
				who: recap.mostSongs.singer,
				what: recap.mostSongs.duets
					? m.recap_songs_with_duets({ songs: m.library_song_count({ count: recap.mostSongs.songs }), duets: recap.mostSongs.duets })
					: m.library_song_count({ count: recap.mostSongs.songs })
			}
		].filter((award) => !!award)
	);
</script>

<section class="recap" aria-labelledby="recap-title">
	<div class="top">
		<div class="title">
			<span class="label">{m.recap_wrap({ date: day })}</span>
			<h1 id="recap-title">{m.recap_title_stage()}</h1>
		</div>
		<div class="stats">
			<div><strong>{recap.songs}</strong><span>{m.recap_stat_songs({ count: recap.songs })}</span></div>
			<div><strong>{recap.singers.length}</strong><span>{m.recap_stat_singers({ count: recap.singers.length })}</span></div>
			<div><strong>{recap.cheers}</strong><span>{m.recap_stat_cheers({ count: recap.cheers })}</span></div>
		</div>
	</div>

	{#if awards.length}
		<div class="awards" style:grid-template-columns="repeat({awards.length}, minmax(0, 1fr))">
			{#each awards as award (award.label)}
				<article>
					<span class="alabel" style:color={award.color}><award.icon size={22} aria-hidden="true" />{award.label}</span>
					<strong>{award.who}</strong>
					<span>{award.what}</span>
				</article>
			{/each}
		</div>
	{/if}

	<div class="songs">
		<span class="label soft">{m.recap_every_song_stage()}</span>
		<ol>
			{#each list as entry, index (`${entry.at}-${index}`)}
				<li>
					<span class="n">{index + 1}</span>
					<span class="what" dir="auto"><strong>{entry.song.title}</strong> <span>{joinNames(entry.singers)}</span></span>
					{#if typeof entry.score === 'number'}<span class="score">{formatScore(entry.score)}</span>{/if}
				</li>
			{/each}
			{#if hidden}
				<li class="more"><span class="n"></span><span class="what">{m.recap_more_on_phones({ count: hidden })}</span></li>
			{/if}
		</ol>
	</div>
</section>

<style>
	.recap {
		flex: 1;
		container-type: inline-size;
		display: flex;
		flex-direction: column;
		gap: 26px;
		min-height: 0;
	}
	.top {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 24px;
	}
	.title {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.label {
		color: var(--pink);
		font-size: 16px;
		font-weight: 700;
		letter-spacing: 0.16em;
		text-transform: uppercase;
	}
	.label.soft {
		color: var(--muted);
		letter-spacing: 0.12em;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 56px;
		line-height: 1;
	}
	.stats {
		display: flex;
		gap: 28px;
	}
	.stats div {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
	}
	.stats strong {
		font-family: var(--font-display);
		font-size: 44px;
		line-height: 1;
	}
	.stats span {
		color: var(--muted);
		font-size: 16px;
	}
	.awards {
		display: grid;
		gap: 20px;
	}
	.awards article {
		padding: 20px;
		border-radius: 20px;
		border: 1px solid var(--border-strong);
		background: rgba(36, 23, 57, 0.85);
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
	}
	.alabel {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 15px;
		font-weight: 700;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}
	.awards strong {
		font-family: var(--font-display);
		font-size: 30px;
	}
	.awards span:last-child {
		color: var(--text-soft);
		font-size: 18px;
	}
	.songs {
		display: flex;
		flex-direction: column;
		gap: 10px;
		min-height: 0;
	}
	ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		grid-auto-flow: column;
		grid-template-rows: repeat(6, auto);
		column-gap: 32px;
		row-gap: 8px;
	}
	li {
		display: flex;
		align-items: center;
		gap: 14px;
		font-size: 19px;
		min-width: 0;
	}
	.n {
		width: 28px;
		flex: none;
		text-align: right;
		color: var(--faint);
	}
	.what {
		flex: 1;
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.what span {
		color: var(--muted);
	}
	.score {
		flex: none;
		color: var(--gold);
		font-family: var(--font-display);
		font-weight: 700;
	}
	.more .what {
		color: var(--muted);
	}
	/* An upright screen: one column, so song names are not cut short (container queries:
	   https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_containment/Container_queries). */
	@container (max-width: 960px) {
		ol {
			grid-template-columns: minmax(0, 1fr);
			grid-auto-flow: row;
			grid-template-rows: none;
		}
	}
</style>
