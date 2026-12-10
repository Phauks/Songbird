<script lang="ts">
	import { untrack } from 'svelte';
	// Songs suggested for a playlist from what it holds (Trevor, 2026-12-09: recommend songs for a
	// playlist from its contents). They sit under the playlist's own songs, each row with a button
	// that saves it to this playlist where the heart is on other rows; a saved song leaves the list and the next one takes its place.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import type { PlaylistView } from '#lib/core/songs/library.ts';
	import { PICKS_MIN_SONGS, PICKS_SHOWN, playlistPicks, playlistSeeds } from '#lib/core/songs/playlist-picks.ts';
	import type { Song } from '#lib/core/songs/songs.ts';
	import SongRow from '#lib/ui/SongRow.svelte';
	import { RefreshCw } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';

	let { playlist, room, actions }: { playlist: PlaylistView; room: RoomConnection | null; actions: SongActions } = $props();

	/** Enough songs to say what the playlist is like. */
	const ready = $derived(playlist.songs.length >= PICKS_MIN_SONGS);
	const playlistId = $derived(playlist.id);
	let groups = $state<Song[][] | null>(null);
	let failed = $state(false);
	/** How far down the list the songs shown start; Show other songs moves it on. */
	let skip = $state(0);

	// Asked once for each playlist that is opened, from the artists it holds then. Saving a
	// suggestion does not ask again, so the rows left stay where they are.
	$effect(() => {
		void playlistId;
		groups = null;
		failed = false;
		skip = 0;
		if (!ready) return;
		let current = true;
		const query = untrack(() => playlistSeeds(playlist.songs.map((item) => item.song)))
			.map((name) => `artist=${encodeURIComponent(name)}`)
			.join('&');
		fetch(`/api/browse/like?${query}`)
			.then(async (response) => {
				if (!response.ok) throw new Error(String(response.status));
				const answer = (await response.json()) as { groups?: Song[][] };
				if (current) groups = Array.isArray(answer.groups) ? answer.groups : [];
			})
			.catch(() => {
				if (current) failed = true;
			});
		return () => {
			current = false;
		};
	});

	const held = $derived(playlist.songs.map((item) => item.song));
	const all = $derived(groups ? playlistPicks(groups, held, Infinity) : []);
	const picks = $derived(all.slice(skip, skip + PICKS_SHOWN));
</script>

{#if ready && !failed && (groups === null || all.length)}
	<section class="picks" aria-label={m.playlist_picks_title()}>
		<header>
			<div class="titles">
				<h3>{m.playlist_picks_title()}</h3>
				<span class="note"
					><ParaglideMessage message={m.playlist_picks_note} inputs={{}}
						>{#snippet deezer({ children })}<a href="https://www.deezer.com/" target="_blank" rel="noopener noreferrer">{@render children?.()}</a>{/snippet}{#snippet lb({
							children
						})}<a href="https://listenbrainz.org/" target="_blank" rel="noopener noreferrer">{@render children?.()}</a>{/snippet}</ParaglideMessage
					></span
				>
			</div>
			{#if all.length > PICKS_SHOWN}
				<button class="btn icon" aria-label={m.playlist_picks_refresh()} title={m.playlist_picks_refresh()} onclick={() => (skip = skip + PICKS_SHOWN >= all.length ? 0 : skip + PICKS_SHOWN)}>
					<RefreshCw size={18} aria-hidden="true" />
				</button>
			{/if}
		</header>
		<div class="rows">
			{#if groups === null}
				<p class="visually-hidden" role="status">{m.browse_loading()}</p>
				{#each { length: 5 } as _, index (index)}<SongRow />{/each}
			{:else}
				{#each picks as song (song.id)}
					<SongRow
						{song}
						{actions}
						save={{
							label: m.playlist_picks_save({ title: song.title, name: playlist.name }),
							onsave: () => room?.send({ type: 'playlistSong', playlistId: playlist.id, song, on: true })
						}}
					/>
				{/each}
			{/if}
		</div>
	</section>
{/if}

<style>
	.picks {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin-top: 10px;
		padding-top: 16px;
		border-top: 1px solid var(--border);
	}
	header {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.titles {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	h3 {
		margin: 0;
		font-size: 1.05rem;
	}
	.note {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.note a {
		color: inherit;
	}
	.rows {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
</style>
