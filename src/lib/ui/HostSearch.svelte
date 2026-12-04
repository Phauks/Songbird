<script lang="ts">
	// The host's song search, from the approved host search mockup (2026-12-03,
	// https://claude.ai/artifact/TDPUsCzeaLckqNA3NXXGji). It sits in the top bar of every place
	// (top search mockup, Trevor 2026-12-04: "a search bar at the top that can always search a song";
	// songs only, no settings). Same search as guest devices (/api/search). From the "Add menu and
	// browsing" mockup (Trevor 2026-12-04, https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1#page-browse):
	// + adds a song at once with no singer yet (picked later in the queue), "..." holds the rest,
	// and All, Songs, Artists and Albums chips show artists and albums too, which open their pages.
	import type { Song } from '#lib/core/songs/songs.ts';
	import type { BrowseResults } from '#lib/core/songs/browse.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { typing } from '#lib/client/keyboard.ts';
	import { browsing, findBrowse } from '#lib/client/browse.svelte.ts';
	import { hostActions } from '#lib/client/song-actions.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { Search, X } from '#lib/ui/icons.ts';
	import { preview } from '#lib/client/preview.svelte.ts';
	import BrowseCards from './BrowseCards.svelte';
	import SongRow from './SongRow.svelte';

	let { room }: { room: RoomConnection | null } = $props();

	type Show = 'all' | 'songs' | 'artists' | 'albums';
	const SHOWS: { show: Show; label: () => string }[] = [
		{ show: 'all', label: m.browse_all },
		{ show: 'songs', label: m.browse_songs },
		{ show: 'artists', label: m.browse_artists },
		{ show: 'albums', label: m.browse_albums }
	];

	let root = $state<HTMLElement | null>(null);
	let box = $state<HTMLInputElement | null>(null);
	/** Results show while the host is searching; Escape or a tap outside hides them. */
	let showing = $state(false);
	const panelId = $props.id();
	let query = $state('');
	let settled = $state('');
	let results = $state<Song[]>([]);
	let found = $state<BrowseResults>({ artists: [], albums: [] });
	let show = $state<Show>('all');
	let searching = $state(false);
	let failed = $state(false);
	let retry = $state(0);
	let panel = $state<HTMLElement | null>(null);
	/** The words whose results are showing, so a new search starts at the top of the list (Trevor, 2026-12-04). */
	let shown = '';

	const actions = hostActions(() => room, (text) => browsing.say(text));
	const typed = $derived(settled.trim());

	/** Puts the cursor in the search box. */
	export function startTyping() {
		if (!box) return;
		showing = true;
		box.focus();
	}

	// Searches a moment after typing stops and after any input method has finished (docs/languages.md).
	// An empty search gives the catalogue's chart, as on guest devices.
	$effect(() => {
		const text = typed;
		void retry;
		searching = true;
		const timer = setTimeout(async () => {
			try {
				const response = await fetch(`/api/search?q=${encodeURIComponent(text)}`);
				const body = (await response.json()) as { songs: Song[]; error?: string };
				if (text !== typed) return;
				results = body.songs;
				failed = false;
				if (text !== shown) panel?.scrollTo({ top: 0 });
				shown = text;
			} catch {
				if (text === typed) failed = true;
			} finally {
				if (text === typed) searching = false;
			}
		}, text ? 300 : 0);
		return () => clearTimeout(timer);
	});

	// Artists and albums for the same words; none for the chart.
	$effect(() => {
		const text = typed;
		found = { artists: [], albums: [] };
		if (!text) return;
		const timer = setTimeout(async () => {
			const answer = await findBrowse(text);
			if (answer && text === typed) found = answer;
		}, 300);
		return () => clearTimeout(timer);
	});

	function close() {
		showing = false;
		preview.stop();
	}

	function clear() {
		query = '';
		settled = '';
		show = 'all';
		box?.focus();
	}

	/** "/" anywhere but a text box jumps to the search, as on many sites. */
	function onWindowKey(event: KeyboardEvent) {
		const target = event.target as HTMLElement | null;
		if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
		if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
		event.preventDefault();
		startTyping();
	}

	function onWindowPointer(event: PointerEvent) {
		// A tap in an open song menu's bottom panel is still part of the search.
		if (showing && root && !root.contains(event.target as Node)) close();
	}
</script>

<svelte:window onkeydown={onWindowKey} onpointerdown={onWindowPointer} />

<div class="topsearch" role="search" bind:this={root}>
	<label class="box">
		<Search size={20} color="var(--muted)" aria-hidden="true" />
		<span class="visually-hidden">{m.host_search_label()}</span>
		<input
			type="search"
			bind:this={box}
			bind:value={query}
			{@attach typing({ onsettle: (text) => (settled = text) })}
			onfocus={() => (showing = true)}
			onkeydown={(event) => {
				// Escape hides the results and keeps the words typed (a search box would clear them).
				if (event.key !== 'Escape') return;
				event.preventDefault();
				close();
				box?.blur();
			}}
			oninput={() => (showing = true)}
			enterkeyhint="search"
			placeholder={m.host_search_label()}
			aria-controls={panelId}
		/>
		{#if query}
			<button class="clear" aria-label={m.host_search_clear()} onclick={clear}><span class="dot"><X size={16} strokeWidth={2.5} aria-hidden="true" /></span></button>
		{:else}
			<kbd aria-hidden="true">/</kbd>
		{/if}
	</label>

	{#if showing}
	<div class="panel" id={panelId} bind:this={panel}>
	{#if typed}
		<div class="chips" role="group" aria-label={m.browse_show()}>
			{#each SHOWS as item (item.show)}
				<button class="chip" class:selected={show === item.show} aria-pressed={show === item.show} onclick={() => (show = item.show)}>{item.label()}</button>
			{/each}
		</div>
	{/if}
	{#if browsing.notice && !browsing.current}<p class="status" role="status" dir="auto">{browsing.notice}</p>{/if}

	{#if typed && show === 'all' && (found.artists.length || found.albums.length)}
		<BrowseCards artists={found.artists.slice(0, 1)} albums={found.albums.slice(0, found.artists.length ? 2 : 3)} row onopen={close} />
	{:else if typed && show === 'artists'}
		{#if found.artists.length}<BrowseCards artists={found.artists} albums={[]} onopen={close} />{:else}<p class="empty">{m.browse_no_artists({ query: typed })}</p>{/if}
	{:else if typed && show === 'albums'}
		{#if found.albums.length}<BrowseCards artists={[]} albums={found.albums} onopen={close} />{:else}<p class="empty">{m.browse_no_albums({ query: typed })}</p>{/if}
	{/if}

	{#if show === 'all' || show === 'songs' || !typed}
		<span class="label panelhead">{typed ? m.host_search_songs() : m.host_search_popular()}</span>
		{#if failed}
			<div class="problem" role="status">
				<span>{m.host_search_failed()}</span>
				<button class="btn" onclick={() => retry++}>{m.common_try_again()}</button>
			</div>
		{:else}
			<ul class="results">
				{#each results as song (song.id)}
					<li><SongRow {song} {actions} line={song.album ? m.song_line_album({ artist: song.artist, album: song.album }) : song.artist} onopen={close} /></li>
				{:else}
					<li class="empty">{searching ? m.host_search_searching() : m.host_search_none({ query })}</li>
				{/each}
			</ul>
		{/if}
	{/if}
	</div>
	{/if}
</div>

<style>
	.topsearch {
		position: relative;
		flex: 1;
		min-width: 0;
	}
	.box {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: 52px;
		padding: 0 0.5rem 0 0.9rem;
		border: 2px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.box:focus-within {
		border-color: var(--accent);
	}
	.box input::-webkit-search-cancel-button,
	.box input::-webkit-search-decoration {
		-webkit-appearance: none;
		appearance: none;
	}
	kbd {
		display: grid;
		place-items: center;
		min-width: 26px;
		height: 26px;
		margin-inline-end: 0.3rem;
		border: 1px solid var(--border-strong);
		border-radius: 8px;
		color: var(--muted);
		font: inherit;
		font-size: var(--text-small);
	}
	/* No keyboard shortcut hint on touch screens. */
	@media (hover: none) {
		kbd {
			display: none;
		}
	}
	.panel {
		position: absolute;
		top: calc(100% + 8px);
		inset-inline: 0;
		z-index: 30;
		max-height: min(36rem, calc(100dvh - 9rem));
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		padding: 0.75rem;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-card);
		background: var(--surface);
		box-shadow: 0 18px 48px var(--scrim);
	}
	.panelhead {
		padding: 0.2rem 0.3rem 0;
	}
	/* The clear button: a small round mark inside the box, with a full-size tap area. */
	.clear {
		display: grid;
		place-items: center;
		flex: none;
		width: var(--tap);
		height: var(--tap);
		padding: 0;
		border: none;
		background: none;
		color: var(--muted);
		cursor: pointer;
	}
	.clear .dot {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 50%;
		background: var(--border);
		transition:
			background 0.15s,
			color 0.15s;
	}
	.clear:hover .dot,
	.clear:focus-visible .dot {
		background: var(--accent-soft);
		color: var(--text);
	}
	.clear:focus-visible {
		outline: none;
	}
	.clear:focus-visible .dot {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.box input {
		flex: 1;
		min-width: 0;
		min-height: var(--tap);
		border: none;
		background: none;
		font-size: 1.05rem;
		outline: none;
	}
	.status {
		margin: 0;
		color: var(--gold);
	}
	.problem {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		color: var(--muted);
	}
	.results {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.empty {
		margin: 0;
		padding: 0.5rem 0.6rem;
		color: var(--muted);
	}
	.label {
		font-weight: 700;
		color: var(--text-soft);
		font-size: 0.9rem;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.chip {
		min-height: var(--tap);
	}
</style>
