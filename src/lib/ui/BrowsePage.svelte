<script lang="ts">
	// An artist, album or song page (approved "Add menu and browsing" mockup, Trevor 2026-12-04:
	// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-browse). On the host screen it fills
	// the main area under the top bar; on guest devices it fills the screen. Back goes to the page
	// before, or back to where browsing started.
	import { deezerPageUrl, type AlbumPage, type AlbumRef, type ArtistPage, type SongPage } from '#lib/core/songs/browse.ts';
	import { linkedVideo, watchAddress } from '#lib/core/songs/youtube-link.ts';
	import { browsing, loadPage, type PageTarget } from '#lib/client/browse.svelte.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import BrowseAbout from '#lib/ui/BrowseAbout.svelte';
	import PreviewArt from '#lib/ui/PreviewArt.svelte';
	import FullSongButton from '#lib/ui/FullSongButton.svelte';
	import FullSongPlayer from '#lib/ui/FullSongPlayer.svelte';
	import { fullSongs } from '#lib/client/full-song.svelte.ts';
	import SongMenu from '#lib/ui/SongMenu.svelte';
	import SongRow from '#lib/ui/SongRow.svelte';
	import SongStats from '#lib/ui/SongStats.svelte';
	import SongLyrics from '#lib/ui/SongLyrics.svelte';
	import SimilarArtists from '#lib/ui/SimilarArtists.svelte';
	import InfoNote from '#lib/ui/InfoNote.svelte';
	import { ExternalLink, Heart } from '#lib/ui/icons.ts';
	import AddButton from '#lib/ui/AddButton.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { target, actions }: { target: PageTarget; actions: SongActions } = $props();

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

	/**
	 * The page this artist, album or song comes from, as the last part of the line under its name
	 * (Trevor, 2026-12-09: link out to source pages): Deezer's page, or the YouTube video for a
	 * song added from a link.
	 */
	function sourcePart(id: string): { text: string; href: string } | null {
		const deezer = deezerPageUrl(id);
		if (deezer) return { text: m.source_open_deezer(), href: deezer };
		const video = linkedVideo({ id });
		return video ? { text: m.source_open_youtube(), href: watchAddress(video) } : null;
	}
</script>

<svelte:window bind:innerWidth={width} />

<!-- The line under a title: one left-aligned line that wraps like text, with a dot only between
     parts that are there (Trevor, 2026-12-04: no dot "when nothing is there", not centered). -->
{#snippet metaLine(parts: ({ text: string; open?: () => void; href?: string } | null)[])}
	<p class="line">
		{#each parts.filter((part) => part !== null) as part, index (index)}
			{#if index}{', '}{/if}
			{#if part.href}<a class="link out" href={part.href} target="_blank" rel="noopener noreferrer">{part.text}<ExternalLink size={12} aria-hidden="true" /></a
				>{:else if part.open}<button class="link" onclick={part.open} dir="auto">{part.text}</button>{:else}<span dir="auto">{part.text}</span>{/if}
		{/each}
	</p>
{/snippet}

{#snippet albumSkeleton(count: number, all: boolean)}
	<ul class="albums" class:all aria-hidden="true">
		{#each { length: count } as _, index (index)}
			<li>
				<span class="album">
					<span class="pic skel"></span>
					<span class="skel line" style:width="75%"></span>
					<span class="skel line short" style:width="35%"></span>
				</span>
			</li>
		{/each}
	</ul>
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

	{#if loaded?.kind === 'artist' && target.all}<h1 class="alltitle" dir="auto">{loaded.page.artist.name}</h1>{/if}
	{#if failed}
		<div class="problem" role="status">
			<span>{m.browse_missing()}</span>
			<button class="btn" onclick={() => retry++}>{m.common_try_again()}</button>
		</div>
	{:else if !loaded}
		<!-- Loading: the page's own shape at its real size, drawn by the same parts (approved "Loading and Back"
		     mockup, Trevor 2026-12-04: "skeleton of what will load"). Headings that never change show at once. -->
		<p class="visually-hidden" role="status">{m.browse_loading()}</p>
		{#if target.all}
			<span class="skel line alltitle-skel"></span>
			{#if target.all === 'songs'}
				<div class="rows">{#each { length: 10 } as _, index (index)}<SongRow />{/each}</div>
			{:else}
				{@render albumSkeleton(12, true)}
			{/if}
		{:else if target.kind === 'song'}
			<header class="hero songhero" aria-hidden="true">
				<span class="skel songart" style:width="{narrow ? 220 : 280}px" style:height="{narrow ? 220 : 280}px"></span>
				<div class="titles skeltitles">
					<span class="skel line eyebrow-skel"></span>
					<span class="skel line h1-skel"></span>
					<span class="skel line" style:width="45%"></span>
					<SongStats />
					<div class="actions"><span class="btn primary add skel-primary">&nbsp;</span><span class="btn icon skelbtn"></span><span class="btn icon skelbtn"></span></div>
				</div>
			</header>
			<div class="columns">
				<section><span class="skel line h2-skel"></span><div class="rows">{#each { length: 5 } as _, index (index)}<SongRow />{/each}</div></section>
				<section><span class="skel line h2-skel"></span><div class="rows">{#each { length: 5 } as _, index (index)}<SongRow />{/each}</div></section>
			</div>
		{:else}
			<header class="hero" aria-hidden="true">
				<span class="skel pic" class:round={target.kind === 'artist'}></span>
				<div class="titles skeltitles">
					<span class="skel line eyebrow-skel"></span>
					<span class="skel line h1-skel"></span>
					<span class="skel line" style:width="55%"></span>
				</div>
				<BrowseAbout inHero placeholder />
			</header>
			{#if target.kind === 'artist'}
				<div class="columns">
					<section>
						<div class="sectionhead"><h2>{m.browse_top_songs()}</h2></div>
						<div class="rows">{#each { length: TOP_SHOWN } as _, index (index)}<SongRow />{/each}</div>
					</section>
					<section>
						<div class="sectionhead"><h2>{m.browse_albums()}</h2></div>
						{@render albumSkeleton(ALBUMS_SHOWN, false)}
					</section>
				</div>
			{:else}
				<section>
					<h2>{m.browse_songs()}</h2>
					<div class="rows">{#each { length: 10 } as _, index (index)}<SongRow number={index + 1} />{/each}</div>
				</section>
			{/if}
		{/if}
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
				<span class="pic round" style:--a={artist.colors[0]} style:--b={artist.colors[1]}>
					{#if artist.picture}<img src={artist.picture} alt="" referrerpolicy="no-referrer" />{/if}
				</span>
				<div class="titles">
					<span class="eyebrow">{m.browse_kind_artist()}</span>
					<h1 dir="auto">{artist.name}</h1>
					{@render metaLine([albumCount ? { text: m.browse_album_count({ count: albumCount }) } : null, sourcePart(artist.id)])}
				</div>
				<BrowseAbout id={artist.id} name={artist.name} inHero />
			</header>
			<!-- Five songs and two rows of three albums, about the same height; Show all opens the rest (Trevor, 2026-12-04). -->
			<div class="columns">
				<section>
					<div class="sectionhead">
						<!-- Deezer's own order, which it does not explain (Trevor, 2026-12-05: "can we show how we calculated that"). -->
						<span class="headline"><h2>{m.browse_top_songs()}</h2><InfoNote label={m.browse_top_songs_about()} text={m.browse_top_songs_note()} /></span>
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
			<SimilarArtists {artist} />
		{/if}
	{:else if loaded.kind === 'album'}
		{@const { album, songs, duration } = loaded.page}
		<header class="hero">
			<span class="pic" style:--a={album.colors[0]} style:--b={album.colors[1]}>
				{#if album.cover}<img src={album.cover} alt="" referrerpolicy="no-referrer" />{/if}
			</span>
			<div class="titles">
				<span class="eyebrow">{m.browse_kind_album()}</span>
				<h1 dir="auto">{album.title}</h1>
				{@render metaLine([
					album.artist && songs[0] ? { text: album.artist, open: () => void browsing.openFrom(songs[0], 'artist') } : null,
					album.year ? { text: year(album.year) } : null,
					{ text: m.browse_song_count({ count: songs.length }) },
					duration ? { text: formatDuration(duration) } : null,
					sourcePart(album.id)
				])}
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
		{@const video = fullSongs.open === song.id ? fullSongs.video(song) : null}
		<header class="hero songhero">
			<!-- Full song turns the art into YouTube's player, in the same place (Trevor, 2026-12-05). -->
			{#if video}<FullSongPlayer {song} {video} />{:else}<PreviewArt {song} size={narrow ? 220 : 280} />{/if}
			<div class="titles">
				<span class="eyebrow">{m.browse_kind_song()}</span>
				<h1 dir="auto">{song.title}</h1>
				{@render metaLine([
					artist ? { text: artist.name, open: () => browsing.open({ kind: 'artist', id: artist.id }) } : { text: song.artist },
					album ? { text: album.title, open: () => browsing.open({ kind: 'album', id: album.id }) } : null,
					album?.year ? { text: year(album.year) } : null,
					song.duration ? { text: formatDuration(song.duration) } : null,
					sourcePart(song.id)
				])}
				<SongStats {song} />
				<div class="actions">
					<!-- + on every screen: it adds the song to the queue, for this person on a guest device (Trevor, 2026-12-04). -->
					<AddButton
						{song}
						queued={actions.queued(song)}
						onadd={() => actions.add(song)}
						onremove={actions.removable(song) ? () => actions.remove(song) : undefined}
						wide
					/>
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
					<FullSongButton {song} />
				</div>
			</div>
		</header>
		<!-- The album's other songs and more by the artist (Trevor, 2026-12-04: "if it is in an album, should show
		     other songs in the album"), beside the lyrics (Trevor, 2026-12-05: "while on a song page, you should be able to see the lyrics"). -->
		<div class="columns songcols">
			<div class="lists">
				{#if album && albumSongs.length}
					<section>
						<div class="sectionhead">
							<h2 dir="auto">{m.browse_on_album({ album: album.title })}</h2>
							{#if albumSongs.length > TOP_SHOWN}
								<!-- Opens the album, so it says so (Trevor, 2026-12-05: "instead of show 16, just say show Album"). -->
								<button class="btn" onclick={() => browsing.open({ kind: 'album', id: album.id })}>{m.browse_show_album()}</button>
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
			<SongLyrics {song} />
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
	/* Loading shapes, at the sizes of what they stand for. */
	.skeltitles {
		flex: 1;
		gap: 0.6rem;
	}
	.eyebrow-skel {
		width: 4rem;
		height: 0.75rem;
	}
	.h1-skel {
		width: 85%;
		height: clamp(1.75rem, 4vw, 2.75rem);
		border-radius: 0.6rem;
	}
	.h2-skel {
		width: 10rem;
		height: 1.25rem;
		margin-bottom: 0.9rem;
	}
	.alltitle-skel {
		width: 14rem;
		height: 2rem;
	}
	.songart {
		flex: none;
		border-radius: 16px;
	}
	.skel.short {
		height: 0.7rem;
	}
	.skelbtn,
	.skel-primary {
		pointer-events: none;
	}
	.skel-primary {
		width: 11rem;
		opacity: 0.35;
	}
	.problem {
		display: flex;
		align-items: center;
		gap: 0.75rem;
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
	/* Plain text flow, so a long album name wraps with the rest of the line instead of standing apart. */
	.line {
		margin: 0;
		color: var(--muted);
		line-height: 1.5;
		text-align: start;
	}
	/* Inline links with the 44px tap height made by padding that does not push the lines apart. */
	.link {
		display: inline;
		padding: 0.7rem 0;
		margin: -0.7rem 0;
		border: 0;
		background: none;
		color: var(--pink);
		font: inherit;
		font-weight: 700;
		text-align: start;
		cursor: pointer;
	}
	.link:hover,
	.link:focus-visible {
		text-decoration: underline;
	}
	/* A link to the page this came from: quieter than the links that stay in Songbird. */
	.link.out {
		color: var(--muted);
		font-weight: 400;
		text-decoration: none;
		white-space: nowrap;
	}
	.link.out :global(svg) {
		margin-inline-start: 0.25rem;
		vertical-align: baseline;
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
	.headline {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
	}
	/* The song page: its lists stacked beside the lyrics. */
	.lists {
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
		min-width: 0;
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
		/* Lyrics come before the lists when they stack (phone mockup). */
		.songcols > :global(.lyrics) {
			order: -1;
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
		.songhero {
			position: relative;
			flex-direction: column;
			align-items: center;
			text-align: center;
			padding: 0;
		}
		.songhero .titles {
			align-items: center;
		}
		.songhero .line {
			text-align: center;
		}
		.eyebrow {
			display: none;
		}
		.actions {
			align-self: stretch;
		}
		/* AddButton's wide button or check fills the row beside the heart and the menu. */
		.actions > :global(.wide) {
			flex: 1;
			justify-content: center;
		}
		.albums {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
</style>
