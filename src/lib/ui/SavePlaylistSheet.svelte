<script lang="ts">
	// Save to playlist (approved Playlists mockup, Trevor 2026-12-04:
	// https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1#page-playlists): a song's "..." menu opens it.
	// Liked songs comes first, then each playlist with a tick when the song is in it, then a name
	// box and + to make a new playlist with the song in it. Each list shows its cover (Trevor,
	// 2026-12-05: "when saving to a playlist, show the playlist cover art").
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import { playlistSave } from '#lib/client/playlists.svelte.ts';
	import { typing } from '#lib/client/keyboard.ts';
	import { songKey } from '#lib/core/songs/library.ts';
	import { cleanPlaylistName, MAX_PLAYLIST_NAME } from '#lib/core/songs/playlists.ts';
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import SongArt from '#lib/ui/SongArt.svelte';
	import PlaylistCover from '#lib/ui/PlaylistCover.svelte';
	import LikedCover from '#lib/ui/LikedCover.svelte';
	import { Plus } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, actions }: { room: RoomConnection | null; actions: SongActions } = $props();

	/** Cover size in the list, in pixels: as tall as a row's two lines. */
	const COVER = 40;

	let name = $state('');
	const song = $derived(playlistSave.song);
	const playlists = $derived(room?.library?.playlists ?? []);

	function make() {
		const clean = cleanPlaylistName(name);
		if (!clean || !song) return;
		room?.send({ type: 'makePlaylist', name: clean, song });
		name = '';
	}

	function close() {
		name = '';
		playlistSave.close();
	}
</script>

{#if song}
	{@const key = songKey(song)}
	<Sheet title={m.playlist_save_title()} onclose={close}>
		<div class="song">
			<SongArt {song} size={44} radius={10} />
			<span class="text">
				<strong dir="auto">{song.title}</strong>
				<span dir="auto">{song.artist}</span>
			</span>
		</div>
		<div class="lists">
			<Checkbox checked={actions.liked(song)} onchange={(on) => actions.like(song, on)}>
				<span class="list">
					<LikedCover size={COVER} />
					<span class="text">
						<strong>{m.libpanel_favorites_title()}</strong>
						<span>{m.library_song_count({ count: room?.library?.favorites.length ?? 0 })}</span>
					</span>
				</span>
			</Checkbox>
			{#if playlists.length}<hr />{/if}
			{#each playlists as playlist (playlist.id)}
				<Checkbox
					checked={playlist.songs.some((item) => songKey(item.song) === key)}
					onchange={(on) => room?.send({ type: 'playlistSong', playlistId: playlist.id, song, on })}
				>
					<span class="list">
						<PlaylistCover {playlist} size={COVER} />
						<span class="text">
							<strong dir="auto">{playlist.name}</strong>
							<span>{m.library_song_count({ count: playlist.songs.length })}</span>
						</span>
					</span>
				</Checkbox>
			{/each}
		</div>
		<form
			class="make"
			onsubmit={(event) => {
				event.preventDefault();
				make();
			}}
		>
			<input
				aria-label={m.playlist_new_name()}
				placeholder={m.playlist_new_name()}
				bind:value={name}
				{@attach typing({ maxGraphemes: MAX_PLAYLIST_NAME })}
			/>
			<button class="btn icon" type="submit" aria-label={m.playlist_make()} disabled={!cleanPlaylistName(name)}><Plus size={20} aria-hidden="true" /></button>
		</form>
		<button class="btn primary done" onclick={close}>{m.playlist_done()}</button>
	</Sheet>
{/if}

<style>
	.song {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.text {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.text span {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.list {
		display: flex;
		align-items: center;
		gap: 12px;
		min-width: 0;
		padding-block: 4px;
	}
	.lists {
		display: flex;
		flex-direction: column;
		gap: 4px;
		max-height: 50vh;
		overflow-y: auto;
	}
	hr {
		width: 100%;
		border: 0;
		border-top: 1px solid var(--border);
		margin: 4px 0;
	}
	.make {
		display: flex;
		gap: 8px;
	}
	.make input {
		flex: 1;
		min-width: 0;
		min-height: var(--tap);
		padding: 0 0.75rem;
		border-radius: 0.75rem;
		border: 1px solid var(--border);
		background: var(--bg);
		color: var(--text);
		font: inherit;
	}
	.done {
		align-self: stretch;
	}
</style>
