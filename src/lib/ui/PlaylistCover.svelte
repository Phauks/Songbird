<script lang="ts">
	// A playlist's cover (approved cover mockup, Trevor 2026-12-04): four songs' art, one song's
	// art, a random song's, or a theme color. Too few songs for four shows the first one.
	//
	// The four are four different pictures while the playlist has them (Trevor, 2026-12-10: "for
	// playlist, when possible, do not repeat album art in the picture"). Saved songs carry no art,
	// so the cover asks the relay for the pictures of the songs it means to show, picks again when
	// two turn out the same, and shows the squares once the pick stands still, so no picture
	// changes its square. The search ends after COVER_ART_CHECKS look-ups (playlists.ts).
	import { COVER_ART_CHECKS, coverKeys, type PlaylistColor } from '#lib/core/songs/playlists.ts';
	import type { PlaylistView } from '#lib/core/songs/library.ts';
	import { songKey } from '#lib/core/songs/library.ts';
	import { coverArt, coverArtAsked, coverArtAsking, findCoverArt } from '#lib/client/cover-art.svelte.ts';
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

	const keys = $derived(
		coverKeys({
			songs: playlist.songs.map(({ song }) => ({ key: songKey(song), artist: song.artist, art: coverArt(song) })),
			cover: playlist.cover
		})
	);
	const songs = $derived(keys.map((key) => playlist.songs.find((item) => songKey(item.song) === key)!.song));
	const four = $derived(songs.length >= 4);
	/** The picked songs whose pictures nobody has looked up yet. */
	const unknown = $derived(four ? songs.filter((song) => coverArt(song) === undefined) : []);
	const spent = $derived(playlist.songs.filter(({ song }) => coverArtAsked(song)).length);
	/** The pick stands still: every picture is known, or the search has ended and no answer is on its way. */
	const settled = $derived(!unknown.length || (spent >= COVER_ART_CHECKS && !unknown.some(coverArtAsking)));

	$effect(() => {
		let left = COVER_ART_CHECKS - spent;
		for (const song of unknown) {
			if (coverArtAsked(song)) continue;
			if (left-- <= 0) break;
			findCoverArt(song);
		}
	});

	/** The song with the picture the cover found, so the square does not look it up again. */
	function pictured(song: (typeof songs)[number]) {
		const art = coverArt(song);
		return art ? { ...song, art } : song;
	}
	const tone = $derived(playlist.cover.kind === 'color' ? COLORS[playlist.cover.color] : 'var(--pink)');
</script>

<span class="cover" style:--size={`${size}px`} style:--tone={tone} aria-hidden="true">
	{#if four}
		{#if settled}
			{#each songs.slice(0, 4) as song (song.id)}<SongArt song={pictured(song)} size={size / 2} radius={0} />{/each}
		{/if}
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
