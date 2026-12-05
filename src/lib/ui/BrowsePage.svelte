<script lang="ts">
	// An artist, album or song page (approved "Add menu and browsing" mockup, Trevor 2026-12-04:
	// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-browse). On the host screen it fills
	// the main area under the top bar; on guest devices it fills the screen. Back goes to the page
	// before, or back to where browsing started.
	import type { AlbumPage, AlbumRef, ArtistPage, SongPage } from '#lib/core/songs/browse.ts';
	import { browsing, loadPage, type BrowseTarget } from '#lib/client/browse.svelte.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import { preview } from '#lib/client/preview.svelte.ts';
	import BrowseAbout from '#lib/ui/BrowseAbout.svelte';
	import PreviewArt from '#lib/ui/PreviewArt.svelte';
	import SongMenu from '#lib/ui/SongMenu.svelte';
	import SongRow from '#lib/ui/SongRow.svelte';
	import SongStats from '#lib/ui/SongStats.svelte';
	import { ChevronLeft, Heart, Plus } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { target, actions, notice = null }: { target: BrowseTarget; actions: SongActions; notice?: string | null } = $props();

	type Loaded = { kind: 'artist'; page: ArtistPage } | { kind: 'album'; page: AlbumPage } | { kind: 'song'; page: SongPage };
	let loaded = $state<Loaded | null>(null);
	let failed = $state(false);
	let retry = $state(0);
	let root = $state<HTMLElement | null>(null);
	let width = $state(1024);
	const narrow = $derived(width <= 640);

	$effect(() => {
		const { kind, id } = target;
		void retry;
		let current = true;
		loaded = null;
		failed = false;
		root?.scrollIntoView({ block: 'start' });
		void loadPage(kind, id).then((page) => {
			if (!current) return;
			if (page) loaded = { kind, page } as Loaded;
			else failed = true;
		});
		return () => {
			current = false;
		};
	});

	/** Songs and albums an artist page shows before Show all (Trevor, 2026-12-04: "2 rows of 3"). */
	const TOP_SHOWN = 5;
	const ALBUMS_SHOWN = 6;

	function year(value: number | undefined): string {
		return value ? String(value) : '';
	}

	/** The middle-dot line under a page title, from the parts that are known. */
	function dots(...parts: (string | undefined)[]): string {
		return parts.filter(Boolean).join(' · ');
	}
</script>

<svelte:window bind:innerWidth={width} />

<!-- No Back row (Trevor, 2026-12-04: "it takes a lot of space up"): a small round back arrow in the page's top corner,
     beside the picture rather than over it ("Just always show the back arrow"). -->
{#snippet navButton()}
	<button class="btn ghost icon navbtn" aria-label={m.browse_back()} onclick={() => browsing.back()}><ChevronLeft size={20} aria-hidden="true" /></button>
{/snippet}

{#snippet albumGrid(list: AlbumRef[], all: boolean)}
	<ul class="albums" class:all>
		{#each list as album (album.id)}
			<li>
				<button class="album" onclick={() => browsing.open({ kind: 'album', id: album.id })}>
					<span class="pic" style:--a={album.colors[0]} style:--b={album.colors[1]}>
						{#if album.cover}<img src={album.cover} alt="" loading="lazy" referrerpolicy="no-referrer" />{/if}
					</span>
					<strong dir="auto">{album.title}</strong>
					{#if album.year}<span>{album.year}</span>{/if}
				</button>
			</li>
		{/each}
	</ul>
{/snippet}

<div class="browsepage" bind:this={root}>
	{#if notice}<p class="notice" role="status" dir="auto">{notice}</p>{/if}

	{#if failed || !loaded || target.all}
		<div class="allhead">
			{@render navButton()}
			{#if loaded?.kind === 'artist' && target.all}<h1 class="alltitle" dir="auto">{loaded.page.artist.name}</h1>{/if}
		</div>
	{/if}
	{#if failed}
		<div class="problem" role="status">
			<span>{m.browse_missing()}</span>
			<button class="btn" onclick={() => retry++}>{m.common_try_again()}</button>
		</div>
	{:else if !loaded}
		<p class="loading" role="status">{m.browse_loading()}</p>
	{:else if loaded.kind === 'artist'}
		{@const { artist, top, albums, albumCount } = loaded.page}
		{#if target.all}
			<!-- "Show all": the full list, with Back to the artist (Trevor, 2026-12-04). -->
			{#if target.all === 'songs'}
				<section>
					<h2>{m.browse_top_songs()}</h2>
					<div class="rows">
						{#each top as song (song.id)}
							<SongRow {song} {actions} line={song.album ?? ''} here="artist" />
						{/each}
					</div>
				</section>
			{:else}
				<section>
					<h2>{m.browse_albums()}</h2>
					{@render albumGrid(albums, true)}
				</section>
			{/if}
		{:else}
			<header class="hero">
				{@render navButton()}
				<span class="pic round" style:--a={artist.colors[0]} style:--b={artist.colors[1]}>
					{#if artist.picture}<img src={artist.picture} alt="" referrerpolicy="no-referrer" />{/if}
				</span>
				<div class="titles">
					<span class="eyebrow">{m.browse_kind_artist()}</span>
					<h1 dir="auto">{artist.name}</h1>
					{#if albumCount}<span class="line">{m.browse_album_count({ count: albumCount })}</span>{/if}
				</div>
				<BrowseAbout id={artist.id} name={artist.name} inHero />
			</header>
			<!-- Five songs and two rows of three albums, about the same height; Show all opens the rest (Trevor, 2026-12-04). -->
			<div class="columns">
				<section>
					<div class="sectionhead">
						<h2>{m.browse_top_songs()}</h2>
						{#if top.length > TOP_SHOWN}
							<button class="btn" onclick={() => browsing.open({ kind: 'artist', id: artist.id, all: 'songs' })}>{m.browse_show_all_songs()}</button>
						{/if}
					</div>
					<div class="rows">
						{#each top.slice(0, TOP_SHOWN) as song (song.id)}
							<SongRow {song} {actions} line={song.album ?? ''} here="artist" />
						{/each}
					</div>
				</section>
				{#if albums.length}
					<section>
						<div class="sectionhead">
							<h2>{m.browse_albums()}</h2>
							{#if albums.length > ALBUMS_SHOWN}
								<button class="btn" onclick={() => browsing.open({ kind: 'artist', id: artist.id, all: 'albums' })}>{m.browse_show_all_count({ count: albums.length })}</button>
							{/if}
						</div>
						{@render albumGrid(albums.slice(0, ALBUMS_SHOWN), false)}
					</section>
				{/if}
			</div>
		{/if}
	{:else if loaded.kind === 'album'}
		{@const { album, songs, duration } = loaded.page}
		<header class="hero">
			{@render navButton()}
			<span class="pic" style:--a={album.colors[0]} style:--b={album.colors[1]}>
				{#if album.cover}<img src={album.cover} alt="" referrerpolicy="no-referrer" />{/if}
			</span>
			<div class="titles">
				<span class="eyebrow">{m.browse_kind_album()}</span>
				<h1 dir="auto">{album.title}</h1>
				<span class="line">
					{#if album.artist && songs[0]}
						<button class="link" onclick={() => void browsing.openFrom(songs[0], 'artist')} dir="auto">{album.artist}</button> ·
					{/if}
					{dots(year(album.year), m.browse_song_count({ count: songs.length }), duration ? formatDuration(duration) : '')}
				</span>
			</div>
			<BrowseAbout id={album.id} name={album.title} artist={album.artist} inHero />
		</header>
		<section>
			<h2>{m.browse_songs()}</h2>
			<div class="rows">
				{#each songs as song, index (song.id)}
					<SongRow {song} {actions} line={song.artist === album.artist ? '' : song.artist} here="album" number={index + 1} />
				{/each}
			</div>
		</section>
	{:else}
		{@const { song, artist, album, more, albumSongs = [] } = loaded.page}
		{@const liked = actions.liked(song)}
		<header class="hero songhero">
			{@render navButton()}
			<PreviewArt {song} size={narrow ? 220 : 280} />
			<div class="titles">
				<span class="eyebrow">{m.browse_kind_song()}</span>
				<h1 dir="auto">{song.title}</h1>
				<span class="line">
					{#if artist}<button class="link" onclick={() => browsing.open({ kind: 'artist', id: artist.id })} dir="auto">{artist.name}</button>{:else}<span dir="auto">{song.artist}</span>{/if}
					{#if album}· <button class="link" onclick={() => browsing.open({ kind: 'album', id: album.id })} dir="auto">{album.title}</button>{/if}
					{#if album?.year || song.duration}· {dots(year(album?.year), song.duration ? formatDuration(song.duration) : '')}{/if}
				</span>
				{#if preview.offers(song)}<span class="hint">{m.browse_tap_art()}</span>{/if}
				<SongStats {song} />
				<div class="actions">
					<!-- + on every screen: it adds the song to the queue, for this person on a guest device (Trevor, 2026-12-04). -->
					<button class="btn primary add" onclick={() => actions.add(song)}><Plus size={20} aria-hidden="true" />{m.song_add_to_queue()}</button>
					<button
						class="btn icon like"
						class:on={liked}
						aria-pressed={liked}
						aria-label={liked ? m.queue_unlike() : m.queue_like()}
						onclick={() => actions.like(song, !liked)}
					>
						<Heart size={20} fill={liked ? 'currentColor' : 'none'} aria-hidden="true" />
					</button>
					<SongMenu {song} {actions} here="song" />
				</div>
			</div>
		</header>
		<!-- The album's other songs beside more by the artist (Trevor, 2026-12-04: "if it is in an album, should show other songs in the album"). -->
		<div class="columns" class:single={!albumSongs.length || !more.length}>
			{#if album && albumSongs.length}
				<section>
					<div class="sectionhead">
						<h2 dir="auto">{m.browse_on_album({ album: album.title })}</h2>
						{#if albumSongs.length > TOP_SHOWN}
							<button class="btn" onclick={() => browsing.open({ kind: 'album', id: album.id })}>{m.browse_show_all_count({ count: albumSongs.length + 1 })}</button>
						{/if}
					</div>
					<div class="rows">
						{#each albumSongs.slice(0, TOP_SHOWN) as { number, song: other } (other.id)}
							<SongRow song={other} {actions} line={other.artist === song.artist ? '' : other.artist} here="album" {number} />
						{/each}
					</div>
				</section>
			{/if}
			{#if more.length}
				<section>
					<h2 dir="auto">{m.browse_more_by({ artist: artist?.name ?? song.artist })}</h2>
					<div class="rows">
						{#each more.slice(0, TOP_SHOWN) as other (other.id)}
							<SongRow song={other} {actions} line={other.album ?? ''} here="artist" />
						{/each}
					</div>
				</section>
			{/if}
		</div>
	{/if}
</div>

<style>
	.browsepage {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		scroll-margin-top: 6rem;
	}
	.navbtn {
		flex: none;
		align-self: flex-start;
		border-radius: 50%;
		background: var(--surface);
	}
	.allhead {
		display: flex;
		align-items: center;
		gap: 0.6rem;
	}
	.allhead h1 {
		margin: 0;
	}
	.notice {
		margin: 0;
		color: var(--gold);
	}
	.problem {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		color: var(--muted);
	}
	.loading {
		color: var(--muted);
	}
	.hero {
		display: flex;
		align-items: center;
		gap: 1.25rem;
		padding: 0.75rem 1.5rem 1.25rem 0.75rem;
		border-radius: var(--radius-card);
		background: linear-gradient(135deg, var(--surface-3), var(--surface));
	}
	.songhero {
		align-items: flex-start;
		background: none;
		padding: 0;
	}
	/* A song page has nothing beside its title, so the title takes the room. */
	.songhero .titles {
		flex: 1;
		max-width: none;
	}
	.pic {
		flex: none;
		width: 128px;
		height: 128px;
		overflow: hidden;
		border-radius: var(--radius);
		background: linear-gradient(135deg, var(--a), var(--b));
	}
	.pic.round {
		border-radius: 50%;
	}
	.pic img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	.titles {
		flex: none;
		max-width: 40%;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}
	.eyebrow {
		color: var(--text-soft);
		font-size: var(--text-small);
		font-weight: 700;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: clamp(1.75rem, 4vw, 2.75rem);
		line-height: 1.1;
		overflow-wrap: anywhere;
	}
	h2 {
		margin: 0 0 0.5rem;
		font-family: var(--font-display);
		font-size: 1.25rem;
	}
	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem;
		color: var(--muted);
	}
	.link {
		min-height: var(--tap);
		padding: 0;
		border: 0;
		background: none;
		color: var(--pink);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}
	.link:hover,
	.link:focus-visible {
		text-decoration: underline;
	}
	.hint {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.actions {
		display: flex;
		gap: 0.5rem;
		margin-top: 0.5rem;
	}
	.like.on {
		color: var(--pink);
	}
	.columns {
		display: grid;
		grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
		gap: 1.5rem;
	}
	.columns.single {
		grid-template-columns: minmax(0, 1fr);
	}
	.rows {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.albums {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.6rem;
	}
	.albums.all {
		grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
	}
	.sectionhead {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		margin-bottom: 0.5rem;
	}
	.sectionhead h2 {
		margin: 0;
	}
	.alltitle {
		font-size: clamp(1.5rem, 3vw, 2rem);
	}
	.album {
		width: 100%;
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		padding: 0.5rem;
		border: 0;
		border-radius: var(--radius);
		background: var(--surface-2);
		color: var(--text);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	.album:hover,
	.album:focus-visible {
		background: var(--surface-3);
	}
	.album .pic {
		width: 100%;
		height: auto;
		aspect-ratio: 1;
	}
	.album strong {
		font-size: var(--text-small);
		overflow-wrap: anywhere;
	}
	.album span {
		color: var(--muted);
		font-size: var(--text-small);
	}
	@media (max-width: 900px) {
		.columns {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	/* Guest devices and other narrow screens: everything stacks and centers, as in the phone mockup. */
	@media (max-width: 640px) {
		/* The name beside the picture, then About across the band (phone mockup). */
		.hero {
			flex-wrap: wrap;
			gap: 0.75rem;
			padding: 0.75rem;
		}
		.hero .pic {
			width: 76px;
			height: 76px;
		}
		.hero .titles {
			flex: 1;
			max-width: none;
		}
		.hero .navbtn {
			margin: -0.25rem -0.25rem 0 -0.25rem;
		}
		.songhero {
			position: relative;
			flex-direction: column;
			align-items: center;
			text-align: center;
			padding: 0;
		}
		.songhero .navbtn {
			position: absolute;
			top: 0;
			inset-inline-start: 0;
			margin: 0;
		}
		.songhero .titles {
			align-items: center;
		}
		.songhero .line {
			justify-content: center;
		}
		.eyebrow {
			display: none;
		}
		.actions {
			align-self: stretch;
		}
		.add {
			flex: 1;
			justify-content: center;
		}
		.albums {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
</style>
