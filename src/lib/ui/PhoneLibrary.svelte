<script lang="ts">
	// A guest's Liked songs and Sung before tabs, from the approved mockups (Trevor, 2026-12-03).
	// Liked songs are this device's own (Trevor, 2026-12-05: a guest's heart saves on their own
	// device, never the host's), so that tab has no Everyone or Mine choice and no "added by" line.
	import { sungBefore, type LibraryView } from '#lib/core/songs/library.ts';
	import { account } from '#lib/client/account.svelte.ts';
	import { likedSongs, type DeviceLike } from '#lib/core/songs/device-likes.ts';
	import { sameSinger } from '#lib/core/room/queue.ts';
	import type { Song } from '#lib/core/songs/songs.ts';
	import { Heart, Repeat } from '#lib/ui/icons.ts';
	import AddButton from '#lib/ui/AddButton.svelte';
	import { isTonight, joinNames, nightLabel, timeOfDay } from '#lib/ui/library-format.ts';
	import { m } from '#lib/paraglide/messages.js';
	import SongArt from '#lib/ui/SongArt.svelte';

	let {
		library,
		likes,
		tab,
		name,
		now,
		onsing,
		onheart,
		queued,
		onremove
	}: {
		library: LibraryView | null;
		/** The songs this device likes, newest first. */
		likes: readonly DeviceLike[];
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

	const favorites = $derived(likedSongs(likes));
	// Signed in, Mine is the account's own songs from every room it sang in (Trevor, 2026-12-11).
	const own = $derived(onlyMine && account.view ? account.sung : null);
	$effect(() => {
		if (onlyMine && account.view) void account.loadSung();
	});
	const sung = $derived(own ? own.flatMap((night) => night.sung.map((entry) => ({ night, entry }))) : library ? sungBefore(library, onlyMine ? name : undefined) : []);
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

	function whoSang(singers: string[]): string {
		const others = singers.filter((singer) => !sameSinger(singer, name));
		if (others.length === singers.length) return m.library_they_sang({ names: joinNames(singers) });
		return others.length ? m.library_you_and_others_sang({ names: joinNames(others) }) : m.library_you_sang();
	}
</script>

{#if tab === 'favorites'}
	<div class="chips"><span class="count">{m.library_song_count({ count: favorites.length })}</span></div>
	<ul class="songs">
		{#each favorites as song (song.id)}
			<li>
				<SongArt {song} size={52} radius={8} />
				<div class="text">
					<strong dir="auto">{song.title}</strong>
					<span dir="auto">{song.artist}</span>
				</div>
				<button class="heart on" aria-pressed="true" aria-label={m.library_remove_favorite({ title: song.title })} onclick={() => onheart(song, false)}>
					<Heart size={22} fill="currentColor" aria-hidden="true" />
				</button>
				<AddButton {song} queued={queued(song)} onadd={() => onsing(song)} onremove={onremove?.(song)} />
			</li>
		{:else}
			<li class="empty">{m.library_no_favorites()}</li>
		{/each}
	</ul>
{:else if !library}
	<p class="empty" role="status">{m.library_loading()}</p>
{:else}
	<div class="chips" role="group" aria-label={m.library_whose()}>
		<button class="chip" class:selected={!onlyMine} aria-pressed={!onlyMine} onclick={() => (onlyMine = false)}>{m.library_everyone()}</button>
		<button class="chip" class:selected={onlyMine} aria-pressed={onlyMine} onclick={() => (onlyMine = true)}>{m.library_mine()}</button>
	</div>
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
