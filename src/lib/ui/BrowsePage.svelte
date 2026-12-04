<script lang="ts">
	// An artist, album or song page (approved "Add menu and browsing" mockup, Trevor 2026-12-04:
	// https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1#page-browse). On the host screen it fills
	// the main area under the top bar; on guest devices it fills the screen. Back goes to the page
	// before, or back to where browsing started.
	import type { AlbumPage, ArtistPage, SongPage } from '#lib/core/songs/browse.ts';
	import { browsing, loadPage, type BrowseTarget } from '#lib/client/browse.svelte.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import { preview } from '#lib/client/preview.svelte.ts';
	import BrowseAbout from '#lib/ui/BrowseAbout.svelte';
	import PreviewArt from '#lib/ui/PreviewArt.svelte';
	import SongMenu from '#lib/ui/SongMenu.svelte';
	import SongRow from '#lib/ui/SongRow.svelte';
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

	function year(value: number | undefined): string {
		return value ? String(value) : '';
	}

	/** The middle-dot line under a page title, from the parts that are known. */
	function dots(...parts: (string | undefined)[]): string {
		return parts.filter(Boolean).join(' · ');
	}
</script>

<svelte:window bind:innerWidth={width} />

<div class="browsepage" bind:this={root}>
	<button class="btn ghost back" onclick={() => browsing.back()}><ChevronLeft size={20} aria-hidden="true" />{m.browse_back()}</button>
	{#if notice}<p class="notice" role="status" dir="auto">{notice}</p>{/if}

	{#if failed}
		<div class="problem" role="status">
			<span>{m.browse_missing()}</span>
			<button class="btn" onclick={() => retry++}>{m.common_try_again()}</button>
		</div>
	{:else if !loaded}
		<p class="loading" role="status">{m.browse_loading()}</p>
	{:else if loaded.kind === 'artist'}
		{@const { artist, top, albums, albumCount } = loaded.page}
		<header class="hero">
			<span class="pic round" style:--a={artist.colors[0]} style:--b={artist.colors[1]}>
				{#if artist.picture}<img src={artist.picture} alt="" referrerpolicy="no-referrer" />{/if}
			</span>
			<div class="titles">
				<span class="eyebrow">{m.browse_kind_artist()}</span>
				<h1 dir="auto">{artist.name}</h1>
				{#if albumCount}<span class="line">{m.browse_album_count({ count: albumCount })}</span>{/if}
			</div>
		</header>
		<BrowseAbout id={artist.id} name={artist.name} />
		<div class="columns">
			<section>
				<h2>{m.browse_top_songs()}</h2>
				<div class="rows">
					{#each top as song (song.id)}
						<SongRow {song} {actions} line={song.album ?? ''} here="artist" />
					{/each}
				</div>
			</section>
			{#if albums.length}
				<section>
					<h2>{m.browse_albums()}</h2>
					<ul class="albums">
						{#each albums as album (album.id)}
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
				</section>
			{/if}
		</div>
	{:else if loaded.kind === 'album'}
		{@const { album, songs, duration } = loaded.page}
		<header class="hero">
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
		</header>
		<BrowseAbout id={album.id} name={album.title} artist={album.artist} />
		<section>
			<h2>{m.browse_songs()}</h2>
			<div class="rows">
				{#each songs as song, index (song.id)}
					<SongRow {song} {actions} line={song.artist === album.artist ? '' : song.artist} here="album" number={index + 1} />
				{/each}
			</div>
		</section>
	{:else}
		{@const { song, artist, album, more } = loaded.page}
		{@const liked = actions.liked(song)}
		<header class="hero songhero">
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
				<div class="actions">
					{#if actions.host}
						<button class="btn primary" onclick={() => actions.add(song)}><Plus size={20} aria-hidden="true" />{m.song_add_to_queue()}</button>
					{:else}
						<button class="btn primary sing" onclick={() => actions.add(song)}>{m.phone_sing()}</button>
					{/if}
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
		{#if more.length}
			<section>
				<h2 dir="auto">{m.browse_more_by({ artist: artist?.name ?? song.artist })}</h2>
				<div class="rows">
					{#each more as other (other.id)}
						<SongRow song={other} {actions} line={other.album ?? ''} here="artist" />
					{/each}
				</div>
			</section>
		{/if}
	{/if}
</div>

<style>
	.browsepage {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		scroll-margin-top: 6rem;
	}
	.back {
		align-self: flex-start;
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
		gap: 1.5rem;
		padding: 1.25rem 1.5rem;
		border-radius: var(--radius-card);
		background: linear-gradient(135deg, var(--surface-3), var(--surface));
	}
	.songhero {
		align-items: flex-start;
		background: none;
		padding: 0;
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
		grid-template-columns: repeat(auto-fill, minmax(8.5rem, 1fr));
		gap: 0.75rem;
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
		.hero {
			flex-direction: column;
			text-align: center;
			padding: 1rem;
		}
		.hero .pic {
			width: 96px;
			height: 96px;
		}
		.songhero {
			align-items: center;
		}
		.titles {
			align-items: center;
		}
		.eyebrow {
			display: none;
		}
		.line {
			justify-content: center;
		}
		.actions {
			align-self: stretch;
		}
		.sing {
			flex: 1;
		}
		.albums {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
</style>
