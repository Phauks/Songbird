<script lang="ts">
	// Phone Favorites and Sung before tabs, from the approved mockups (Trevor, 2026-12-03).
	import { favoritesOf, sungBefore, type LibraryView } from '#lib/core/library.ts';
	import { sameSinger } from '#lib/core/queue.ts';
	import type { Song } from '#lib/core/songs.ts';
	import { Heart, Repeat } from '#lib/ui/icons.ts';
	import { joinNames, nightLabel, plural, timeOfDay } from '#lib/ui/library-format.ts';
	import SongArt from '#lib/ui/SongArt.svelte';

	let {
		library,
		tab,
		name,
		now,
		onsing,
		onheart
	}: {
		library: LibraryView | null;
		tab: 'favorites' | 'sung';
		name: string;
		now: number;
		onsing: (song: Song) => void;
		onheart: (song: Song, on: boolean) => void;
	} = $props();

	let onlyMine = $state(false);

	const favorites = $derived(library ? (onlyMine ? favoritesOf(library, name) : library.favorites) : []);
	const sung = $derived(library ? sungBefore(library, onlyMine ? name : undefined) : []);
	/** Sung songs grouped by night, newest night first. */
	const nights = $derived.by(() => {
		const groups: { id: string; label: string; items: typeof sung }[] = [];
		for (const item of sung) {
			const last = groups[groups.length - 1];
			if (last?.id === item.night.id) last.items.push(item);
			else groups.push({ id: item.night.id, label: nightLabel(item.night, now), items: [item] });
		}
		return groups;
	});

	function addedBy(by: string[]): string {
		const [first, ...others] = by;
		const who = sameSinger(first, name) ? 'you' : first;
		if (!others.length) return `Added by ${who}`;
		const also = others.map((other) => (sameSinger(other, name) ? 'you' : other));
		return `Added by ${who} · ${joinNames(also)} ${also.length === 1 && also[0] !== 'you' ? 'likes' : 'like'} it too`;
	}

	function whoSang(singers: string[]): string {
		const names = joinNames(singers.map((singer) => (sameSinger(singer, name) ? 'you' : singer)));
		return `${names.charAt(0).toUpperCase()}${names.slice(1)} sang it`;
	}

	const likedByMe = (by: string[]) => by.some((other) => sameSinger(other, name));
</script>

<div class="chips" role="group" aria-label="Whose songs">
	<button class="chip" class:selected={!onlyMine} aria-pressed={!onlyMine} onclick={() => (onlyMine = false)}>Everyone</button>
	<button class="chip" class:selected={onlyMine} aria-pressed={onlyMine} onclick={() => (onlyMine = true)}>Mine</button>
	{#if tab === 'favorites' && library}
		<span class="count">{plural(favorites.length, 'song')}</span>
	{/if}
</div>

{#if !library}
	<p class="empty" role="status">Loading…</p>
{:else if tab === 'favorites'}
	<ul class="songs">
		{#each favorites as favorite (favorite.song.id)}
			{@const mine = likedByMe(favorite.by)}
			<li>
				<SongArt song={favorite.song} size={52} radius={8} />
				<div class="text">
					<strong>{favorite.song.title}</strong>
					<span>{favorite.song.artist}</span>
					<small>{addedBy(favorite.by)}{#if favorite.ready}<em>{' · Ready'}</em>{/if}</small>
				</div>
				<button
					class="heart"
					class:on={mine}
					aria-pressed={mine}
					aria-label={mine ? `Remove ${favorite.song.title} from your favorites` : `Add ${favorite.song.title} to your favorites`}
					onclick={() => onheart(favorite.song, !mine)}
				>
					<Heart size={22} fill={mine ? 'currentColor' : 'none'} aria-hidden="true" />
				</button>
				<button class="btn primary" onclick={() => onsing(favorite.song)} aria-label="Sing {favorite.song.title}">Sing</button>
			</li>
		{:else}
			<li class="empty">
				{onlyMine ? 'Tap the heart on any song to keep it here.' : 'No favorites yet. Tap the heart on any song to add it.'}
			</li>
		{/each}
	</ul>
{:else}
	{#each nights as night (night.id)}
		<section class="night" aria-label={night.label}>
			<span class="eyebrow">{night.label}</span>
			<ul class="songs">
				{#each night.items as { entry }, index (`${entry.at}-${index}`)}
					<li>
						<SongArt song={entry.song} size={48} radius={8} />
						<div class="text">
							<strong>{entry.song.title}</strong>
							<span>{entry.song.artist}</span>
							<small>{whoSang(entry.singers)}{night.label === 'Tonight' ? ` · ${timeOfDay(entry.at)}` : ''}</small>
						</div>
						<button class="btn again" onclick={() => onsing(entry.song)} aria-label="Sing {entry.song.title} again">
							<Repeat size={16} aria-hidden="true" />Sing again
						</button>
					</li>
				{/each}
			</ul>
		</section>
	{:else}
		<p class="empty">{onlyMine ? "Songs you sing show up here." : 'Songs show up here once someone has sung them.'}</p>
	{/each}
{/if}

<style>
	.chips {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	.chips .chip {
		min-height: var(--tap);
	}
	.count {
		margin-left: auto;
		font-size: 13px;
		color: var(--faint);
	}
	.songs {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.songs li {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px;
		border-radius: 14px;
		background: var(--surface);
	}
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.text strong,
	.text span {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.text strong {
		font-size: 16px;
	}
	.text span {
		font-size: 14px;
		color: var(--text-soft);
	}
	.text small {
		font-size: 12px;
		color: var(--muted);
	}
	.text em {
		font-style: normal;
		color: #7bffb0;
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
	.again {
		flex: none;
		font-size: 14px;
		font-weight: 700;
		padding: 0 12px;
	}
	.night {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.empty {
		color: var(--muted);
		margin: 8px 0;
	}
	.songs li.empty {
		background: none;
		padding: 0;
	}
</style>
