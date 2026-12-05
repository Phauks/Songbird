<script lang="ts">
	import { followNewBuilds } from '#lib/client/new-builds.svelte.ts';
	import { songPlaying } from '#lib/core/updates/reload.ts';
	// Phone remote for guests, built from the approved Phone mockup (2026-12-03).
	import { onDestroy, onMount } from 'svelte';
	import BrandBar from '#lib/ui/kit/BrandBar.svelte';
	import { REACTIONS } from '#lib/core/room/protocol.ts';
	import { MAX_NAME_LENGTH, normalizeName, sameSinger, secondsUntil, singersOf, type QueueEntry } from '#lib/core/room/queue.ts';
	import type { Song } from '#lib/core/songs/songs.ts';
	import { deviceId, formatWait, RoomConnection, savedName, saveName } from '#lib/client/room.svelte.ts';
	import { typing } from '#lib/client/keyboard.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
	import CheerIcon from '#lib/ui/CheerIcon.svelte';
	import { CHEERS } from '#lib/ui/cheers.ts';
	import { wordsFor } from '#lib/client/problem-words.ts';
	import { SongMapFetch } from '#lib/client/song-map.svelte.ts';
	import { breakAt, countInAt, skipOffer } from '#lib/core/playback/trim.ts';
	import { Compass, FastForward, Heart, History, Search, TriangleAlert, X } from '#lib/ui/icons.ts';
	import LanguagePicker from '#lib/ui/LanguagePicker.svelte';
	import PhoneLibrary from '#lib/ui/PhoneLibrary.svelte';
	import PhoneForYou from '#lib/ui/PhoneForYou.svelte';
	import PhoneOpenSongs from '#lib/ui/PhoneOpenSongs.svelte';
	import RecapPhone from '#lib/ui/RecapPhone.svelte';
	import SongArt from '#lib/ui/SongArt.svelte';
	import { preview } from '#lib/client/preview.svelte.ts';
	import SongRow from '#lib/ui/SongRow.svelte';
	import SavePlaylistSheet from '#lib/ui/SavePlaylistSheet.svelte';
	import BrowseCards from '#lib/ui/BrowseCards.svelte';
	import BrowseBack from '#lib/ui/BrowseBack.svelte';
	import BrowseView from '#lib/ui/BrowseView.svelte';
	import Discover from '#lib/ui/Discover.svelte';
	import GuestForYou from '#lib/ui/GuestForYou.svelte';
	import { browsing, findBrowse } from '#lib/client/browse.svelte.ts';
	import { guestActions } from '#lib/client/song-actions.ts';
	import type { BrowseResults } from '#lib/core/songs/browse.ts';
	import PhoneMic from '#lib/ui/PhoneMic.svelte';
	import PhoneParts from '#lib/ui/PhoneParts.svelte';
	import PhonePhoto from '#lib/ui/PhonePhoto.svelte';
	import ImagePlus from '@lucide/svelte/icons/image-plus';
	import MicIcon from '@lucide/svelte/icons/mic';
	import { MicInput } from '#lib/client/mic-input.ts';
	import { phoneMicId } from '#lib/core/room/room.ts';
	import { scoringOn } from '#lib/core/singing/live-score.ts';
	import AboutSong from '#lib/ui/AboutSong.svelte';
	import Info from '@lucide/svelte/icons/info';
	import { SongFacts } from '#lib/client/facts.svelte.ts';
	import { install } from '#lib/client/install.svelte.ts';
	import { installOffer } from '#lib/core/joining/install.ts';
	import InstallCard from '#lib/ui/InstallCard.svelte';
	import RoomClosed from '#lib/ui/RoomClosed.svelte';
	import PhoneRemoved from '#lib/ui/PhoneRemoved.svelte';
	import PhoneVote from '#lib/ui/PhoneVote.svelte';
	import PhoneStandings from '#lib/ui/PhoneStandings.svelte';
	import { votingOpen } from '#lib/core/party/tally.ts';
	import { battlesOn, judgeNeedsVotes, rouletteOn, teamsOn } from '#lib/core/party/settings.ts';
	import PhoneChallenge from '#lib/ui/PhoneChallenge.svelte';
	import PhoneBattle from '#lib/ui/PhoneBattle.svelte';
	import PhoneSpin from '#lib/ui/PhoneSpin.svelte';
	import PhoneTeamPick from '#lib/ui/PhoneTeamPick.svelte';
	import PhoneTwist from '#lib/ui/PhoneTwist.svelte';
	import { hiddenTitle } from '#lib/core/party/roulette.ts';
	import { Trophy } from '#lib/ui/icons.ts';
	import { shownRoomCode } from '#lib/client/words.ts';

	/** Discover, Liked songs, History and Standings (approved favorites mockup, 2026-12-03; Discover first,
	 * with For you at its top: approved Discover mockup, 2026-12-05). The search box is pinned at the top
	 * and shows its results in Discover's place when used (top search mockup, 2026-12-04). */
	type Tab = 'search' | 'favorites' | 'sung' | 'standings';
	let tab = $state<Tab>('search');
	/** The recap this phone has closed, so Done keeps it away until the next night's. */
	let closedRecap = $state<string | null>(null);

	let name = $state('');
	let draftName = $state('');
	let device = $state('');
	let room = $state<RoomConnection | null>(null);
	// A new build after a deploy: reload by itself between songs (src/lib/core/updates/reload.ts).
	onMount(() => followNewBuilds(() => songPlaying(room?.state)));
	let query = $state('');
	/** The query once typing has settled: Japanese, Chinese or Korean input only counts once the characters are picked. */
	let settledQuery = $state('');
	/** With words typed: songs, artists and albums, or one of them (approved "Add menu and browsing" mockup, 2026-12-04). */
	type Show = 'all' | 'songs' | 'artists' | 'albums';
	let show = $state<Show>('all');
	const SHOWS: { show: Show; label: () => string }[] = [
		{ show: 'all', label: m.browse_all },
		{ show: 'songs', label: m.browse_songs },
		{ show: 'artists', label: m.browse_artists },
		{ show: 'albums', label: m.browse_albums }
	];
	let found = $state<BrowseResults>({ artists: [], albums: [] });
	let pinned = $state<HTMLElement | null>(null);
	let resultsStart = $state<HTMLElement | null>(null);
	/** The words whose results are showing, so a new search starts at the top of the list (Trevor, 2026-12-04). */
	let shownQuery = '';

	/** Scrolls back up to the first result when the page is scrolled past it, keeping it under the pinned search box. */
	function scrollToResults() {
		if (!pinned || !resultsStart) return;
		const gap = resultsStart.getBoundingClientRect().top - pinned.getBoundingClientRect().bottom;
		if (gap < 0) window.scrollBy({ top: gap - 8 });
	}
	let results = $state<Song[]>([]);
	let searching = $state(false);
	let searchError = $state<string | null>(null);
	/** Bumped by "Try again" so the search runs again (errors mockup, 2026-12-03). */
	let searchTry = $state(0);
	const searchDown = $derived(wordsFor({ id: 'search', code: 'search-down', at: 0 }, 'guest'));
	let notice = $state<string | null>(null);
	let noticeTimer: ReturnType<typeof setTimeout> | undefined;

	onMount(() => {
		device = deviceId();
		name = savedName();
		draftName = name;
		if (name) join();
		install.start();
		const timer = setTimeout(() => (waited = true), CLOSED_AFTER_MS);
		return () => clearTimeout(timer);
	});

	/** How long a first connection may take before the phone says the room is closed (our own pick: a slow relay answers within a few seconds). */
	const CLOSED_AFTER_MS = 4000;
	let waited = $state(false);
	/** Never reached the room since this page opened, for example from the home screen icon while the laptop is off (approved mockup 3). */
	const closed = $derived(!!name && !!room && !room.connected && !room.everConnected && waited);
	// The home screen card (approved mockups 1 and 2), only on pages that came through the relay.
	const offer = $derived(
		installOffer({
			installable: install.installable,
			standalone: install.standalone || install.installed,
			dismissed: install.dismissed,
			joined: !!name && !!room?.connected,
			canPrompt: !!install.prompt,
			ios: install.ios
		})
	);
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

	// Searches on the room server (Deezer, with sample songs as a fallback), a moment after typing stops
	// and after any input method has finished (docs/languages.md).
	$effect(() => {
		const text = settledQuery.trim();
		void searchTry;
		if (!name) return;
		// An empty box shows Discover, so there is nothing to search.
		if (!text) {
			results = [];
			searching = false;
			searchError = null;
			shownQuery = '';
			return;
		}
		searching = true;
		const timer = setTimeout(async () => {
			try {
				const response = await fetch(`/api/search?q=${encodeURIComponent(text)}`);
				const body = (await response.json()) as { songs: Song[] };
				if (text !== settledQuery.trim()) return;
				results = body.songs;
				if (text !== shownQuery) scrollToResults();
				shownQuery = text;
				searchError = response.ok ? null : m.problem_search_down_public_title();
			} catch {
				if (text === settledQuery.trim()) searchError = m.phone_search_failed();
			} finally {
				if (text === settledQuery.trim()) searching = false;
			}
		}, 300);
		return () => clearTimeout(timer);
	});

	// Artists and albums for the same words; none for the chart.
	$effect(() => {
		const text = settledQuery.trim();
		found = { artists: [], albums: [] };
		if (!text || !name) return;
		const timer = setTimeout(async () => {
			const answer = await findBrowse(text);
			if (answer && text === settledQuery.trim()) found = answer;
		}, 300);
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
	/** A Roulette spin landed on this phone's person and has not started: "You're up". */
	const spunForMe = $derived.by(() => {
		if (!live || !name) return null;
		const mine = (entry: QueueEntry | null | undefined) => !!entry?.roulette && singersOf(entry).some((n) => sameSinger(n, name));
		if (singing && mine(singing) && songTime < 0) return singing;
		const next = live.queue[0];
		return mine(next) ? next : null;
	});
	/** This phone's next song where it is the main singer: the one a battle challenge would use. */
	const myNext = $derived(mine.find(({ entry }) => sameSinger(entry.singer, name))?.entry ?? null);
	// The singer's own view of intros and breaks (trim Phone mockup, approved 2026-12-03).
	const onStage = $derived(!!singing && !!name && singersOf(singing).some((n) => sameSinger(n, name)));
	// Duets and groups (approved duet mockups, 2026-12-03): the song this singer shares with others,
	// on stage now or the next one they are in, for picking a part and following their lines.
	const myDuet = $derived.by(() => {
		if (!live || !name) return null;
		// A side by side battle has no parts: everyone sings the whole song.
		const withMe = (entry: QueueEntry) =>
			singersOf(entry).length > 1 && entry.battle?.format !== 'side' && singersOf(entry).some((n) => sameSinger(n, name));
		if (singing && withMe(singing)) return singing;
		return live.queue.find(withMe) ?? null;
	});
	const songMap = new SongMapFetch();
	// The night's room closed, or this browser lost its room: the relay shows the room-code page.
	$effect(() => {
		if (room?.lost === 'no-room') location.reload();
	});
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
	/** Phones may only use a mic on a secure page: the room's https address on the relay. */
	let micAllowed = $state(false);
	onMount(() => (micAllowed = MicInput.available()));
	const hasMic = $derived(!!live?.mics.some((x) => x.id === phoneMicId(device || 'none')));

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
		const place = index === 0 ? m.phone_you_are_next() : m.phone_place_in_line({ place: index + 1 });
		return m.phone_wait_line({ place, wait: formatWait(seconds) });
	}

	function flash(text: string) {
		notice = text;
		clearTimeout(noticeTimer);
		noticeTimer = setTimeout(() => (notice = null), 3000);
	}

	function sing(song: Song) {
		preview.stop();
		room?.send({ type: 'enqueue', song, singer: name });
	}

	// Song suggestions (approved For you mockups, 2026-12-03), while the host has a list on.
	const suggestOn = $derived(!!room?.suggestOn && (room.suggestOn.fits || room.suggestOn.taste));
	/** Party games (src/lib/core/party): the Standings tab, and the crowd vote after someone else sings. */
	const standingsOn = $derived(!!live?.party.on && (live.party.leaderboard || teamsOn(live.party) || live.party.game === 'king'));
	/** Server time, ticking once a second while phones can vote, so the vote card goes when voting closes. */
	let voteNow = $state(Date.now());
	$effect(() => {
		const until = live?.tally[0]?.voteUntil ?? 0;
		if (!room || until <= room.serverNow()) return;
		voteNow = room.serverNow();
		const timer = setInterval(() => (voteNow = room?.serverNow() ?? Date.now()), 1000);
		return () => clearInterval(timer);
	});
	const voteSong = $derived.by(() => {
		const song = live?.tally[0];
		if (!live || !song || !live.party.on || !(live.party.vote || judgeNeedsVotes(song.battle)) || !name || !room) return null;
		const inIt = (song.battle?.singers ?? song.singers.map((s) => s.name)).some((singer) => sameSinger(singer, name));
		if (!votingOpen(song, Math.max(voteNow, room.now)) || inIt) return null;
		return song;
	});
	$effect(() => {
		if (!standingsOn && tab === 'standings') tab = 'search';
	});

	const library = $derived(room?.library ?? null);
	const recap = $derived(library?.recap && library.recap.nightId !== closedRecap ? library.recap : null);
	function heart(song: Song, on: boolean) {
		room?.send({ type: 'favorite', song, on });
	}

	/** Song rows in search and on artist, album and song pages: +, and the heart in the "..." menu. */
	const actions = guestActions(() => room, () => name);
</script>

<svelte:head>
	<title>Songbird</title>
</svelte:head>

<BrandBar>
	<span class="end">
		{#if name && live}
			<span class="who">
				{m.phone_header_room({ code: shownRoomCode(live.join) })}
				<button class="link" onclick={() => (name = '')} aria-label={m.phone_change_name({ name })}><strong dir="auto">{name}</strong></button>
			</span>
		{/if}
		<LanguagePicker />
	</span>
</BrandBar>

<div class="phone">
	{#if room?.removed}
		<PhoneRemoved blocked={room.removed.blocked} onjoin={() => room?.retryNow()} />
	{:else if closed}
		<RoomClosed onretry={() => room?.retryNow()} />
	{:else if !name}
		<form class="join card" onsubmit={submitName}>
			<span class="eyebrow">{m.phone_join_eyebrow()}</span>
			<label for="name">{m.phone_join_question()}</label>
			<input
				id="name"
				bind:value={draftName}
				{@attach typing({ maxGraphemes: MAX_NAME_LENGTH })}
				autocomplete="nickname"
				enterkeyhint="go"
				placeholder={m.phone_name_placeholder()}
			/>
			<button class="btn primary" type="submit" disabled={!normalizeName(draftName)}>{m.phone_join()}</button>
		</form>
	{:else if recap && library}
		<main>
			<RecapPhone {recap} {library} {name} onheart={heart} onclose={() => (closedRecap = recap.nightId)} />
		</main>
	{:else if showAbout && singing && live}
		<AboutSong entry={singing} facts={songFacts} hidden={live.hiddenFacts} onclose={() => (showAbout = false)} />
	{:else}
		<main>
			<!-- Pinned at the top so a song is always one tap away (approved top search mockup, Trevor 2026-12-04). -->
			<div class="pinned" bind:this={pinned}>
				<div class="searchrow">
				<BrowseBack />
				<label class="search">
					<Search size={20} color="var(--muted)" aria-hidden="true" />
					<span class="visually-hidden">{m.phone_search_label()}</span>
					<input
						type="search"
						bind:value={query}
						{@attach typing({ onsettle: (text) => (settledQuery = text) })}
						onfocus={() => (tab = 'search')}
						oninput={() => {
							tab = 'search';
							// Typing starts a new search, so an open page gives way to the results.
							browsing.close();
						}}
						enterkeyhint="search"
						placeholder={m.phone_search_placeholder()}
					/>
				</label>
				</div>
				{#if !browsing.current}
				<div class="tabs" role="group" aria-label={m.phone_find_song()}>
					<button class:selected={tab === 'search'} aria-pressed={tab === 'search'} onclick={() => (tab = 'search')}>
						<Compass size={18} aria-hidden="true" />{m.phone_tab_discover()}
					</button>
					<button class:selected={tab === 'favorites'} aria-pressed={tab === 'favorites'} onclick={() => (tab = 'favorites')}>
						<Heart size={18} fill={tab === 'favorites' ? 'currentColor' : 'none'} aria-hidden="true" />{m.phone_tab_favorites()}
					</button>
					<button class:selected={tab === 'sung'} aria-pressed={tab === 'sung'} onclick={() => (tab = 'sung')}>
						<History size={18} aria-hidden="true" />{m.phone_tab_sung()}
					</button>
					{#if standingsOn}
						<button class:selected={tab === 'standings'} aria-pressed={tab === 'standings'} onclick={() => (tab = 'standings')}>
							<Trophy size={18} aria-hidden="true" />{m.phone_tab_standings()}
						</button>
					{/if}
				</div>
				{/if}
			</div>

			<!-- An artist, album or song page opens under the search bar, which keeps Back beside the box (approved loading and Back mockup, Trevor 2026-12-04). -->
			{#if browsing.current}
				<BrowseView target={browsing.current} {actions}>
					{#snippet suggested()}{#if room}<PhoneForYou {room} {name} {micAllowed} onadded={flash} />{/if}{/snippet}
				</BrowseView>
			{:else}

			{#if offer !== 'none'}
				<InstallCard {offer} oninstall={() => void install.install()} ondismiss={() => install.dismiss()} />
			{/if}

			{#if voteSong && room && live}
				<PhoneVote {room} song={voteSong} {device} voteLive={live.party.voteLive} />
			{/if}

			{#if onStage && singing?.battle && room && live?.party.on}
				<PhoneBattle {room} {live} entry={singing} {name} />
			{/if}

			{#if room && live && name && rouletteOn(live.party)}
				<PhoneSpin {room} {live} {name} spun={spunForMe} />
			{/if}

			{#if room && live && name && live.party.on && live.party.twists}
				<PhoneTwist {room} {live} {name} now={room.now} />
			{/if}

			{#if room && live && name && teamsOn(live.party)}
				<PhoneTeamPick {room} {live} {name} />
			{/if}

			{#if room && live && name && battlesOn(live.party)}
				<PhoneChallenge {room} {live} {name} next={myNext} />
			{/if}

			{#if aboutOn && singing && !hiddenTitle(singing, songTime >= 0)}
				<button class="playing" onclick={() => (showAbout = true)}>
					<SongArt song={singing.song} />
					<span class="text">
						<span class="eyebrow">{m.phone_now_playing()}</span>
						<strong dir="auto">{singing.song.title}</strong>
					</span>
					<span class="about-link"><Info size={18} aria-hidden="true" />{m.phone_about_song()}</span>
				</button>
			{/if}

			{#if onStage && singing && (myBreak || myCount || myOffer)}
				<section class="yours" aria-label={m.phone_your_song()}>
					<span class="eyebrow">{m.phone_you_are_singing()}</span>
					<strong dir="auto">{singing.song.title}</strong>
					{#if myCount}
						<span class="gap">{m.phone_get_ready()}</span>
						<div class="dots" aria-label={m.phone_count_in({ beats: myCount.count - myCount.lit + 1 })}>
							{#each Array.from({ length: myCount.count }, (_, i) => i) as i (i)}<span class:lit={i < myCount.lit}></span>{/each}
						</div>
					{:else if myBreak}
						<span class="gap">{myBreak.kind === 'intro' ? m.phone_intro() : m.phone_instrumental()}</span>
						<span class="until"
							><ParaglideMessage message={m.phone_until_you_sing} inputs={{ seconds: Math.ceil(myBreak.remaining) }}
								>{#snippet strong({ children })}<strong>{@render children?.()}</strong>{/snippet}</ParaglideMessage
							></span
						>
					{/if}
					{#if myOffer}
						<button class="btn primary" onclick={() => room?.send({ type: 'skip' })}>
							<FastForward size={20} aria-hidden="true" />
							{myOffer.kind === 'intro' ? m.phone_skip_intro() : m.phone_skip_break()}
						</button>
						<span class="hint">{m.phone_skip_hint()}</span>
					{/if}
				</section>
			{/if}

			{#if myDuet && live}
				<PhoneParts
					{room}
					entry={myDuet}
					{name}
					partsRev={live.partsRev}
					playing={myDuet.id === singing?.id && !!live.playback && songTime > 0}
					{songTime}
				/>
			{/if}

			{#if !room?.connected}
				<p class="status" role="status">{room?.everConnected ? m.phone_reconnecting() : m.phone_connecting()}</p>
			{/if}

			{#if live && phonesOn}
				<section class="micbox" aria-label={m.phone_scoring_mic()}>
					<MicIcon size={22} aria-hidden="true" />
					<div class="text">
						<strong>{hasMic ? m.phone_is_your_mic() : m.phone_sing_into()}</strong>
						{#if micAllowed}
							<span>{m.phone_mic_privacy()}</span>
						{:else if live.join.url}
							{@const remote = live.join.url}
							<span
								><ParaglideMessage message={m.phone_mic_open_address} inputs={{ address: remote.replace(/^https:\/\//, '') }}
									>{#snippet link({ children })}<a href={remote}>{@render children?.()}</a>{/snippet}</ParaglideMessage
								></span
							>
						{:else}
							<span>{m.phone_mic_needs_remote()}</span>
						{/if}
					</div>
					{#if micAllowed}<button class="btn primary" onclick={() => (micOpen = true)}>{hasMic ? m.common_open() : m.common_use()}</button>{/if}
				</section>
			{/if}

			{#if live?.display.guestPhotos}
				<section class="micbox" aria-label={m.phone_photos_label()}>
					<ImagePlus size={22} aria-hidden="true" />
					<div class="text">
						<strong>{m.phone_photos_title()}</strong>
						<span>{m.phone_photos_note()}</span>
					</div>
					<button class="btn primary" onclick={() => (photoOpen = true)}>{m.phone_photos_send()}</button>
				</section>
			{/if}

			{#if photoOpen && live?.display.guestPhotos}
				<PhonePhoto {name} {device} onclose={() => (photoOpen = false)} />
			{/if}

			{#if micOpen && phonesOn && room}
				<PhoneMic {room} {name} onclose={() => (micOpen = false)} />
			{/if}

			{#if live && room}<PhoneOpenSongs {room} {live} />{/if}

			{#if mine.length}
				<section class="mine" aria-labelledby="mine-title">
					<span id="mine-title" class="eyebrow">{m.phone_your_songs()}</span>
					{#each mine as { entry, index } (entry.id)}
						<div class="row">
							<SongArt song={entry.song} />
							<div class="text">
								<strong dir="auto">{hiddenTitle(entry, false) ? m.roulette_mystery_song() : entry.song.title}</strong>
								<span class:next={index === 0}>{waitText(index, entry.id)}</span>
							</div>
							<button
								class="btn ghost icon"
								aria-label={m.phone_remove_song({ title: entry.song.title })}
								onclick={() => room?.send({ type: 'remove', entryId: entry.id })}
							>
								<X size={18} aria-hidden="true" />
							</button>
						</div>
					{/each}
				</section>
			{/if}


			{#if tab === 'standings' && live}
				<PhoneStandings party={live.party} tally={live.tally} {name} teams={teamsOn(live.party) ? live.teams : []} />
			{:else if tab === 'favorites' || tab === 'sung'}
				<PhoneLibrary {library} {tab} {name} now={room?.now ?? Date.now()} onsing={sing} onheart={heart} queued={actions.queued} />
			{:else}
			{@const typed = settledQuery.trim()}
			{#if typed}
				<div class="chips" role="group" aria-label={m.browse_show()} bind:this={resultsStart}>
					{#each SHOWS as item (item.show)}
						<button class="chip" class:selected={show === item.show} aria-pressed={show === item.show} onclick={() => (show = item.show)}>{item.label()}</button>
					{/each}
				</div>
			{:else}
				<!-- Discover under the empty search box, For you on top; results take its place once someone types (Discover mockup, Trevor 2026-12-05). -->
				<div bind:this={resultsStart}>
					{#if suggestOn && room}
						<Discover {actions}>{#snippet suggestions()}{#if room}<GuestForYou {room} {name} {actions} />{/if}{/snippet}</Discover>
					{:else}
						<Discover {actions} />
					{/if}
				</div>
			{/if}

			{#if typed && show === 'all' && (found.artists.length || found.albums.length)}
				<BrowseCards artists={found.artists} albums={found.albums} row />
			{:else if typed && show === 'artists'}
				{#if found.artists.length}<BrowseCards artists={found.artists} albums={[]} />{:else}<p class="empty">{m.browse_no_artists({ query: typed })}</p>{/if}
			{:else if typed && show === 'albums'}
				{#if found.albums.length}<BrowseCards artists={[]} albums={found.albums} />{:else}<p class="empty">{m.browse_no_albums({ query: typed })}</p>{/if}
			{/if}

			{#if !typed}
				<!-- The chart is above. -->
			{:else if show === 'artists' || show === 'albums'}
				<!-- Artists or albums only. -->
			{:else if searchError}
				<div class="problem" role="status">
					<strong><TriangleAlert size={18} color="var(--gold)" aria-hidden="true" />{searchDown?.title}</strong>
					<span>{searchDown?.fix}</span>
					<button class="btn" onclick={() => searchTry++}>{m.common_try_again()}</button>
				</div>
			{:else}
				<ul class="songs">
					{#each results as song (song.id)}
						<li><SongRow {song} {actions} /></li>
					{:else}
						<li class="empty">{searching ? m.phone_searching() : m.phone_no_match({ query })}</li>
					{/each}
				</ul>
			{/if}
			{/if}
			{/if}
		</main>
		<SavePlaylistSheet {room} {actions} />

		<nav class="cheer" aria-label={m.phone_cheer_label()}>
			<span>{singing ? m.phone_cheer_for({ singer: singing.singer }) : m.phone_cheers_idle()}</span>
			<div>
				{#each REACTIONS as reaction (reaction)}
					<button
						aria-label={CHEERS[reaction].label()}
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
		border: 1px solid var(--border-strong);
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
		border: 2px solid var(--blue);
		opacity: 0.35;
	}
	.yours .dots span.lit {
		opacity: 1;
		background: var(--blue);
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
		background: var(--hero);
		border: 1px solid var(--border-strong);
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
		min-height: calc(100dvh - var(--bar-h));
		max-width: 520px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
	}
	/* Takes the rest of the logo bar's row, so on a narrow screen the room line folds rather than
	   dropping under the logo. */
	.end {
		flex: 1 1 0;
		min-width: 0;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 8px;
	}
	.who {
		font-size: 14px;
		line-height: 1.3;
		color: var(--muted);
		text-align: end;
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
		background: var(--hero);
		border: 1px solid var(--border-strong);
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.row {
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
	.pinned {
		position: sticky;
		top: 0;
		z-index: 5;
		margin: 0 -18px;
		padding: 8px 18px 10px;
		background: var(--bg);
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.searchrow {
		display: flex;
		gap: 10px;
	}
	.search {
		flex: 1;
		min-width: 0;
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
		grid-auto-flow: column;
		grid-auto-columns: minmax(0, 1fr);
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
	/* Four tabs on a narrow phone: icon above the word, as in the For you mockup's bottom bar. */
	@media (max-width: 430px) {
		.tabs button {
			flex-direction: column;
			gap: 2px;
			min-height: 52px;
			font-size: 12px;
		}
	}
	.tabs button.selected {
		background: var(--accent-soft);
		color: var(--pink);
		font-weight: 700;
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
	.empty {
		color: var(--muted);
		margin: 8px 0;
	}
	.cheer {
		position: sticky;
		bottom: 0;
		padding: 12px 18px calc(16px + env(safe-area-inset-bottom));
		border-top: 1px solid var(--surface-3);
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
		border-radius: var(--radius-pill);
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
