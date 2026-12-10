<script lang="ts">
	// End-of-night recap on a phone, from the approved mockup (Trevor, 2026-12-03).
	import { recapFor, type LibraryView, type Recap } from '#lib/core/songs/library.ts';
	import { sameSinger } from '#lib/core/room/queue.ts';
	import type { Song } from '#lib/core/songs/songs.ts';
	import { Heart } from '#lib/ui/icons.ts';
	import { formatScore, joinNames, shortDate } from '#lib/ui/library-format.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		recap,
		library,
		name,
		onheart,
		onclose
	}: {
		recap: Recap;
		library: LibraryView;
		name: string;
		onheart: (song: Song, on: boolean) => void;
		onclose: () => void;
	} = $props();

	const mine = $derived(recapFor(recap, name));
	const liked = (song: Song) =>
		library.favorites.some((favorite) => favorite.song.id === song.id && favorite.by.some((other) => sameSinger(other, name)));
	const youSang = $derived(mine.songs > 0);

	function line(entry: Recap['sung'][number]): string {
		const who = joinNames(entry.singers);
		if (typeof entry.score === 'number') return m.recap_line({ who, detail: formatScore(entry.score) });
		if (entry.cheers) return m.recap_line({ who, detail: m.library_cheer_count({ count: entry.cheers }) });
		return who;
	}

	const awards = $derived(
		[
			recap.bestScore && { label: m.recap_best_score(), who: joinNames(recap.bestScore.entry.singers), color: 'var(--gold)' },
			recap.mostCheers && { label: m.recap_most_cheers(), who: joinNames(recap.mostCheers.entry.singers), color: 'var(--pink)' },
			recap.mostSongs && { label: m.recap_most_songs(), who: recap.mostSongs.singer, color: 'var(--blue)' }
		].filter((award) => !!award)
	);
</script>

<section class="recap" aria-labelledby="recap-title">
	<div class="hero">
		<span class="eyebrow">{m.recap_wrap({ date: shortDate(recap.startedAt) })}</span>
		<h2 id="recap-title">
			{#if youSang}
				{mine.cheers
					? m.recap_your_night_cheers({ songs: m.library_song_count({ count: mine.songs }), cheers: m.library_cheer_count({ count: mine.cheers }) })
					: m.recap_your_night({ songs: m.library_song_count({ count: mine.songs }) })}
			{:else}
				{m.recap_tonight_totals({ songs: m.library_song_count({ count: recap.songs }), singers: m.library_singer_count({ count: recap.singers.length }) })}
			{/if}
		</h2>
		{#if youSang && mine.best}
			{@const best = mine.best}
			{@const others = best.singers.filter((singer) => !sameSinger(singer, name))}
			{@const text = others.length ? m.recap_best_with({ title: best.song.title, names: joinNames(others) }) : m.recap_best({ title: best.song.title })}
			<p dir="auto">{typeof best.score === 'number' ? m.recap_best_score_suffix({ text, score: formatScore(best.score) }) : text}</p>
		{/if}
	</div>

	{#if awards.length}
		<div class="awards">
			{#each awards as award (award.label)}
				<div>
					<small style:color={award.color}>{award.label}</small>
					<strong>{award.who}</strong>
				</div>
			{/each}
		</div>
	{/if}

	<span class="label">{m.recap_every_song_phone()}</span>
	<ul>
		{#each recap.sung as entry, index (`${entry.at}-${index}`)}
			{@const on = liked(entry.song)}
			<li>
				<div class="text">
					<strong dir="auto">{entry.song.title}</strong>
					<span dir="auto">{line(entry)}</span>
				</div>
				<button
					class="heart"
					class:on
					aria-pressed={on}
					aria-label={on ? m.library_remove_favorite({ title: entry.song.title }) : m.library_add_favorite({ title: entry.song.title })}
					onclick={() => onheart(entry.song, !on)}
				>
					<Heart size={20} fill={on ? 'currentColor' : 'none'} aria-hidden="true" />
				</button>
			</li>
		{/each}
	</ul>
	<button class="btn primary done" onclick={onclose}>{m.recap_done()}</button>
</section>

<style>
	.recap {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.hero {
		padding: 18px;
		border-radius: 18px;
		border: 1px solid var(--border-strong);
		background: linear-gradient(160deg, var(--recap-glow), var(--surface));
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 26px;
		line-height: 1.15;
	}
	.hero p {
		margin: 0;
		color: var(--text-soft);
		font-size: 15px;
	}
	.awards {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(96px, 1fr));
		gap: 8px;
	}
	.awards div {
		padding: 10px;
		border-radius: 12px;
		background: var(--surface);
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.awards small {
		font-size: 12px;
		font-weight: 700;
	}
	.awards strong {
		font-size: 15px;
		overflow-wrap: anywhere;
	}
	.label {
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--muted);
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	li {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 10px;
		border-radius: 12px;
		background: var(--surface);
	}
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.text strong {
		font-size: 15px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.text span {
		font-size: 13px;
		color: var(--muted);
	}
	.heart {
		flex: none;
		width: var(--tap);
		height: var(--tap);
		border: none;
		border-radius: 10px;
		background: transparent;
		color: var(--muted);
		display: grid;
		place-items: center;
	}
	.heart.on {
		color: var(--accent);
	}
	.done {
		min-height: 48px;
		font-size: 16px;
	}
</style>
