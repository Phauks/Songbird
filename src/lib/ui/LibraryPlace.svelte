<script lang="ts">
	// Songs, as the host's library (approved Library and Playlists mockups, Trevor 2026-12-04:
	// https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1#page-library; 2026-12-05: "add playlist
	// functionality"). Liked songs and History are fixed at the top, a small divider, then the
	// playlists and + to make one. A page shows one of them with Queue all and Queue one at random;
	// its rows open song, artist and album pages like search does. Back from a page is the arrow
	// beside the search box (BrowseBack.svelte), the same as on artist, album and song pages
	// (Trevor, 2026-12-09: these back buttons match the other back buttons next to search).
	// History is one long list split by date, a playlist can carry a description, and songs are
	// suggested for a playlist from what it holds (Trevor, 2026-12-09).
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import { hostPlace, type LibraryPage } from '#lib/client/host-place.svelte.ts';
	import { typing } from '#lib/client/keyboard.ts';
	import { songKey, type PlaylistView } from '#lib/core/songs/library.ts';
	import { historyCount } from '#lib/core/songs/history.ts';
	import { cleanPlaylistDescription, cleanPlaylistName, MAX_PLAYLIST_DESCRIPTION, MAX_PLAYLIST_NAME } from '#lib/core/songs/playlists.ts';
	import HistoryList from '#lib/ui/HistoryList.svelte';
	import PlaylistPicks from '#lib/ui/PlaylistPicks.svelte';
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import Menu from '#lib/ui/kit/Menu.svelte';
	import SongRow from '#lib/ui/SongRow.svelte';
	import PlaylistCover from '#lib/ui/PlaylistCover.svelte';
	import { ChevronRight, Heart, History, ListPlus, Pencil, Play, Plus, ScrollText, Shuffle, Trash, Trophy } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, actions }: { room: RoomConnection | null; actions: SongActions } = $props();

	const library = $derived(room?.library ?? null);
	const favorites = $derived(library?.favorites ?? []);
	const playlists = $derived(library?.playlists ?? []);
	const page = $derived(hostPlace.library);
	const playlist = $derived(page?.kind === 'playlist' ? (playlists.find((item) => item.id === page.id) ?? null) : null);
	const sungCount = $derived(historyCount(library?.nights ?? []));

	/** The name sheet, for a new playlist. */
	let naming = $state<string | null>(null);
	/**
	 * The open playlist's name while it is edited in place, where the title is (Trevor, 2026-12-05:
	 * "renaming playlist was weird on desktop": a sheet at the bottom of the screen, away from the name).
	 */
	let renaming = $state<string | null>(null);
	/** The open playlist's description while it is edited in place, under the name. */
	let describing = $state<string | null>(null);
	let deleting = $state<PlaylistView | null>(null);

	function open(next: LibraryPage) {
		hostPlace.library = next;
		window.scrollTo({ top: 0 });
	}

	function minutes(songs: { song: { duration: number } }[]): number {
		return Math.max(1, Math.round(songs.reduce((total, item) => total + (item.song.duration || 0), 0) / 60));
	}

	function saveName() {
		const name = cleanPlaylistName(naming ?? '');
		if (!name) return;
		room?.send({ type: 'makePlaylist', name });
		naming = null;
	}

	/** Enter or leaving the box keeps the new name; an empty or unchanged name keeps the old one. */
	function finishRename(keep: boolean) {
		if (renaming === null) return;
		const name = cleanPlaylistName(renaming);
		renaming = null;
		if (keep && playlist && name && name !== playlist.name) room?.send({ type: 'renamePlaylist', playlistId: playlist.id, name });
	}

	/** Enter or leaving the box keeps the description; Escape keeps the old one. Empty words take it away. */
	function finishDescribe(keep: boolean) {
		if (describing === null) return;
		const words = cleanPlaylistDescription(describing);
		describing = null;
		if (keep && playlist && words !== (playlist.description ?? '')) room?.send({ type: 'describePlaylist', playlistId: playlist.id, description: words });
	}

	/**
	 * Puts the cursor in the name box with the old name selected, so typing replaces it. A frame
	 * later, since a sheet opening first moves focus to its close button.
	 */
	function focusName(node: HTMLInputElement | HTMLTextAreaElement) {
		const frame = requestAnimationFrame(() => {
			node.focus();
			node.select();
		});
		return () => cancelAnimationFrame(frame);
	}

	function queue(pick: 'all' | 'random', playlistId?: string) {
		room?.send({ type: 'queueList', pick, ...(playlistId ? { playlistId } : {}) });
	}

	// A playlist deleted elsewhere closes its page.
	$effect(() => {
		if (page?.kind === 'playlist' && library && !playlist) hostPlace.library = null;
	});
</script>

{#snippet actionsBar(count: number, playlistId?: string)}
	<div class="bar">
		<button class="btn primary" disabled={!count} onclick={() => queue('all', playlistId)}><Play size={18} aria-hidden="true" />{m.library_queue_all()}</button>
		<button class="btn" disabled={!count} onclick={() => queue('random', playlistId)}><Shuffle size={18} aria-hidden="true" />{m.library_queue_random()}</button>
	</div>
{/snippet}

<div class="library">
	{#if !page}
		<!-- The playlists and Make a playlist make the longest row; Liked songs and History make the shortest. -->
		<ul class="home" aria-label={m.library_title()} style:--most={Math.max(2, playlists.length + 1)}>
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
					<span class="words"><strong>{m.libpanel_history_title()}</strong><span>{m.library_song_count({ count: sungCount })}</span></span>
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
				<button class="tile new" onclick={() => (naming = '')}>
					<span class="fixed plus"><Plus size={26} aria-hidden="true" /></span>
					<span class="words"><strong>{m.playlist_make()}</strong></span>
				</button>
			</li>
		</ul>
	{:else if page.kind === 'liked'}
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
				<SongRow song={favorite.song} {actions} />
			{:else}
				<p class="empty">{m.library_liked_empty()}</p>
			{/each}
		</div>
	{:else if page.kind === 'history'}
		<header>
			<span class="fixed history big"><History size={48} aria-hidden="true" /></span>
			<div class="head">
				<h2>{m.libpanel_history_title()}</h2>
				<span class="line">{m.library_song_count({ count: sungCount })}</span>
			</div>
			<!-- The recap of the latest session, on the Soundstage and guest devices (approved "Sung songs and History" mockup, 2026-12-05: in the "..." menu). -->
			{#if sungCount}
				<Menu label={m.history_more()}>
					{#snippet children(pick)}
						{#if library?.recap}
							<button role="menuitem" onclick={() => pick(() => room?.send({ type: 'recap', on: false }))}><Trophy size={18} aria-hidden="true" />{m.libpanel_hide_recap()}</button>
						{:else}
							<button role="menuitem" onclick={() => pick(() => room?.send({ type: 'recap', on: true }))}><Trophy size={18} aria-hidden="true" />{m.libpanel_end_night()}</button>
						{/if}
					{/snippet}
				</Menu>
			{/if}
		</header>
		<HistoryList {room} {actions} />
	{:else if playlist}
		<header>
			<PlaylistCover {playlist} size={120} />
			<div class="head">
				<span class="kind">{m.library_playlist_kind()}</span>
				{#if renaming !== null}
					<input
						class="rename"
						aria-label={m.playlist_new_name()}
						enterkeyhint="done"
						bind:value={renaming}
						{@attach typing({ maxGraphemes: MAX_PLAYLIST_NAME, onenter: () => finishRename(true) })}
						{@attach focusName}
						onkeydown={(event) => {
							if (event.key !== 'Escape') return;
							event.preventDefault();
							finishRename(false);
						}}
						onblur={() => finishRename(true)}
					/>
				{:else}
					<h2 dir="auto">{playlist.name}</h2>
				{/if}
				<span class="line"
					>{playlist.by
						? m.library_playlist_line({ name: playlist.by, songs: m.library_song_count({ count: playlist.songs.length }), minutes: minutes(playlist.songs) })
						: m.library_song_count({ count: playlist.songs.length })}</span
				>
				{#if describing !== null}
					<textarea
						class="describe"
						rows="3"
						aria-label={m.playlist_description()}
						enterkeyhint="done"
						bind:value={describing}
						{@attach typing({ maxGraphemes: MAX_PLAYLIST_DESCRIPTION, onenter: () => finishDescribe(true) })}
						{@attach focusName}
						onkeydown={(event) => {
							if (event.key !== 'Escape') return;
							event.preventDefault();
							finishDescribe(false);
						}}
						onblur={() => finishDescribe(true)}
					></textarea>
				{:else if playlist.description}
					<p class="about" dir="auto">{playlist.description}</p>
				{:else}
					<button class="adddescription" onclick={() => (describing = '')}>{m.playlist_description_add()}</button>
				{/if}
			</div>
			<Menu label={m.library_playlist_more({ name: playlist.name })}>
				{#snippet children(pick)}
					<button role="menuitem" onclick={() => pick(() => (renaming = playlist.name))}><Pencil size={18} aria-hidden="true" />{m.library_rename()}</button>
					<button role="menuitem" onclick={() => pick(() => (describing = playlist.description ?? ''))}
						><ScrollText size={18} aria-hidden="true" />{playlist.description ? m.playlist_description_edit() : m.playlist_description_add()}</button
					>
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
		<PlaylistPicks {playlist} {room} {actions} />
	{/if}
</div>

{#if naming !== null}
	<Sheet title={m.playlist_make()} onclose={() => (naming = null)}>
		<form
			class="name"
			onsubmit={(event) => {
				event.preventDefault();
				saveName();
			}}
		>
			<input
				aria-label={m.playlist_new_name()}
				placeholder={m.playlist_new_name()}
				bind:value={naming}
				{@attach typing({ maxGraphemes: MAX_PLAYLIST_NAME })}
				{@attach focusName}
			/>
			<button class="btn primary" type="submit" disabled={!cleanPlaylistName(naming)}>{m.playlist_make()}</button>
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
	/* The library takes the page's whole width: its tiles make as many columns as fit, and a list's
	   rows run as wide as an album's (Trevor, 2026-12-10: the tiles stopped at 960px with the page
	   empty beside them). */
	.library {
		display: flex;
		flex-direction: column;
		gap: 18px;
	}
	.home {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		/* As many columns as fit, but no more than the longest row has tiles (--most), so a library
		   with few playlists still reaches both edges of the page and the line between its two groups
		   is as wide as its tiles. */
		--gap: 12px;
		grid-template-columns: repeat(auto-fill, minmax(max(260px, (100% - (var(--most, 2) - 1) * var(--gap)) / var(--most, 2)), 1fr));
		gap: var(--gap);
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
	.history {
		color: var(--text);
		background: linear-gradient(135deg, var(--blue), var(--violet));
	}
	.plus {
		color: var(--pink);
		background: var(--accent-soft);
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
	/* The name box takes the title's place and size, so nothing on the page moves. */
	.rename {
		width: 100%;
		margin: -2px 0 -2px -0.5rem;
		padding: 0 0.5rem;
		border: 1px solid var(--accent);
		border-radius: 0.5rem;
		background: var(--bg);
		color: var(--text);
		font-family: var(--font-display);
		font-size: 2rem;
		font-weight: 700;
		line-height: inherit;
		outline: none;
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
	.about {
		margin: 4px 0 0;
		max-width: 60ch;
		color: var(--muted);
		overflow-wrap: anywhere;
	}
	/* A quiet line where the description will be, so the header keeps its height once one is written. */
	.adddescription {
		align-self: flex-start;
		min-height: var(--tap);
		margin: -6px 0 -10px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--faint);
		font: inherit;
		cursor: pointer;
	}
	@media (hover: hover) {
		.adddescription:hover {
			color: var(--text);
		}
	}
	.describe {
		width: 100%;
		max-width: 60ch;
		margin-top: 4px;
		padding: 0.4rem 0.5rem;
		border: 1px solid var(--accent);
		border-radius: 0.5rem;
		background: var(--bg);
		color: var(--text);
		font: inherit;
		resize: none;
		outline: none;
		/* As tall as its words where the browser can (https://developer.mozilla.org/en-US/docs/Web/CSS/field-sizing); three lines elsewhere. */
		field-sizing: content;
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
		h2,
		.rename {
			font-size: 1.5rem;
		}
	}
</style>
