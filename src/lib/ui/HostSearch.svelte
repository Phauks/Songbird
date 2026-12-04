<script lang="ts">
	// The host's song search, from the approved host search mockup (2026-12-03,
	// https://claude.ai/artifact/TDPUsCzeaLckqNA3NXXGji). It sits in the top bar of every place
	// (top search mockup, Trevor 2026-12-04: "a search bar at the top that can always search a song";
	// songs only, no settings). Same search as the phones (/api/search); results open below the box,
	// then the host picks one singer or a group and the song joins the queue by the usual fair rotation.
	// "No singer yet" adds it for any phone to take (approved mockup 2026-12-04).
	import { MAX_NAME_LENGTH, MAX_PARTNERS, normalizeName, sameSinger } from '#lib/core/room/queue.ts';
	import type { Song } from '#lib/core/songs/songs.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import { typing } from '#lib/client/keyboard.ts';
	import { language } from '#lib/client/language.svelte.ts';
	import { pad } from '#lib/client/pad-nav.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { Plus, Search, UserPlus, X } from '#lib/ui/icons.ts';
	import { preview } from '#lib/client/preview.svelte.ts';
	import PreviewArt from './PreviewArt.svelte';
	import PreviewTime from './PreviewTime.svelte';

	let { room, known }: { room: RoomConnection | null; known: readonly string[] } = $props();

	let root = $state<HTMLElement | null>(null);
	let box = $state<HTMLInputElement | null>(null);
	/** Results show while the host is searching; Escape or a tap outside hides them. */
	let showing = $state(false);
	const panelId = $props.id();
	let query = $state('');
	let settled = $state('');
	let results = $state<Song[]>([]);
	let searching = $state(false);
	let failed = $state(false);
	let retry = $state(0);
	/** The result being added, by song id. */
	let open = $state<string | null>(null);
	/** Singers picked, lead first. Kept between songs, so a run of songs for one person is quick. */
	let picked = $state<string[]>([]);
	/** The song goes in with no singer yet; any phone can take it. */
	let noSinger = $state(false);
	/** Names typed in "Someone new" tonight, offered beside the room's names. */
	let added = $state<string[]>([]);
	let draft = $state('');
	let status = $state<string | null>(null);

	const names = $derived([...known, ...added.filter((name) => !known.some((other) => sameSinger(other, name)))]);
	const maxSingers = MAX_PARTNERS + 1;

	/** Puts the cursor in the search box; with a controller, opens the controller keyboard too. */
	export function startTyping() {
		if (!box) return;
		showing = true;
		if (pad.active) pad.openKeyboard(box);
		else box.focus();
	}

	// Searches a moment after typing stops and after any input method has finished (docs/languages.md).
	// An empty search gives the catalogue's chart, as on the phones.
	$effect(() => {
		const text = settled.trim();
		void retry;
		searching = true;
		const timer = setTimeout(async () => {
			try {
				const response = await fetch(`/api/search?q=${encodeURIComponent(text)}`);
				const body = (await response.json()) as { songs: Song[]; error?: string };
				if (text !== settled.trim()) return;
				results = body.songs;
				failed = false;
			} catch {
				if (text === settled.trim()) failed = true;
			} finally {
				if (text === settled.trim()) searching = false;
			}
		}, text ? 300 : 0);
		return () => clearTimeout(timer);
	});

	function toggle(name: string) {
		noSinger = false;
		const index = picked.findIndex((other) => sameSinger(other, name));
		if (index >= 0) picked = picked.filter((_, i) => i !== index);
		else if (picked.length < maxSingers) picked = [...picked, name];
	}

	function addName() {
		const name = normalizeName(draft);
		draft = '';
		if (!name) return;
		if (!names.some((other) => sameSinger(other, name))) added = [...added, name];
		noSinger = false;
		if (!picked.some((other) => sameSinger(other, name)) && picked.length < maxSingers) picked = [...picked, name];
	}

	function pickNoSinger() {
		noSinger = !noSinger;
		if (noSinger) picked = [];
	}

	function queueSong(song: Song) {
		if (!room) return;
		preview.stop();
		if (noSinger) {
			room.send({ type: 'enqueue', song, singer: '' });
			status = m.host_search_added_no_singer({ title: song.title });
			open = null;
			return;
		}
		const [singer, ...partners] = picked;
		if (!singer) return;
		room.send({ type: 'enqueue', song, singer, ...(partners.length ? { partners } : {}) });
		status = m.host_search_added({ title: song.title, names: list(picked) });
		open = null;
	}

	function close() {
		showing = false;
		open = null;
		preview.stop();
	}

	function clear() {
		query = '';
		settled = '';
		status = null;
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
		if (showing && root && !root.contains(event.target as Node)) close();
	}

	function list(items: string[]): string {
		return new Intl.ListFormat(language(), { type: 'conjunction' }).format(items);
	}

	const who = $derived(
		noSinger
			? m.host_search_no_singer_note()
			: picked.length === 0
			? m.host_search_pick()
			: picked.length === 1
				? m.host_search_solo({ name: picked[0] })
				: m.host_search_group({ lead: picked[0], others: list(picked.slice(1)) })
	);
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
			{@attach typing({ onsettle: (text) => (settled = text), onenter: () => results[0] && (open = results[0].id) })}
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
	<div class="panel" id={panelId}>
	<span class="label panelhead">{settled.trim() ? m.host_search_songs() : m.host_search_popular()}</span>
	{#if status}<p class="status" role="status" dir="auto">{status}</p>{/if}

	{#if failed}
		<div class="problem" role="status">
			<span>{m.host_search_failed()}</span>
			<button class="btn" onclick={() => retry++}>{m.common_try_again()}</button>
		</div>
	{:else}
		<ul class="results">
			{#each results as song (song.id)}
				<li class:open={open === song.id}>
					<div class="row">
						<PreviewArt {song} />
						<div class="text">
							<strong dir="auto">{song.title}</strong>
							<span dir="auto">{song.artist}</span>
							<PreviewTime id={song.id} />
						</div>
						{#if song.duration}<span class="len">{formatDuration(song.duration)}</span>{/if}
						{#if open !== song.id}
							<button class="btn" aria-label={m.host_search_add_label({ title: song.title })} onclick={() => (open = song.id)}>
								<Plus size={16} aria-hidden="true" />{m.host_search_add()}
							</button>
						{/if}
					</div>
					{#if open === song.id}
						<div class="who">
							<span class="label" id="who-{song.id}">{m.host_search_who()}</span>
							<div class="chips" role="group" aria-labelledby="who-{song.id}">
								<button class="chip" class:selected={noSinger} aria-pressed={noSinger} onclick={pickNoSinger}>{m.no_singer_yet()}</button>
								{#each names as name (name)}
									{@const at = picked.findIndex((other) => sameSinger(other, name))}
									<button
										class="chip"
										class:selected={at >= 0}
										aria-pressed={at >= 0}
										disabled={at < 0 && picked.length >= maxSingers}
										onclick={() => toggle(name)}
										dir="auto"
									>
										{#if at >= 0}<span class="order">{at + 1}</span>{/if}{name}
									</button>
								{/each}
							</div>
							<div class="new">
								<input
									bind:value={draft}
									{@attach typing({ onenter: addName, maxGraphemes: MAX_NAME_LENGTH })}
									placeholder={m.host_search_new_placeholder()}
									aria-label={m.host_search_new_placeholder()}
								/>
								<button class="btn" disabled={!draft.trim()} onclick={addName}><UserPlus size={16} aria-hidden="true" />{m.host_search_new_add()}</button>
							</div>
							<div class="foot">
								<span class="note" dir="auto">{who}</span>
								<button class="btn ghost" onclick={() => (open = null)}>{m.common_cancel()}</button>
								<button class="btn primary" disabled={picked.length === 0 && !noSinger} onclick={() => queueSong(song)}>
									<Plus size={16} aria-hidden="true" />{m.host_search_queue()}
								</button>
							</div>
						</div>
					{/if}
				</li>
			{:else}
				<li class="empty">{searching ? m.host_search_searching() : m.host_search_none({ query })}</li>
			{/each}
		</ul>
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
	.results li {
		padding: 0.5rem 0.6rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.results li.open {
		outline: 2px solid var(--accent);
		outline-offset: -1px;
	}
	.results li.empty {
		color: var(--muted);
		background: none;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.7rem;
	}
	.text {
		flex: 1;
		display: flex;
		flex-direction: column;
		line-height: 1.25;
	}
	.text span,
	.len {
		color: var(--muted);
		font-size: 0.9rem;
	}
	.len {
		white-space: nowrap;
	}
	.who {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		margin-top: 0.6rem;
		padding-top: 0.6rem;
		border-top: 1px solid var(--border);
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
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		min-height: var(--tap);
	}
	.order {
		display: inline-grid;
		place-items: center;
		min-width: 18px;
		height: 18px;
		border-radius: 9px;
		background: var(--accent);
		color: var(--accent-ink);
		font: 700 0.75rem var(--font-display);
	}
	.new {
		display: flex;
		gap: 0.4rem;
	}
	.new input {
		flex: 1;
		min-height: var(--tap);
		padding: 0 0.7rem;
		border-radius: var(--radius);
		border: 1px solid var(--border);
		background: var(--bg);
	}
	.foot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}
	.note {
		flex: 1;
		color: var(--muted);
		font-size: var(--text-note);
	}
</style>
