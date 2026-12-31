<script lang="ts">
	import { followNewBuilds } from '#lib/client/new-builds.svelte.ts';
	import { songPlaying } from '#lib/core/updates/reload.ts';
	// Phone remote for guests, built from the approved Phone mockup (2026-12-03).
	import { onDestroy, onMount } from 'svelte';
	import BrandBar from '#lib/ui/kit/BrandBar.svelte';
	import Logo from '#lib/brand/Logo.svelte';
	import { MAX_NAME_LENGTH, normalizeName, sameSinger, singersOf, type QueueEntry } from '#lib/core/room/queue.ts';
	import type { Song } from '#lib/core/songs/songs.ts';
	import { deviceId, RoomConnection, savedName, saveName } from '#lib/client/room.svelte.ts';
	import { typing } from '#lib/client/keyboard.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
	import GuestCheers from '#lib/ui/GuestCheers.svelte';
	import GuestMenu from '#lib/ui/GuestMenu.svelte';
	import GuestAccount from '#lib/ui/GuestAccount.svelte';
	import GuestRoom from '#lib/ui/GuestRoom.svelte';
	import GuestSongs from '#lib/ui/GuestSongs.svelte';
	import { wordsFor } from '#lib/client/problem-words.ts';
	import { SongMapFetch } from '#lib/client/song-map.svelte.ts';
	import { breakAt, skipOffer } from '#lib/core/playback/trim.ts';
	import { Compass, FastForward, Heart, History, Search, TriangleAlert } from '#lib/ui/icons.ts';
	import LanguagePicker from '#lib/ui/LanguagePicker.svelte';
	import PhoneLibrary from '#lib/ui/PhoneLibrary.svelte';
	import PhoneForYou from '#lib/ui/PhoneForYou.svelte';
	import { deviceLikes } from '#lib/client/likes.svelte.ts';
	import PhoneOpenSongs from '#lib/ui/PhoneOpenSongs.svelte';
	import RecapPhone from '#lib/ui/RecapPhone.svelte';
	import SongArt from '#lib/ui/SongArt.svelte';
	import SongRow from '#lib/ui/SongRow.svelte';
	import LinkProblem from '#lib/ui/LinkProblem.svelte';
	import SavePlaylistSheet from '#lib/ui/SavePlaylistSheet.svelte';
	import BrowseCards from '#lib/ui/BrowseCards.svelte';
	import BrowseBack from '#lib/ui/BrowseBack.svelte';
	import BrowseView from '#lib/ui/BrowseView.svelte';
	import Discover from '#lib/ui/Discover.svelte';
	import GuestForYou from '#lib/ui/GuestForYou.svelte';
	import { browsing } from '#lib/client/browse.svelte.ts';
	import { songsFirst } from '#lib/core/songs/browse.ts';
	import { SEARCH_SHOWS, SongSearch, type SearchShow } from '#lib/client/song-search.svelte.ts';
	import { guestActions } from '#lib/client/song-actions.ts';
	import PhoneMic from '#lib/ui/PhoneMic.svelte';
	import PhoneParts from '#lib/ui/PhoneParts.svelte';
	import MicIcon from '@lucide/svelte/icons/mic';
	import { MicInput } from '#lib/client/mic-input.ts';
	import { phoneMicId } from '#lib/core/room/room.ts';
	import { scoringOn } from '#lib/core/singing/live-score.ts';
	import AboutSong from '#lib/ui/AboutSong.svelte';
	import Info from '@lucide/svelte/icons/info';
	import { SongFacts } from '#lib/client/facts.svelte.ts';
	import { install } from '#lib/client/install.svelte.ts';
	import { installOffer } from '#lib/core/joining/install.ts';
	import BuildLine from '#lib/ui/BuildLine.svelte';
	import InstallCard from '#lib/ui/InstallCard.svelte';
	import RoomClosed from '#lib/ui/RoomClosed.svelte';
	import PhoneRemoved from '#lib/ui/PhoneRemoved.svelte';
	import PhoneVote from '#lib/ui/PhoneVote.svelte';
	import PhoneStandings from '#lib/ui/PhoneStandings.svelte';
	import { votingOpen } from '#lib/core/party/tally.ts';
	import { battlesOn, judgeNeedsVotes, partyOn, rouletteOn, standingsShown, teamsOn } from '#lib/core/party/settings.ts';
	import PhoneChallenge from '#lib/ui/PhoneChallenge.svelte';
	import PhoneBattle from '#lib/ui/PhoneBattle.svelte';
	import PhoneSpin from '#lib/ui/PhoneSpin.svelte';
	import PhoneTeamPick from '#lib/ui/PhoneTeamPick.svelte';
	import PhoneTwist from '#lib/ui/PhoneTwist.svelte';
	import { hiddenTitle } from '#lib/core/party/roulette.ts';
	import { Trophy } from '#lib/ui/icons.ts';
	import { shownRoomCode } from '#lib/client/words.ts';
	import { backGoesUp } from '#lib/client/back-steps.svelte.ts';
	import { guestLevels } from '#lib/core/navigation/back.ts';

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
	let show = $state<SearchShow>('all');
	/** Results are showing, so the cards about the room make way for them. */
	const searching = $derived(tab === 'search' && !!settledQuery.trim() && !browsing.current);
	let pinned = $state<HTMLElement | null>(null);
	let resultsStart = $state<HTMLElement | null>(null);
	/** Scrolls back up to the first result when the page is scrolled past it, keeping it under the pinned search box. */
	function scrollToResults() {
		if (!pinned || !resultsStart) return;
		const gap = resultsStart.getBoundingClientRect().top - pinned.getBoundingClientRect().bottom;
		if (gap < 0) window.scrollBy({ top: gap - 8 });
	}
	const searchDown = $derived(wordsFor({ id: 'search', code: 'search-down', at: 0 }, 'guest'));

	onMount(() => {
		device = deviceId();
		deviceLikes.load();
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
	/** Never reached the room since this page opened, for example from the home screen icon after the room closed (approved mockup 3). */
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

	// Searches through the relay (Deezer, with sample songs as a fallback) once this device has
	// joined. An empty box shows Discover, so there is nothing to search.
	const search = new SongSearch(() => (name ? settledQuery : null), { onNewWords: scrollToResults });
	const results = $derived(search.results);
	const found = $derived(search.found);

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
	$effect(() => songMap.follow(onStage ? singing?.song.id : null, singing ? room?.prep[singing.song.id]?.step : undefined, singing ? room?.prep[singing.song.id]?.source?.ref : undefined));
	const songTime = $derived(room?.songTime ?? 0);
	const running = $derived(onStage && !!live?.playback && live.playback.pausedAt === null && songTime >= 0);
	const myBreak = $derived(running && songMap.map ? breakAt(songMap.map, songTime) : null);
	const myOffer = $derived(
		running && songMap.map && live?.trim.phoneSkips ? skipOffer(songMap.map, live.trim, songTime) : null
	);
	let micOpen = $state(false);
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

	function sing(song: Song) {
		room?.send({ type: 'enqueue', song, singer: name });
	}

	// Song suggestions (approved For you mockups, 2026-12-03), while the host has a list on.
	const suggestOn = $derived(!!room?.suggestOn && (room.suggestOn.fits || room.suggestOn.taste));
	/** Party games (src/lib/core/party): the Standings tab, and the crowd vote after someone else sings. */
	const standingsOn = $derived(!!live && standingsShown(live.party));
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
		if (!live || !song || !(live.party.vote || judgeNeedsVotes(song.battle)) || !name || !room) return null;
		const inIt = (song.battle?.singers ?? song.singers.map((s) => s.name)).some((singer) => sameSinger(singer, name));
		if (!votingOpen(song, Math.max(voteNow, room.now)) || inIt) return null;
		return song;
	});
	$effect(() => {
		if (!standingsOn && tab === 'standings') tab = 'search';
	});

	const library = $derived(room?.library ?? null);
	const recap = $derived(library?.recap && library.recap.nightId !== closedRecap ? library.recap : null);
	/** The room page itself, rather than joining, a closed room, the recap or About this song: the one
	 * with the side menu and the Room column on wider screens (guest page mockup, Trevor 2026-12-05). */
	const inRoom = $derived(!room?.removed && !closed && !!name && !(recap && library) && !(showAbout && singing && live));
	function pickTab(next: Tab) {
		tab = next;
		browsing.close();
	}

	// Back goes up a level: the mic panel or About this song, a page, then the tab, to Discover (src/lib/core/navigation/back.ts).
	const backLevels = $derived(
		guestLevels({ away: tab !== 'search', pages: browsing.stack.length, about: showAbout && aboutOn, mic: micOpen && phonesOn })
	);
	backGoesUp({
		depth: () => backLevels.length,
		up: () => {
			const last = backLevels.at(-1);
			if (last === 'mic') micOpen = false;
			else if (last === 'about') showAbout = false;
			else if (last === 'page') browsing.back();
			else if (last === 'tab') pickTab('search');
		}
	});

	/** Song rows in search and on artist, album and song pages: +, and the heart in the "..." menu. */
	const actions = guestActions(() => room, () => name, () => device);
</script>

<svelte:head>
	<title>Songbird</title>
</svelte:head>

<div class="guest" class:inroom={inRoom}>
{#if inRoom}<GuestMenu {tab} standings={standingsOn} onpick={pickTab} />{/if}
<div class="column">
<div class="topbar">
<BrandBar>
	<span class="end">
		{#if name && live}
			<button class="who" onclick={() => (name = '')} aria-label={m.phone_header_room({ code: shownRoomCode(live.join), name })}>
				<span class="code">{shownRoomCode(live.join)}</span>
				<strong dir="auto">{name}</strong>
			</button>
		{:else if name}
			<!-- Holds the room and name's place, unseen, until the room answers, so nothing in the bar moves (layout shift). -->
			<span class="who held" aria-hidden="true"><span class="code">MMMMMM</span><strong dir="auto">{name}</strong></span>
		{/if}
		<GuestAccount />
		<LanguagePicker />
	</span>
</BrandBar>
</div>

<div class="phone">
	{#if room?.removed}
		<PhoneRemoved blocked={room.removed.blocked} onjoin={() => room?.retryNow()} />
	{:else if closed}
		<RoomClosed onretry={() => room?.retryNow()} />
	{:else if !name}
		<form class="join card" onsubmit={submitName}>
			<!-- The bird sings a hello with a wing beat, once (docs/motion.md). -->
			<span class="hello"><Logo size={36} name={false} motion="hello" /></span>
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
		<BuildLine />
	{:else if recap && library}
		<main>
			<RecapPhone {recap} {name} liked={actions.liked} onheart={actions.like} onclose={() => (closedRecap = recap.nightId)} />
		</main>
	{:else if showAbout && singing && live}
		<AboutSong entry={singing} facts={songFacts} hidden={live.hiddenFacts} onclose={() => (showAbout = false)} />
	{:else}
		<div class="layout">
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
				{#if live}
					<button class="roomchip" onclick={() => (name = '')} aria-label={m.phone_change_name({ name })}>
						<span class="code">{shownRoomCode(live.join)}</span><span class="sep" aria-hidden="true"></span><strong dir="auto">{name}</strong>
					</button>
				{/if}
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
					{#snippet suggested()}{#if room}<PhoneForYou {room} {name} {micAllowed} queued={actions.queued} onremove={(song) => (actions.removable(song) ? () => actions.remove(song) : undefined)} />{/if}{/snippet}
				</BrowseView>
			{:else if !live}
				<!-- Nothing under the search bar until the room answers: cards that come with the room would push down whatever showed first (layout shift). -->
				<p class="status" role="status">{room?.everConnected ? m.phone_reconnecting() : m.phone_connecting()}</p>
			{:else}

			{#if offer !== 'none'}
				<InstallCard {offer} oninstall={() => void install.install()} ondismiss={() => install.dismiss()} />
			{/if}

			{#if voteSong && room && live}
				<PhoneVote {room} song={voteSong} {device} voteLive={live.party.voteLive} />
			{/if}

			{#if onStage && singing?.battle && room && live && partyOn(live.party)}
				<PhoneBattle {room} {live} entry={singing} {name} />
			{/if}

			{#if room && live && name && rouletteOn(live.party)}
				<PhoneSpin {room} {live} {name} spun={spunForMe} />
			{/if}

			{#if room && live && name && live.party.twists}
				<PhoneTwist {room} {live} {name} now={room.now} />
			{/if}

			{#if room && live && name && teamsOn(live.party)}
				<PhoneTeamPick {room} {live} {name} />
			{/if}

			{#if room && live && name && battlesOn(live.party)}
				<PhoneChallenge {room} {live} {name} next={myNext} />
			{/if}

			{#if !searching && aboutOn && singing && !hiddenTitle(singing, songTime >= 0)}
				<button class="playing narrow" onclick={() => (showAbout = true)}>
					<SongArt song={singing.song} />
					<span class="text">
						<span class="eyebrow">{m.phone_now_playing()}</span>
						<strong dir="auto">{singing.song.title}</strong>
					</span>
					<span class="about-link"><Info size={18} aria-hidden="true" />{m.phone_about_song()}</span>
				</button>
			{/if}

			{#if onStage && singing && (myBreak || myOffer)}
				<section class="yours" aria-label={m.phone_your_song()}>
					<span class="eyebrow">{m.phone_you_are_singing()}</span>
					<strong dir="auto">{singing.song.title}</strong>
					{#if myBreak}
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

			<!-- Out of the way of the results while someone searches. -->
			{#if !searching}<div class="cards narrow">{@render roomCards('narrow')}</div>{/if}

			{#if micOpen && phonesOn && room}
				<PhoneMic {room} {name} onclose={() => (micOpen = false)} />
			{/if}

			{#if live && room}<PhoneOpenSongs {room} {live} />{/if}

			{#if tab === 'standings' && live}
				<PhoneStandings party={live.party} tally={live.tally} {name} teams={teamsOn(live.party) ? live.teams : []} />
			{:else if tab === 'favorites' || tab === 'sung'}
				<PhoneLibrary {library} likes={deviceLikes.list} {tab} {name} now={room?.now ?? Date.now()} onsing={sing} onheart={actions.like} queued={actions.queued} onremove={(song) => (actions.removable(song) ? () => actions.remove(song) : undefined)} />
			{:else}
			{@const typed = settledQuery.trim()}
			{#if typed && search.pasted}
				<!-- A pasted YouTube link gives one song (Trevor, 2026-12-06). -->
				<span bind:this={resultsStart}></span>
			{:else if typed}
				<div class="chips" role="group" aria-label={m.browse_show()} bind:this={resultsStart}>
					{#each SEARCH_SHOWS as item (item.show)}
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

			{#if search.pasted}
				<!-- Only the link's song, below. -->
			{:else if typed && show === 'artists'}
				{#if found.artists.length}<BrowseCards artists={found.artists} albums={[]} />{:else if !search.browsing}<p class="empty">{m.browse_no_artists({ query: typed })}</p>{/if}
			{:else if typed && show === 'albums'}
				{#if found.albums.length}<BrowseCards artists={[]} albums={found.albums} />{:else if !search.browsing}<p class="empty">{m.browse_no_albums({ query: typed })}</p>{/if}
			{:else if typed && show === 'playlists'}
				{#if found.playlists.length}<BrowseCards artists={[]} albums={[]} playlists={found.playlists} />{:else if !search.browsing}<p class="empty">{m.browse_no_playlists({ query: typed })}</p>{/if}
			{/if}

			{#if !typed}
				<!-- Discover is above. -->
			{:else if search.pasted && !search.searching && (search.link === 'missing' || search.link === 'not-video')}
				<LinkProblem link={search.link} />
			{:else if !search.pasted && (show === 'artists' || show === 'albums' || show === 'playlists')}
				<!-- Artists, albums or playlists only. -->
			{:else}
				<!-- Songs first, then artists, albums and playlists, then the other songs (Trevor, 2026-12-31: "Fix all, songs first in search"). -->
				{@const cards = !search.pasted && show === 'all' && !!(found.artists.length || found.albums.length || found.playlists.length)}
				{@const order = songsFirst(results, cards)}
				{#if search.problem}
					<div class="problem" role="status">
						<strong><TriangleAlert size={18} color="var(--gold)" aria-hidden="true" />{searchDown?.title}</strong>
						<span>{searchDown?.fix}</span>
						<button class="btn" onclick={() => search.retry()}>{m.common_try_again()}</button>
					</div>
				{:else if order.first.length}
					{@render songList(order.first)}
				{:else}
					<p class="empty">{search.searching ? m.phone_searching() : m.phone_no_match({ query })}</p>
				{/if}
				{#if cards}<BrowseCards artists={found.artists} albums={found.albums} playlists={found.playlists} row />{/if}
				{#if !search.problem && order.rest.length}
					<h3 class="more">{m.browse_more_songs()}</h3>
					{@render songList(order.rest)}
				{/if}
			{/if}
			{/if}
			{/if}
		</main>
		{#if room && live}
			<div class="roomcol">
				<GuestRoom {room} {live} {name} {device} onabout={aboutOn ? () => (showAbout = true) : undefined}>{@render roomCards('wide')}</GuestRoom>
			</div>
		{/if}
		</div>
		<SavePlaylistSheet {room} {actions} />

		<nav class="cheer narrow" aria-label={m.phone_cheer_label()}>
			<span>{singing ? m.phone_cheer_for({ singer: singing.singer }) : m.phone_cheers_idle()}</span>
			<GuestCheers {room} {name} on={!!singing} />
		</nav>
	{/if}

	{#if room?.error}
		<p class="toast" role="status">{room.error}</p>
	{/if}
</div>
</div>
</div>

{#snippet songList(songs: readonly Song[])}
	<ul class="songs">
		{#each songs as song (song.id)}
			<li><SongRow {song} {actions} /></li>
		{/each}
	</ul>
{/snippet}

<!-- Your songs and the mic card: in the page on narrow screens, in the Room column on wider ones. -->
{#snippet roomCards(where: 'narrow' | 'wide')}
	{#if room && live && mine.length}<GuestSongs {room} {live} {mine} id="mine-{where}" />{/if}
	{#if live && phonesOn}
		<section class="micbox" aria-label={m.phone_scoring_mic()}>
			<MicIcon size={22} aria-hidden="true" />
			<div class="text">
				<strong>{hasMic ? m.phone_is_your_mic() : m.phone_sing_into()}</strong>
				{#if micAllowed}
					<span>{m.phone_mic_privacy()}</span>
				{:else}
					<span>{m.phone_mic_unsupported()}</span>
				{/if}
			</div>
			{#if micAllowed}<button class="btn primary" onclick={() => (micOpen = true)}>{hasMic ? m.common_open() : m.common_use()}</button>{/if}
		</section>
	{/if}

{/snippet}

<style>
	.yours {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 16px;
		border-radius: 16px;
		background: var(--yours-card);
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
	/* One column up to 520px wide on narrow screens. From 600px the room page gets the Room column
	   beside it, and from 900px (where the host screen's side menu shows) the side menu in place of
	   the logo bar and the tabs (guest page mockup, Trevor 2026-12-05). */
	.guest {
		display: flex;
	}
	.column {
		flex: 1;
		min-width: 0;
	}
	.phone {
		min-height: calc(100dvh - var(--bar-h));
		max-width: 520px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
	}
	.layout {
		flex: 1;
		display: flex;
		flex-direction: column;
	}
	/* Its cards sit in the page's own column, with its gaps. */
	.cards {
		display: contents;
	}
	.roomcol,
	.roomchip {
		display: none;
	}
	@media (min-width: 600px) {
		.inroom .phone {
			max-width: none;
		}
		.layout {
			flex-direction: row;
			align-items: flex-start;
			gap: 16px;
			width: 100%;
			max-width: 1320px;
			box-sizing: border-box;
			margin-inline: auto;
			padding-inline: 16px;
		}
		.layout main {
			min-width: 0;
			padding-inline: 0;
			align-self: stretch;
		}
		.layout .pinned {
			margin-inline: 0;
			padding-inline: 0;
		}
		/* The Room column stays in view while the songs scroll, and scrolls by itself when long. */
		.roomcol {
			display: block;
			flex: none;
			width: 300px;
			position: sticky;
			top: 0;
			max-height: 100dvh;
			box-sizing: border-box;
			overflow-y: auto;
			padding-block: 8px 16px;
		}
		.narrow,
		.cheer.narrow,
		.inroom .who {
			display: none;
		}
		.roomchip {
			flex: none;
			display: flex;
			align-items: center;
			gap: 12px;
			min-height: 48px;
			padding: 0 16px;
			border-radius: 14px;
			border: 1px solid var(--border);
			background: var(--surface-2);
			color: var(--text);
			font: inherit;
		}
		.roomchip .code {
			font-family: var(--font-display);
			font-weight: 700;
			white-space: nowrap;
		}
		.roomchip .sep {
			width: 1px;
			height: 22px;
			background: var(--border);
		}
		.roomchip strong {
			max-width: 12ch;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
			text-decoration: underline dotted;
		}
	}
	@media (min-width: 900px) {
		.inroom .topbar,
		.inroom .tabs {
			display: none;
		}
		.inroom .phone {
			min-height: 100dvh;
		}
		.layout {
			padding-inline: 24px;
		}
		.layout .pinned {
			padding-block: 16px;
		}
		.layout .search {
			min-height: 52px;
		}
		.roomcol {
			padding-block: 16px 24px;
		}
		/* Song results side by side once there is room for two rows the width of a phone's. */
		.layout .songs {
			display: grid;
			grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr));
			gap: 6px 10px;
		}
	}
	@media (min-width: 1200px) {
		.layout {
			gap: 24px;
			padding-inline: 32px;
		}
		.roomcol {
			width: 360px;
		}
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
	/* The room code over the name, one line each, so the bar never grows: a long name is cut short
	   with dots instead (Impeccable review, Trevor 2026-12-31). A tap anywhere on it changes the name. */
	.who {
		min-width: 0;
		min-height: var(--tap);
		display: flex;
		flex-direction: column;
		justify-content: center;
		align-items: flex-end;
		padding: 0;
		border: none;
		background: none;
		font: inherit;
		font-size: 14px;
		line-height: 1.3;
		color: var(--muted);
	}
	.who .code {
		white-space: nowrap;
	}
	.who strong {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--text);
		text-decoration: underline dotted;
	}
	.held {
		visibility: hidden;
	}
	/* The narrowest screens: a smaller logo, so the room code keeps its line. */
	@media (max-width: 340px) {
		.topbar {
			--bar-pad: 10px;
			--brand-size: 17px;
		}
	}
	main {
		flex: 1;
		padding: 0 18px 12px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	/* In the middle of the screen, whatever its size (guest page mockup, Trevor 2026-12-05). */
	.join {
		width: calc(100% - 36px);
		max-width: 420px;
		box-sizing: border-box;
		margin: auto;
		position: relative;
		top: calc(var(--bar-h) / -2);
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.join .hello {
		align-self: center;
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
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.text strong {
		font-size: 16px;
	}
	.text span {
		font-size: 14px;
		color: var(--muted);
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
	.more {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-small);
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
