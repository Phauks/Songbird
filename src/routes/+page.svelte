<script lang="ts">
	// Phone remote for guests, built from the approved Phone mockup (2026-12-03).
	import { onDestroy, onMount } from 'svelte';
	import Logo from '#lib/brand/Logo.svelte';
	import { REACTIONS } from '#lib/core/protocol.ts';
	import { MAX_NAME_LENGTH, normalizeName, sameSinger, secondsUntil, singersOf } from '#lib/core/queue.ts';
	import type { Song } from '#lib/core/songs.ts';
	import { deviceId, formatWait, ordinal, RoomConnection, savedName, saveName } from '#lib/client/room.svelte.ts';
	import CheerIcon from '#lib/ui/CheerIcon.svelte';
	import { CHEERS } from '#lib/ui/cheers.ts';
	import { wordsFor } from '#lib/core/problems.ts';
	import { SongMapFetch } from '#lib/client/song-map.svelte.ts';
	import { breakAt, countInAt, skipOffer } from '#lib/core/trim.ts';
	import { FastForward, Heart, History, Search, TriangleAlert, X } from '#lib/ui/icons.ts';
	import PhoneLibrary from '#lib/ui/PhoneLibrary.svelte';
	import RecapPhone from '#lib/ui/RecapPhone.svelte';
	import SongArt from '#lib/ui/SongArt.svelte';
	import PhoneMic from '#lib/ui/PhoneMic.svelte';
	import PhonePhoto from '#lib/ui/PhonePhoto.svelte';
	import ImagePlus from '@lucide/svelte/icons/image-plus';
	import MicIcon from '@lucide/svelte/icons/mic';
	import { MicInput } from '#lib/client/mic-input.ts';
	import { phoneMicId } from '#lib/core/room.ts';
	import { scoringOn } from '#lib/core/live-score.ts';
	import AboutSong from '#lib/ui/AboutSong.svelte';
	import Info from '@lucide/svelte/icons/info';
	import { SongFacts } from '#lib/client/facts.svelte.ts';

	type Browse = 'popular' | 'duets';
	/** Search, Favorites and Sung before (approved favorites mockup, 2026-12-03). */
	type Tab = 'search' | 'favorites' | 'sung';
	let tab = $state<Tab>('search');
	/** The recap this phone has closed, so Done keeps it away until the next night's. */
	let closedRecap = $state<string | null>(null);

	let name = $state('');
	let draftName = $state('');
	let device = $state('');
	let room = $state<RoomConnection | null>(null);
	let query = $state('');
	let browse = $state<Browse>('popular');
	let results = $state<Song[]>([]);
	let searching = $state(false);
	let searchError = $state<string | null>(null);
	/** Bumped by "Try again" so the search runs again (errors mockup, 2026-12-03). */
	let searchTry = $state(0);
	const searchDown = wordsFor({ id: 'search', code: 'search-down', at: 0 }, 'guest');
	let notice = $state<string | null>(null);
	let noticeTimer: ReturnType<typeof setTimeout> | undefined;

	onMount(() => {
		device = deviceId();
		name = savedName();
		draftName = name;
		if (name) join();
	});
	onDestroy(() => room?.close());

	function join() {
		room?.close();
		room = new RoomConnection('guest', { name, deviceId: device });
		room.connect();
	}

	function submitName(event: SubmitEvent) {
		event.preventDefault();
		const clean = normalizeName(draftName);
		if (!clean) return;
		name = clean;
		saveName(clean);
		join();
	}

	// Searches on the room server (Deezer, with sample songs as a fallback), a moment after typing stops.
	$effect(() => {
		const text = query.trim();
		void searchTry;
		if (!name) return;
		searching = true;
		const timer = setTimeout(async () => {
			try {
				const response = await fetch(`/api/search?q=${encodeURIComponent(text)}`);
				const body = (await response.json()) as { songs: Song[]; error?: string };
				if (text !== query.trim()) return;
				results = body.songs;
				searchError = body.error ?? null;
			} catch {
				if (text === query.trim()) searchError = 'Could not reach the room. Trying again soon.';
			} finally {
				if (text === query.trim()) searching = false;
			}
		}, text ? 300 : 0);
		return () => clearTimeout(timer);
	});

	const live = $derived(room?.state ?? null);
	const mine = $derived(
		live
			? live.queue
					.map((entry, index) => ({ entry, index }))
					.filter(({ entry }) => (entry.deviceId ? entry.deviceId === device : sameSinger(entry.singer, name)))
			: []
	);
	const singing = $derived(live?.nowPlaying ?? null);
	// The singer's own view of intros and breaks (trim Phone mockup, approved 2026-12-03).
	const onStage = $derived(!!singing && !!name && singersOf(singing).some((n) => sameSinger(n, name)));
	const songMap = new SongMapFetch();
	$effect(() => songMap.follow(onStage ? singing?.song.id : null));
	const songTime = $derived(room?.songTime ?? 0);
	const running = $derived(onStage && !!live?.playback && live.playback.pausedAt === null && songTime >= 0);
	const myCount = $derived(running && songMap.map && live ? countInAt(songMap.map, live.trim, songTime) : null);
	const myBreak = $derived(running && songMap.map && live ? breakAt(songMap.map, live.trim, songTime) : null);
	const myOffer = $derived(
		running && songMap.map && live?.trim.phoneSkips ? skipOffer(songMap.map, live.trim, songTime) : null
	);
	let micOpen = $state(false);
	let photoOpen = $state(false);
	/** Phones can be scoring mics only while the host has scoring and phone mics on. */
	const phonesOn = $derived(!!live && scoringOn(live.scoring) && live.scoring.phoneMics);
	$effect(() => {
		if (!phonesOn) micOpen = false;
	});
	/** Phones may only use a mic on a secure page: the room's https address from the tunnel. */
	let micAllowed = $state(false);
	onMount(() => (micAllowed = MicInput.available()));
	const hasMic = $derived(!!live?.mics.some((m) => m.id === phoneMicId(device || 'none')));

	// "About this song" (approved song facts mockup, 2026-12-03), when the host allows it.
	const songFacts = new SongFacts();
	let showAbout = $state(false);
	const aboutOn = $derived(!!singing && !!live?.facts.phone);
	$effect(() => void songFacts.load(aboutOn ? (singing?.song.id ?? null) : null));
	$effect(() => {
		if (!aboutOn) showAbout = false;
	});

	function waitText(index: number, id: string): string {
		if (!live || !room) return '';
		const seconds = secondsUntil(live, id, room.now) ?? 0;
		const place = index === 0 ? "You're next" : `${ordinal(index + 1)} in line`;
		return `${place} · ${formatWait(seconds)}`;
	}

	function flash(text: string) {
		notice = text;
		clearTimeout(noticeTimer);
		noticeTimer = setTimeout(() => (notice = null), 3000);
	}

	function sing(song: Song) {
		room?.send({ type: 'enqueue', song, singer: name });
		flash(`Added ${song.title}.`);
	}

	const library = $derived(room?.library ?? null);
	const recap = $derived(library?.recap && library.recap.nightId !== closedRecap ? library.recap : null);
	/** Whether this person has hearted a song (favorites are shared, each heart has a name). */
	function hearted(song: Song): boolean {
		return !!library?.favorites.some(
			(favorite) =>
				(favorite.song.id === song.id || (!!song.isrc && favorite.song.isrc === song.isrc)) &&
				favorite.by.some((other) => sameSinger(other, name))
		);
	}

	function heart(song: Song, on: boolean) {
		room?.send({ type: 'favorite', song, on });
		flash(on ? `Added ${song.title} to favorites.` : `Removed ${song.title} from your favorites.`);
	}
</script>

<svelte:head><title>Songbird</title></svelte:head>

<div class="phone">
	<header>
		<span class="brand"><Logo size={22} /></span>
		{#if name && live}
			<span class="who">
				Room {live.code} · singing as
				<button class="link" onclick={() => (name = '')} aria-label="Change your name, now {name}"><strong>{name}</strong></button>
			</span>
		{/if}
	</header>

	{#if !name}
		<form class="join card" onsubmit={submitName}>
			<span class="eyebrow">Join the room</span>
			<label for="name">What should the screen call you?</label>
			<input id="name" bind:value={draftName} maxlength={MAX_NAME_LENGTH} autocomplete="nickname" placeholder="Your name" />
			<button class="btn primary" type="submit" disabled={!normalizeName(draftName)}>Join</button>
		</form>
	{:else if recap && library}
		<main>
			<RecapPhone {recap} {library} {name} onheart={heart} onclose={() => (closedRecap = recap.nightId)} />
		</main>
	{:else if showAbout && singing && live}
		<AboutSong entry={singing} facts={songFacts} hidden={live.hiddenFacts} onclose={() => (showAbout = false)} />
	{:else}
		<main>
			{#if aboutOn && singing}
				<button class="playing" onclick={() => (showAbout = true)}>
					<SongArt song={singing.song} />
					<span class="text">
						<span class="eyebrow">Now playing</span>
						<strong>{singing.song.title}</strong>
					</span>
					<span class="about-link"><Info size={18} aria-hidden="true" />About this song</span>
				</button>
			{/if}

			{#if onStage && singing && (myBreak || myCount || myOffer)}
				<section class="yours" aria-label="Your song">
					<span class="eyebrow">You're singing</span>
					<strong>{singing.song.title}</strong>
					{#if myCount}
						<span class="gap">Get ready</span>
						<div class="dots" aria-label="Singing starts in {myCount.count - myCount.lit + 1} beats">
							{#each Array.from({ length: myCount.count }, (_, i) => i) as i (i)}<span class:lit={i < myCount.lit}></span>{/each}
						</div>
					{:else if myBreak}
						<span class="gap">{myBreak.kind === 'intro' ? 'Intro' : 'Instrumental'}</span>
						<span class="until"><strong>{Math.ceil(myBreak.remaining)} s</strong> until you sing</span>
					{/if}
					{#if myOffer}
						<button class="btn primary" onclick={() => room?.send({ type: 'skip' })}>
							<FastForward size={20} aria-hidden="true" />
							{myOffer.kind === 'intro' ? 'Skip intro' : 'Skip break'}
						</button>
						<span class="hint">Jumps to just before your next line.</span>
					{/if}
				</section>
			{/if}

			{#if !room?.connected}
				<p class="status" role="status">{room?.everConnected ? 'Reconnecting to the room…' : 'Connecting to the room…'}</p>
			{/if}

			{#if live && phonesOn}
				<section class="micbox" aria-label="Scoring mic">
					<MicIcon size={22} aria-hidden="true" />
					<div class="text">
						<strong>{hasMic ? 'This phone is your mic' : 'Sing into this phone'}</strong>
						{#if micAllowed}
							<span>Your pitch is scored on the TV. Only numbers are sent, never your voice.</span>
						{:else if live.join.remote}
							<span>Open <a href={live.join.remote}>{live.join.remote.replace(/^https:\/\//, '')}</a> on this phone to use it as a mic.</span>
						{:else}
							<span>Phones can be mics once the host turns on "Let guests join from anywhere", which gives the secure address phones need.</span>
						{/if}
					</div>
					{#if micAllowed}<button class="btn primary" onclick={() => (micOpen = true)}>{hasMic ? 'Open' : 'Use'}</button>{/if}
				</section>
			{/if}

			{#if live?.display.guestPhotos}
				<section class="micbox" aria-label="Guest photos">
					<ImagePlus size={22} aria-hidden="true" />
					<div class="text">
						<strong>Send a photo to the TV</strong>
						<span>The host sees it first and chooses what goes on the stage.</span>
					</div>
					<button class="btn primary" onclick={() => (photoOpen = true)}>Send</button>
				</section>
			{/if}

			{#if photoOpen && live?.display.guestPhotos}
				<PhonePhoto {name} {device} onclose={() => (photoOpen = false)} />
			{/if}

			{#if micOpen && phonesOn && room}
				<PhoneMic {room} {name} onclose={() => (micOpen = false)} />
			{/if}

			{#if mine.length}
				<section class="mine" aria-labelledby="mine-title">
					<span id="mine-title" class="eyebrow">Your songs</span>
					{#each mine as { entry, index } (entry.id)}
						<div class="row">
							<SongArt song={entry.song} />
							<div class="text">
								<strong>{entry.song.title}</strong>
								<span class:next={index === 0}>{waitText(index, entry.id)}</span>
							</div>
							<button
								class="btn ghost icon"
								aria-label="Remove {entry.song.title}"
								onclick={() => room?.send({ type: 'remove', entryId: entry.id })}
							>
								<X size={18} aria-hidden="true" />
							</button>
						</div>
					{/each}
				</section>
			{/if}

			<div class="tabs" role="group" aria-label="Find a song">
				<button class:selected={tab === 'search'} aria-pressed={tab === 'search'} onclick={() => (tab = 'search')}>
					<Search size={18} aria-hidden="true" />Search
				</button>
				<button class:selected={tab === 'favorites'} aria-pressed={tab === 'favorites'} onclick={() => (tab = 'favorites')}>
					<Heart size={18} fill={tab === 'favorites' ? 'currentColor' : 'none'} aria-hidden="true" />Favorites
				</button>
				<button class:selected={tab === 'sung'} aria-pressed={tab === 'sung'} onclick={() => (tab = 'sung')}>
					<History size={18} aria-hidden="true" />Sung before
				</button>
			</div>

			{#if tab !== 'search'}
				<PhoneLibrary {library} {tab} {name} now={room?.now ?? Date.now()} onsing={sing} onheart={heart} />
			{:else}
			<label class="search">
				<Search size={20} color="var(--muted)" aria-hidden="true" />
				<span class="visually-hidden">Search songs</span>
				<input type="search" bind:value={query} placeholder="Search songs or artists" />
			</label>

			<div class="chips" role="group" aria-label="Browse">
				<button class="chip" class:selected={browse === 'popular'} onclick={() => (browse = 'popular')}>{query.trim() ? 'Results' : 'Popular now'}</button>
				<button class="chip" class:selected={browse === 'duets'} onclick={() => (browse = 'duets')}>Duets</button>
			</div>

			{#if browse === 'duets'}
				<p class="empty">Duet picks are coming. To sing one now, queue the song and the host can add your partner.</p>
			{:else if searchError}
				<div class="problem" role="status">
					<strong><TriangleAlert size={18} color="#f5c06b" aria-hidden="true" />{searchDown?.title}</strong>
					<span>{searchDown?.fix}</span>
					<button class="btn" onclick={() => searchTry++}>Try again</button>
				</div>
			{:else}
				<ul class="songs">
					{#each results as song (song.id)}
						<li>
							<SongArt {song} />
							<div class="text">
								<strong>{song.title}</strong>
								<span>{song.artist}</span>
							</div>
							<button
								class="heart"
								class:on={hearted(song)}
								aria-pressed={hearted(song)}
								aria-label={hearted(song) ? `Remove ${song.title} from your favorites` : `Add ${song.title} to favorites`}
								onclick={() => heart(song, !hearted(song))}
							>
								<Heart size={22} fill={hearted(song) ? 'currentColor' : 'none'} aria-hidden="true" />
							</button>
							<button class="btn primary" onclick={() => sing(song)} aria-label="Sing {song.title}">Sing</button>
						</li>
					{:else}
						<li class="empty">{searching ? 'Searching…' : `No songs match "${query}".`}</li>
					{/each}
				</ul>
			{/if}
			{/if}
		</main>

		<nav class="cheer" aria-label="Cheer for the singer">
			<span>{singing ? `Cheer for ${singing.singer}` : 'Cheers show on the TV during a song'}</span>
			<div>
				{#each REACTIONS as reaction (reaction)}
					<button
						aria-label={CHEERS[reaction].label}
						style:color={CHEERS[reaction].color}
						disabled={!singing}
						onclick={() => room?.send({ type: 'react', reaction, from: name })}
					>
						<CheerIcon {reaction} />
					</button>
				{/each}
			</div>
		</nav>
	{/if}

	{#if notice || room?.error}
		<p class="toast" role="status">{room?.error ?? notice}</p>
	{/if}
</div>

<style>
	.yours {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 16px;
		border-radius: 16px;
		background: linear-gradient(135deg, #2b1d55, #1b1236);
		border: 1px solid #4b3575;
	}
	.yours .gap {
		font-size: 14px;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--muted);
	}
	.yours .until {
		font-size: 16px;
		color: var(--muted);
	}
	.yours .until strong {
		font-size: 28px;
		color: var(--text);
	}
	.yours .dots {
		display: flex;
		gap: 14px;
	}
	/* Dots only light, never pulse, so they suit Reduce motion. */
	.yours .dots span {
		width: 22px;
		height: 22px;
		border-radius: 50%;
		border: 2px solid #49b6ff;
		opacity: 0.35;
	}
	.yours .dots span.lit {
		opacity: 1;
		background: #49b6ff;
	}
	.yours .btn {
		min-height: var(--tap);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
	}
	.yours .hint {
		font-size: 13px;
		color: var(--muted);
	}
	.micbox {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 14px 16px;
		border-radius: 16px;
		background: linear-gradient(135deg, #3a1a5c, #24143d);
		border: 1px solid #4b3575;
	}
	.micbox .text {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.micbox span {
		font-size: 14px;
		color: var(--muted);
		overflow-wrap: anywhere;
	}
	.playing {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		min-height: var(--tap);
		padding: 10px 12px;
		border-radius: 14px;
		border: 1px solid var(--border);
		background: var(--surface);
		color: var(--text);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.playing .text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.playing strong {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.about-link {
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 14px;
		color: var(--pink);
	}
	.phone {
		min-height: 100dvh;
		max-width: 520px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
	}
	header {
		padding: 20px 18px 12px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.brand {
		display: flex;
	}
	.who {
		font-size: 14px;
		color: var(--muted);
		text-align: right;
	}
	.link {
		background: none;
		border: none;
		padding: 0;
		min-height: var(--tap);
		color: var(--text);
		text-decoration: underline dotted;
	}
	main {
		flex: 1;
		padding: 0 18px 12px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.join {
		margin: 24px 18px;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.join input {
		min-height: 48px;
		padding: 0 14px;
		border-radius: 14px;
		border: 1px solid var(--border);
		background: var(--surface-2);
		font-size: 18px;
	}
	.status {
		margin: 0;
		color: var(--gold);
	}
	.mine {
		padding: 14px;
		border-radius: 16px;
		background: linear-gradient(135deg, #3a1a5c, #24143d);
		border: 1px solid var(--border-strong);
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.row,
	.songs li {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.text strong {
		font-size: 16px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.text span {
		font-size: 14px;
		color: var(--muted);
	}
	.text span.next {
		color: var(--gold);
	}
	.search {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 48px;
		padding: 0 14px;
		border-radius: 14px;
		background: var(--surface);
		border: 1px solid var(--border);
	}
	.search input {
		flex: 1;
		min-height: var(--tap);
		border: none;
		background: transparent;
		font-size: 16px;
		outline: none;
	}
	.tabs {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 6px;
		padding: 4px;
		border-radius: 14px;
		background: var(--surface);
		border: 1px solid var(--border);
	}
	.tabs button {
		min-height: var(--tap);
		padding: 0 4px;
		border: none;
		border-radius: 10px;
		background: transparent;
		color: var(--muted);
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		font-size: 13px;
		white-space: nowrap;
	}
	.tabs button.selected {
		background: var(--accent-soft);
		color: var(--pink);
		font-weight: 700;
	}
	.heart {
		flex: none;
		width: var(--tap);
		height: var(--tap);
		border: none;
		border-radius: 10px;
		background: transparent;
		color: var(--muted);
		display: grid;
		place-items: center;
	}
	.heart.on {
		color: var(--accent);
	}
	.chips {
		display: flex;
		gap: 8px;
		overflow-x: auto;
		scrollbar-width: none;
	}
	.songs {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.songs li {
		padding: 8px;
		border-radius: 12px;
		background: var(--surface);
	}
	.songs .text strong {
		font-size: 15px;
	}
	.songs .text span {
		font-size: 13px;
	}
	.empty {
		color: var(--muted);
		margin: 8px 0;
	}
	.songs li.empty {
		background: none;
	}
	.cheer {
		position: sticky;
		bottom: 0;
		padding: 12px 18px calc(16px + env(safe-area-inset-bottom));
		border-top: 1px solid #2a1b45;
		background: var(--bg);
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.cheer span {
		font-size: 13px;
		color: var(--muted);
	}
	.cheer div {
		display: flex;
		justify-content: space-between;
	}
	.cheer button {
		width: 56px;
		height: 52px;
		border-radius: 14px;
		border: 1px solid var(--border);
		background: var(--surface);
		display: grid;
		place-items: center;
	}
	.cheer button:active:not(:disabled) {
		transform: scale(0.94);
	}
	.toast {
		position: fixed;
		left: 50%;
		bottom: 120px;
		transform: translateX(-50%);
		margin: 0;
		padding: 10px 16px;
		border-radius: 999px;
		background: var(--surface-3);
		border: 1px solid var(--border-strong);
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
		max-width: calc(100% - 32px);
	}
	.problem {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.6rem;
		padding: 1rem;
		border-radius: var(--radius);
		background: var(--surface);
		border: 1px solid var(--border);
	}
	.problem strong {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.problem span {
		color: var(--text-soft);
	}
</style>
