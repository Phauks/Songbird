<script lang="ts">
	// Phone Favorites and Sung before tabs, from the approved mockups (Trevor, 2026-12-03).
	import { favoritesOf, sungBefore, type LibraryView } from '#lib/core/songs/library.ts';
	import { sameSinger } from '#lib/core/room/queue.ts';
	import type { Song } from '#lib/core/songs/songs.ts';
	import { Heart, Repeat } from '#lib/ui/icons.ts';
	import AddButton from '#lib/ui/AddButton.svelte';
	import { isTonight, joinNames, nightLabel, timeOfDay } from '#lib/ui/library-format.ts';
	import { m } from '#lib/paraglide/messages.js';
	import SongArt from '#lib/ui/SongArt.svelte';

	let {
		library,
		tab,
		name,
		now,
		onsing,
		onheart,
		queued,
		onremove
	}: {
		library: LibraryView | null;
		tab: 'favorites' | 'sung';
		name: string;
		now: number;
		onsing: (song: Song) => void;
		onheart: (song: Song, on: boolean) => void;
		/** In the queue for this person: its + shows a check (AddButton). */
		queued: (song: Song) => boolean;
		/** Takes a song this device added back out of the queue; undefined when it added none. */
		onremove?: (song: Song) => (() => void) | undefined;
	} = $props();

	let onlyMine = $state(false);

	const favorites = $derived(library ? (onlyMine ? favoritesOf(library, name) : library.favorites) : []);
	const sung = $derived(library ? sungBefore(library, onlyMine ? name : undefined) : []);
	/** Sung songs grouped by night, newest night first. */
	const nights = $derived.by(() => {
		const groups: { id: string; label: string; tonight: boolean; items: typeof sung }[] = [];
		for (const item of sung) {
			const last = groups[groups.length - 1];
			if (last?.id === item.night.id) last.items.push(item);
			else groups.push({ id: item.night.id, label: nightLabel(item.night, now), tonight: isTonight(item.night, now), items: [item] });
		}
		return groups;
	});

	function addedBy(by: string[]): string {
		const [first, ...others] = by;
		const added = sameSinger(first, name) ? m.library_added_by_you() : m.library_added_by({ name: first });
		if (!others.length) return added;
		const also = others.map((other) => (sameSinger(other, name) ? m.library_you() : other));
		const liked =
			also.length === 1 && !sameSinger(others[0], name) ? m.library_likes_too({ name: also[0] }) : m.library_like_too({ names: joinNames(also) });
		return m.library_added_and_liked({ added, liked });
	}

	function whoSang(singers: string[]): string {
		const others = singers.filter((singer) => !sameSinger(singer, name));
		if (others.length === singers.length) return m.library_they_sang({ names: joinNames(singers) });
		return others.length ? m.library_you_and_others_sang({ names: joinNames(others) }) : m.library_you_sang();
	}

	const likedByMe = (by: string[]) => by.some((other) => sameSinger(other, name));
</script>

<div class="chips" role="group" aria-label={m.library_whose()}>
	<button class="chip" class:selected={!onlyMine} aria-pressed={!onlyMine} onclick={() => (onlyMine = false)}>{m.library_everyone()}</button>
	<button class="chip" class:selected={onlyMine} aria-pressed={onlyMine} onclick={() => (onlyMine = true)}>{m.library_mine()}</button>
	{#if tab === 'favorites' && library}
		<span class="count">{m.library_song_count({ count: favorites.length })}</span>
	{/if}
</div>

{#if !library}
	<p class="empty" role="status">{m.library_loading()}</p>
{:else if tab === 'favorites'}
	<ul class="songs">
		{#each favorites as favorite (favorite.song.id)}
			{@const mine = likedByMe(favorite.by)}
			<li>
				<SongArt song={favorite.song} size={52} radius={8} />
				<div class="text">
					<strong dir="auto">{favorite.song.title}</strong>
					<span dir="auto">{favorite.song.artist}</span>
					<small>{addedBy(favorite.by)}{#if favorite.ready}<em>{m.library_ready_suffix()}</em>{/if}</small>
				</div>
				<button
					class="heart"
					class:on={mine}
					aria-pressed={mine}
					aria-label={mine ? m.library_remove_favorite({ title: favorite.song.title }) : m.library_add_favorite({ title: favorite.song.title })}
					onclick={() => onheart(favorite.song, !mine)}
				>
					<Heart size={22} fill={mine ? 'currentColor' : 'none'} aria-hidden="true" />
				</button>
				<AddButton song={favorite.song} queued={queued(favorite.song)} onadd={() => onsing(favorite.song)} onremove={onremove?.(favorite.song)} />
			</li>
		{:else}
			<li class="empty">
				{onlyMine ? m.library_mine_empty_favorites() : m.library_no_favorites()}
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
							<strong dir="auto">{entry.song.title}</strong>
							<span dir="auto">{entry.song.artist}</span>
							<small>{night.tonight ? m.library_who_and_time({ who: whoSang(entry.singers), time: timeOfDay(entry.at) }) : whoSang(entry.singers)}</small>
						</div>
						<button class="btn again" onclick={() => onsing(entry.song)} aria-label={m.library_sing_again_label({ title: entry.song.title })}>
							<Repeat size={16} aria-hidden="true" />{m.library_sing_again()}
						</button>
					</li>
				{/each}
			</ul>
		</section>
	{:else}
		<p class="empty">{onlyMine ? m.library_mine_empty_sung() : m.library_no_sung()}</p>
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
		color: var(--good);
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
