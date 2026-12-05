<script lang="ts">
	// Songs, as the host's library (approved Library and Playlists mockups, Trevor 2026-12-04:
	// https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1#page-library; 2026-12-05: "add playlist
	// functionality"). Liked songs and History are fixed at the top, a small divider, then the
	// playlists and + to make one. A page shows one of them with Queue all and Queue one at random;
	// its rows open song, artist and album pages like search does.
	import type { Snippet } from 'svelte';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import { hostPlace, type LibraryPage } from '#lib/client/host-place.svelte.ts';
	import { typing } from '#lib/client/keyboard.ts';
	import { songKey, type PlaylistView } from '#lib/core/songs/library.ts';
	import { cleanPlaylistName, MAX_PLAYLIST_NAME } from '#lib/core/songs/playlists.ts';
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import Menu from '#lib/ui/kit/Menu.svelte';
	import SongRow from '#lib/ui/SongRow.svelte';
	import PlaylistCover from '#lib/ui/PlaylistCover.svelte';
	import { ChevronLeft, ChevronRight, Heart, History, ListPlus, Pencil, Play, Plus, Shuffle, Trash } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, actions, history, charts }: { room: RoomConnection | null; actions: SongActions; history: Snippet; charts?: Snippet } = $props();

	const library = $derived(room?.library ?? null);
	const favorites = $derived(library?.favorites ?? []);
	const playlists = $derived(library?.playlists ?? []);
	const page = $derived(hostPlace.library);
	const playlist = $derived(page?.kind === 'playlist' ? (playlists.find((item) => item.id === page.id) ?? null) : null);

	/** The name sheet: making a playlist, or renaming one. */
	let naming = $state<{ id: string | null; name: string } | null>(null);
	let deleting = $state<PlaylistView | null>(null);

	function open(next: LibraryPage) {
		hostPlace.library = next;
		window.scrollTo({ top: 0 });
	}

	function minutes(songs: { song: { duration: number } }[]): number {
		return Math.max(1, Math.round(songs.reduce((total, item) => total + (item.song.duration || 0), 0) / 60));
	}

	function saveName() {
		if (!naming) return;
		const name = cleanPlaylistName(naming.name);
		if (!name) return;
		if (naming.id) room?.send({ type: 'renamePlaylist', playlistId: naming.id, name });
		else room?.send({ type: 'makePlaylist', name });
		naming = null;
	}

	function queue(pick: 'all' | 'random', playlistId?: string) {
		room?.send({ type: 'queueList', pick, ...(playlistId ? { playlistId } : {}) });
	}

	// A playlist deleted elsewhere closes its page.
	$effect(() => {
		if (page?.kind === 'playlist' && library && !playlist) hostPlace.library = null;
	});
</script>

{#snippet back()}
	<button class="btn ghost back" onclick={() => (hostPlace.library = null)}><ChevronLeft size={20} aria-hidden="true" />{m.library_title()}</button>
{/snippet}

{#snippet actionsBar(count: number, playlistId?: string)}
	<div class="bar">
		<button class="btn primary" disabled={!count} onclick={() => queue('all', playlistId)}><Play size={18} aria-hidden="true" />{m.library_queue_all()}</button>
		<button class="btn" disabled={!count} onclick={() => queue('random', playlistId)}><Shuffle size={18} aria-hidden="true" />{m.library_queue_random()}</button>
	</div>
{/snippet}

<div class="library">
	{#if !page}
		<ul class="home" aria-label={m.library_title()}>
			<li>
				<button class="tile" onclick={() => open({ kind: 'liked' })}>
					<span class="fixed liked"><Heart size={26} fill="currentColor" aria-hidden="true" /></span>
					<span class="words"><strong>{m.libpanel_favorites_title()}</strong><span>{m.library_song_count({ count: favorites.length })}</span></span>
					<span class="go" aria-hidden="true"><ChevronRight size={18} /></span>
				</button>
			</li>
			<li>
				<button class="tile" onclick={() => open({ kind: 'history' })}>
					<span class="fixed history"><History size={26} aria-hidden="true" /></span>
					<span class="words"><strong>{m.libpanel_history_title()}</strong><span>{m.library_session_count({ count: library?.nights.length ?? 0 })}</span></span>
					<span class="go" aria-hidden="true"><ChevronRight size={18} /></span>
				</button>
			</li>
			<li class="divider" aria-hidden="true"></li>
			{#each playlists as item (item.id)}
				<li>
					<button class="tile" onclick={() => open({ kind: 'playlist', id: item.id })}>
						<PlaylistCover playlist={item} size={56} />
						<span class="words">
							<strong dir="auto">{item.name}</strong>
							<span>{m.library_song_count({ count: item.songs.length })}</span>
						</span>
						<span class="go" aria-hidden="true"><ChevronRight size={18} /></span>
					</button>
				</li>
			{/each}
			<li>
				<button class="tile new" onclick={() => (naming = { id: null, name: '' })}>
					<span class="fixed plus"><Plus size={26} aria-hidden="true" /></span>
					<span class="words"><strong>{m.playlist_make()}</strong></span>
				</button>
			</li>
		</ul>
		<!-- Charts follow the library on its home (approved charts mockup, Trevor 2026-12-04). -->
		{#if charts}<div class="charts">{@render charts()}</div>{/if}
	{:else if page.kind === 'liked'}
		{@render back()}
		<header>
			<span class="fixed liked big"><Heart size={48} fill="currentColor" aria-hidden="true" /></span>
			<div class="head">
				<h2>{m.libpanel_favorites_title()}</h2>
				<span class="line">{m.library_song_count({ count: favorites.length })}</span>
			</div>
		</header>
		{@render actionsBar(favorites.length)}
		<div class="rows">
			{#each favorites as favorite (songKey(favorite.song))}
				<SongRow song={favorite.song} {actions}>
					{#snippet extra()}
						<button
							class="btn ghost icon liked-on"
							aria-label={m.libpanel_remove_label({ title: favorite.song.title })}
							onclick={() => room?.send({ type: 'unfavorite', key: songKey(favorite.song) })}
						>
							<Heart size={20} fill="currentColor" aria-hidden="true" />
						</button>
					{/snippet}
				</SongRow>
			{:else}
				<p class="empty">{m.library_liked_empty()}</p>
			{/each}
		</div>
	{:else if page.kind === 'history'}
		{@render back()}
		<header>
			<span class="fixed history big"><History size={48} aria-hidden="true" /></span>
			<div class="head">
				<h2>{m.libpanel_history_title()}</h2>
				<span class="line">{m.library_session_count({ count: library?.nights.length ?? 0 })}</span>
			</div>
		</header>
		<div class="historybody">{@render history()}</div>
	{:else if playlist}
		{@render back()}
		<header>
			<PlaylistCover {playlist} size={120} />
			<div class="head">
				<span class="kind">{m.library_playlist_kind()}</span>
				<h2 dir="auto">{playlist.name}</h2>
				<span class="line"
					>{playlist.by
						? m.library_playlist_line({ name: playlist.by, songs: m.library_song_count({ count: playlist.songs.length }), minutes: minutes(playlist.songs) })
						: m.library_song_count({ count: playlist.songs.length })}</span
				>
			</div>
			<Menu label={m.library_playlist_more({ name: playlist.name })}>
				{#snippet children(pick)}
					<button role="menuitem" onclick={() => pick(() => (naming = { id: playlist.id, name: playlist.name }))}><Pencil size={18} aria-hidden="true" />{m.library_rename()}</button>
					<hr />
					<button role="menuitem" class="danger" onclick={() => pick(() => (deleting = playlist))}><Trash size={18} aria-hidden="true" />{m.library_delete()}</button>
				{/snippet}
			</Menu>
		</header>
		{@render actionsBar(playlist.songs.length, playlist.id)}
		<div class="rows">
			{#each playlist.songs as item, index (songKey(item.song))}
				<SongRow song={item.song} {actions} number={index + 1} line={m.library_saved_line({ artist: item.song.artist, name: item.by })} />
			{:else}
				<p class="empty"><ListPlus size={18} aria-hidden="true" />{m.library_playlist_empty()}</p>
			{/each}
		</div>
	{/if}
</div>

{#if naming}
	<Sheet title={naming.id ? m.library_rename() : m.playlist_make()} onclose={() => (naming = null)}>
		<form
			class="name"
			onsubmit={(event) => {
				event.preventDefault();
				saveName();
			}}
		>
			<input aria-label={m.playlist_new_name()} placeholder={m.playlist_new_name()} bind:value={naming.name} {@attach typing({ maxGraphemes: MAX_PLAYLIST_NAME })} />
			<button class="btn primary" type="submit" disabled={!cleanPlaylistName(naming.name)}>{naming.id ? m.library_rename() : m.playlist_make()}</button>
		</form>
	</Sheet>
{/if}

{#if deleting}
	{@const doomed = deleting}
	<Sheet title={m.library_delete_title({ name: doomed.name })} onclose={() => (deleting = null)}>
		<p class="note">{m.library_delete_note()}</p>
		<div class="bar">
			<button class="btn" onclick={() => (deleting = null)}>{m.common_cancel()}</button>
			<button
				class="btn danger"
				onclick={() => {
					room?.send({ type: 'deletePlaylist', playlistId: doomed.id });
					deleting = null;
					hostPlace.library = null;
				}}><Trash size={18} aria-hidden="true" />{m.library_delete()}</button
			>
		</div>
	</Sheet>
{/if}

<style>
	.library {
		display: flex;
		flex-direction: column;
		gap: 18px;
		max-width: 960px;
	}
	.home {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
		gap: 12px;
	}
	.divider {
		grid-column: 1 / -1;
		height: 1px;
		background: var(--border);
	}
	.tile {
		width: 100%;
		display: flex;
		align-items: center;
		gap: 14px;
		min-height: 80px;
		padding: 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		background: var(--surface);
		color: var(--text);
		font: inherit;
		text-align: start;
	}
	.tile:hover {
		background: var(--surface-2);
	}
	.tile.new {
		border-style: dashed;
		background: transparent;
		color: var(--pink);
	}
	.words {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.words strong {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.words span {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.go {
		color: var(--faint);
		display: grid;
	}
	.fixed {
		flex: none;
		width: 56px;
		height: 56px;
		border-radius: 8px;
		display: grid;
		place-items: center;
	}
	.fixed.big {
		width: 120px;
		height: 120px;
		border-radius: 17px;
	}
	.liked {
		color: var(--text);
		background: linear-gradient(135deg, var(--accent), var(--violet));
	}
	.charts {
		margin-top: 24px;
	}
	.history {
		color: var(--text);
		background: linear-gradient(135deg, var(--blue), var(--violet));
	}
	.plus {
		color: var(--pink);
		background: var(--accent-soft);
	}
	.back {
		align-self: flex-start;
		margin-inline-start: -8px;
	}
	header {
		display: flex;
		align-items: flex-end;
		gap: 20px;
	}
	.head {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.kind {
		font-size: 0.78rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--pink);
		font-weight: 700;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 2rem;
		overflow-wrap: anywhere;
	}
	.line {
		color: var(--muted);
	}
	.bar {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}
	.rows {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	/* History's card keeps its contents; the header above names it. */
	.historybody > :global(.card) {
		padding: 0;
		border: 0;
		background: none;
	}
	.historybody > :global(.card > h2:first-child) {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.liked-on {
		color: var(--pink);
	}
	.empty {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--muted);
	}
	.name {
		display: flex;
		gap: 8px;
	}
	.name input {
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
	@media (max-width: 899px) {
		.home {
			grid-template-columns: minmax(0, 1fr);
			gap: 0;
			border: 1px solid var(--border);
			border-radius: var(--radius-card);
			background: var(--surface);
			overflow: hidden;
		}
		.tile {
			border: 0;
			border-radius: 0;
			min-height: 72px;
		}
		.home > li + li:not(.divider) .tile {
			border-top: 1px solid var(--surface-3);
		}
		.divider {
			height: 6px;
			background: var(--bg);
		}
		header {
			gap: 14px;
		}
		header :global(.cover),
		.fixed.big {
			--size: 88px;
			width: 88px;
			height: 88px;
		}
		h2 {
			font-size: 1.5rem;
		}
	}
</style>
