<script lang="ts">
	// The Room column on guest devices 600px and wider (guest page mockup, Trevor 2026-12-05:
	// https://claude.ai/artifact/KjP2LEM2YGUWZ7FzkzVCNK): the song on stage with its cheers, then
	// what the page puts in (Your songs, the mic and photo cards), then Up next, the whole queue.
	// Narrow screens keep the one-column page, with cheers at the foot.
	import type { Snippet } from 'svelte';
	import { hasNoSinger, sameSinger, singersOf, type QueueEntry, type RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { hiddenTitle } from '#lib/core/party/roulette.ts';
	import { joinNames } from '#lib/ui/library-format.ts';
	import GuestCheers from '#lib/ui/GuestCheers.svelte';
	import SongArt from '#lib/ui/SongArt.svelte';
	import { Info } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		live,
		name,
		device,
		onabout,
		children
	}: {
		room: RoomConnection;
		live: RoomState;
		name: string;
		device: string;
		/** Opens About this song, while the host lets guests see it. */
		onabout?: () => void;
		children?: Snippet;
	} = $props();

	const singing = $derived(live.nowPlaying);
	const started = $derived(room.songTime >= 0);
	/** How far the song on stage is, 0 to 1. */
	const played = $derived(room.playLength > 0 ? Math.min(1, Math.max(0, room.elapsed / room.playLength)) : 0);

	function isMine(entry: QueueEntry): boolean {
		return entry.deviceId ? entry.deviceId === device : singersOf(entry).some((n) => sameSinger(n, name));
	}
	function who(entry: QueueEntry): string {
		if (isMine(entry)) return m.phone_queue_you();
		if (hasNoSinger(entry)) return m.no_singer_yet();
		return joinNames(singersOf(entry));
	}
</script>

<aside class="room" aria-label={m.phone_room_label()}>
	{#if singing}
		<section class="now" aria-labelledby="now-title">
			<span id="now-title" class="eyebrow">{m.phone_now_singing()}</span>
			<div class="song">
				<SongArt song={singing.song} size={56} />
				<div class="text">
					<strong dir="auto">{hiddenTitle(singing, started) ? m.roulette_mystery_song() : singing.song.title}</strong>
					<span dir="auto">{joinNames(singersOf(singing))} · {singing.song.artist}</span>
				</div>
				{#if onabout && !hiddenTitle(singing, started)}
					<button class="btn icon" aria-label={m.phone_about_song()} onclick={onabout}><Info size={20} aria-hidden="true" /></button>
				{/if}
			</div>
			<div class="track" aria-hidden="true"><span style:width="{played * 100}%"></span></div>
			<span class="small">{m.phone_cheer_for({ singer: singing.singer })}</span>
			<GuestCheers {room} {name} on />
		</section>
	{/if}

	{@render children?.()}

	{#if live.queue.length}
		<section class="next card" aria-labelledby="next-title">
			<div class="head">
				<span id="next-title" class="eyebrow">{m.phone_up_next()}</span>
				<span class="small">{m.library_song_count({ count: live.queue.length })}</span>
			</div>
			<ol>
				{#each live.queue as entry, index (entry.id)}
					<li>
						<span class="place">{index + 1}</span>
						<div class="text">
							<strong dir="auto">{hiddenTitle(entry, false) ? m.roulette_mystery_song() : entry.song.title}</strong>
							<span dir="auto" class:mine={isMine(entry)}>{who(entry)}</span>
						</div>
					</li>
				{/each}
			</ol>
		</section>
	{/if}
</aside>

<style>
	.room {
		display: flex;
		flex-direction: column;
		gap: 16px;
		min-width: 0;
	}
	.now {
		padding: 16px;
		border-radius: var(--radius-card);
		background: var(--hero);
		border: 1px solid var(--border-strong);
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.song {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		line-height: 1.3;
	}
	.text strong {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.song strong {
		font-size: 1.1rem;
	}
	.text span {
		font-size: var(--text-small);
		color: var(--muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.text span.mine {
		color: var(--pink);
	}
	.track {
		height: 4px;
		border-radius: 4px;
		background: var(--surface-3);
		overflow: hidden;
	}
	.track span {
		display: block;
		height: 100%;
		background: var(--pink);
	}
	.small {
		font-size: 13px;
		color: var(--muted);
	}
	.next {
		padding: 14px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
	}
	li {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: var(--tap);
		padding: 4px 0;
	}
	.place {
		min-width: 18px;
		text-align: center;
		color: var(--muted);
		font-size: var(--text-small);
	}
</style>
