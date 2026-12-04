<script lang="ts">
	// "Songs with no singer" at the top of the phone's room page (approved mockup 2026-12-04): songs
	// the host added for anyone to take. The first phone to tap "Sing this song" gets it (claimSong).
	import { hasNoSinger, secondsUntil, type RoomState } from '#lib/core/room/queue.ts';
	import { formatWait, type RoomConnection } from '#lib/client/room.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import SongArt from './SongArt.svelte';

	// Once taken, the song shows under Your songs; if another phone was first, the room says so.
	let { room, live }: { room: RoomConnection; live: RoomState } = $props();

	const open = $derived([...(live.nowPlaying ? [live.nowPlaying] : []), ...live.queue].filter(hasNoSinger));

</script>

{#if open.length}
	<section class="open" aria-labelledby="open-title">
		<span id="open-title" class="eyebrow">{m.phone_open_songs_title()}</span>
		{#each open as entry (entry.id)}
			<div class="row">
				<SongArt song={entry.song} />
				<div class="text">
					<strong dir="auto">{entry.song.title}</strong>
					<span dir="auto">{m.phone_open_song_line({ artist: entry.song.artist, wait: formatWait(secondsUntil(live, entry.id, room.now) ?? 0) })}</span>
				</div>
				<button class="btn primary" aria-label={m.phone_sing_this_label({ title: entry.song.title })} onclick={() => room.send({ type: 'claimSong', entryId: entry.id })}
					>{m.phone_sing_this()}</button
				>
			</div>
		{/each}
		<p class="note">{m.phone_open_songs_note()}</p>
	</section>
{/if}

<style>
	.open {
		padding: 14px;
		border-radius: 16px;
		background: var(--hero);
		border: 1px solid var(--border-strong);
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.text strong {
		font-size: 16px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.text span {
		font-size: 14px;
		color: var(--muted);
	}
	.note {
		margin: 0;
		font-size: var(--text-note);
		color: var(--muted);
	}
</style>
