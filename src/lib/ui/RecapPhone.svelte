<script lang="ts">
	// End-of-night recap on a phone, from the approved mockup (Trevor, 2026-12-03).
	import { recapFor, type LibraryView, type Recap } from '#lib/core/library.ts';
	import { sameSinger } from '#lib/core/queue.ts';
	import type { Song } from '#lib/core/songs.ts';
	import { Heart } from '#lib/ui/icons.ts';
	import { formatScore, joinNames, plural, shortDate } from '#lib/ui/library-format.ts';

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
		if (typeof entry.score === 'number') return `${who} · ${formatScore(entry.score)}`;
		if (entry.cheers) return `${who} · ${plural(entry.cheers, 'cheer')}`;
		return who;
	}

	const awards = $derived(
		[
			recap.bestScore && { label: 'Best score', who: joinNames(recap.bestScore.entry.singers), color: 'var(--gold)' },
			recap.mostCheers && { label: 'Most cheers', who: joinNames(recap.mostCheers.entry.singers), color: 'var(--pink)' },
			recap.mostSongs && { label: 'Most songs', who: recap.mostSongs.singer, color: 'var(--blue)' }
		].filter((award) => !!award)
	);
</script>

<section class="recap" aria-labelledby="recap-title">
	<div class="hero">
		<span class="eyebrow">That's a wrap · {shortDate(recap.startedAt)}</span>
		<h2 id="recap-title">
			{#if youSang}
				Your night: {plural(mine.songs, 'song')}{mine.cheers ? `, ${plural(mine.cheers, 'cheer')}` : ''}
			{:else}
				Tonight: {plural(recap.songs, 'song')}, {plural(recap.singers.length, 'singer')}
			{/if}
		</h2>
		{#if youSang && mine.best}
			<p>
				Best: {mine.best.song.title}{mine.best.singers.length > 1
					? ` with ${joinNames(mine.best.singers.filter((singer) => !sameSinger(singer, name)))}`
					: ''}{typeof mine.best.score === 'number' ? ` · ${formatScore(mine.best.score)}` : ''}
			</p>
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

	<span class="label">Every song tonight · tap a heart to keep one</span>
	<ul>
		{#each recap.sung as entry, index (`${entry.at}-${index}`)}
			{@const on = liked(entry.song)}
			<li>
				<div class="text">
					<strong>{entry.song.title}</strong>
					<span>{line(entry)}</span>
				</div>
				<button
					class="heart"
					class:on
					aria-pressed={on}
					aria-label={on ? `Remove ${entry.song.title} from your favorites` : `Add ${entry.song.title} to your favorites`}
					onclick={() => onheart(entry.song, !on)}
				>
					<Heart size={20} fill={on ? 'currentColor' : 'none'} aria-hidden="true" />
				</button>
			</li>
		{/each}
	</ul>
	<button class="btn primary done" onclick={onclose}>Done</button>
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
		background: linear-gradient(160deg, #3a1a55, var(--surface));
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
