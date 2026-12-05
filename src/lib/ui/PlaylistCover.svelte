<script lang="ts">
	// A playlist's cover (approved cover mockup, Trevor 2026-12-04): the first four songs' art, one
	// song's art, a random song's, or a theme color. Too few songs for four shows the first one.
	import { coverKeys, type PlaylistColor } from '#lib/core/songs/playlists.ts';
	import type { PlaylistView } from '#lib/core/songs/library.ts';
	import { songKey } from '#lib/core/songs/library.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import { ListMusic } from '#lib/ui/icons.ts';

	let { playlist, size = 56 }: { playlist: Pick<PlaylistView, 'songs' | 'cover'>; size?: number } = $props();

	const COLORS: Record<PlaylistColor, string> = {
		pink: 'var(--pink)',
		violet: 'var(--violet)',
		blue: 'var(--blue)',
		gold: 'var(--gold)',
		green: 'var(--good-text)'
	};

	const keys = $derived(coverKeys({ songs: playlist.songs.map((item) => ({ key: songKey(item.song), by: item.by, at: item.at })), cover: playlist.cover }));
	const songs = $derived(keys.map((key) => playlist.songs.find((item) => songKey(item.song) === key)!.song));
	const tone = $derived(playlist.cover.kind === 'color' ? COLORS[playlist.cover.color] : 'var(--pink)');
</script>

<span class="cover" style:--size={`${size}px`} style:--tone={tone} aria-hidden="true">
	{#if songs.length >= 4}
		{#each songs.slice(0, 4) as song (song.id)}<SongArt {song} size={size / 2} radius={0} />{/each}
	{:else if songs.length}
		<SongArt song={songs[0]} {size} radius={0} />
	{:else}
		<span class="plain"><ListMusic size={Math.round(size * 0.45)} /></span>
	{/if}
</span>

<style>
	.cover {
		flex: none;
		width: var(--size);
		height: var(--size);
		display: grid;
		grid-template-columns: 1fr 1fr;
		border-radius: calc(var(--size) * 0.14);
		overflow: hidden;
		background: color-mix(in srgb, var(--tone) 18%, var(--surface));
	}
	.cover > :global(:only-child) {
		grid-column: 1 / -1;
	}
	.plain {
		grid-column: 1 / -1;
		display: grid;
		place-items: center;
		color: var(--tone);
	}
</style>
